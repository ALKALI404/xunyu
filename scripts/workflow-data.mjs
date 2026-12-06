// scripts/workflow-data.mjs —— 工作台「工作流」聚合接口（只读、零 token、30 秒缓存）
//
// 为什么单独成一个模块：
//   「谁在干什么 / 有哪些技能 / 谁在什么时间做了什么 / 目标与做到哪」这四份数据，
//   现在散在三类地方：DSH 会话投影、state\ 台账与票、.dsh\skills 与 docs\。
//   工作台要一屏看完，就得先有个地方把它们拼成**一份** JSON。
//   拼装只此一处 —— 页面只负责画，不再各自算一遍。
//
// 2026-11-23 实测口径（别凭印象改，改前先跑 tmp\probe-workflow*.mjs）：
//   · 会话主键是 sessionId，不是 id。
//   · projections.values.goal 在 591 个会话里 **0 个**非空，todos 只有 1 个非空。
//     ⇒「当前目标」不能用 projections.goal，改用名册 currentTask（每个工号自己写的），
//       并在输出里标 source，别假装这是 DSH 给的。
//   · subagentCatalog 只有 3 个会话有 ⇒ 技能「谁用过」基本取不到，不编。
//   · 上下文换代线以 state\context-budget.json 为准（工作组 50/70 万，本体 80/95 万）。
//   · turnOutline 只有轮次没有时间戳 ⇒ 时间线不从它来，只用台账事件 + 交付文件名。
//
// 只读承诺：本文件不写任何文件。replay() 只读 state\worklist.jsonl。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { replay } from './worklist-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WORKSPACE = path.resolve(HERE, '..');

const DSH_CLIENT = 'file:///E:/DeepFish/qq-bridge-0.2.1-r1/qq-bridge-0.2.1-r1/src/dsh-client.js';
const SKILLS_DIR = 'C:\\Users\\Xuchi\\.dsh\\skills';

const TASKS_DIR = path.join(WORKSPACE, 'state', 'tasks');
const DELIVERY_DIR = path.join(WORKSPACE, 'records', '交付');
const ROSTER_FILE = path.join(WORKSPACE, 'state', 'roster.json');
const BUDGET_FILE = path.join(WORKSPACE, 'state', 'context-budget.json');
const DOCS_DIR = path.join(WORKSPACE, 'docs');

const CACHE_TTL_MS = 30 * 1000;     // 计划里写明 30 秒：刷新页面不该每次都打 DSH
const RPC_TIMEOUT_MS = 4000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 交付文件名：00-20261028-D16.md → 工号 00 / 2026-10-28 / 单号 D16 */
const DELIVERY_RE = /^([0-9]{2})-([0-9]{8})-([A-Za-z0-9_-]+)\.md$/;

// ── 小工具 ──────────────────────────────────────────────────────────────────
const clip = (s, n = 120) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

function humanAge(ms) {
  if (ms == null || !Number.isFinite(ms)) return null;
  if (ms < 0) return '刚刚';
  const m = Math.floor(ms / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  return d < 30 ? `${d} 天前` : `${Math.floor(d / 30)} 个月前`;
}

const readJsonSafe = (p) => {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
};
const readTextSafe = (p) => {
  try { return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
};
/** 本地时间（北京时间），给人和页面看；ISO 留给程序。 */
function localStamp(ms) {
  if (!ms) return null;
  const d = new Date(ms + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 中文按 2 列宽算，CLI 表格才不会歪。 */
function padCJK(s, width) {
  const t = String(s ?? '');
  let w = 0;
  for (const ch of t) w += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 2 : 1;
  return t + ' '.repeat(Math.max(0, width - w));
}

// ── 1. 会话投影（异步，带 30 秒缓存 + 超时）────────────────────────────────
let sessionCache = { at: 0, items: [], error: '', base: null };
let sessionInflight = null;

async function fetchSessions({ force = false } = {}) {
  const now = Date.now();
  if (!force && sessionCache.at && now - sessionCache.at < CACHE_TTL_MS) return sessionCache;
  if (sessionInflight) return sessionInflight;

  sessionInflight = (async () => {
    const attempt = async () => {
      const { resolveDshBase } = await import('./dsh-base.mjs');
      const base = resolveDshBase();
      const client = await import(DSH_CLIENT);
      const api = new client.NodeApiClient(base.url, undefined, {
        token: '', tokenExplicit: false, header: 'authorization', prefix: 'Bearer', allowRemote: false
      });
      const result = await Promise.race([
        api.sessions.list({}),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`sessions/list 超时 ${RPC_TIMEOUT_MS}ms`)), RPC_TIMEOUT_MS))
      ]);
      return { items: client.unwrap(result, 'session.list').items ?? [], base: base.url };
    };

    try {
      let got;
      try {
        got = await attempt();
      } catch {
        // 工作台刚重启、RPC 还是冷的，第一次常常超时。等一拍再试一次，
        // 别让主人刷新页面看到的是一堵空墙。
        await new Promise((r) => setTimeout(r, 700));
        got = await attempt();
      }
      sessionCache = { at: Date.now(), items: got.items, error: '', base: got.base };
    } catch (error) {
      // 保留旧 items：DSH 短暂抽风时页面还能看上一次的，只把 error 挂出去
      sessionCache = { ...sessionCache, error: String(error?.message ?? error) };
    } finally { sessionInflight = null; }
    return sessionCache;
  })();
  return sessionInflight;
}

// ── 2. 名册与换代线 ─────────────────────────────────────────────────────────
function readRoster() {
  const j = readJsonSafe(ROSTER_FILE);
  return j && Array.isArray(j.active) ? j.active : [];
}

function readBudget() {
  const j = readJsonSafe(BUDGET_FILE) ?? {};
  return {
    default: { warn: Number(j?.default?.warn ?? 800000), handoff: Number(j?.default?.handoff ?? 950000) },
    rules: Array.isArray(j?.rules) ? j.rules.filter((r) => r && r.title) : []
  };
}

/** 与工作台既有口径一致：先按标题匹配规则，匹配不到用 default。 */
function budgetFor(title, budget) {
  const text = String(title ?? '');
  const hit = budget.rules.find((r) => text.includes(String(r.title)));
  const base = hit ?? budget.default;
  return { warn: Number(base.warn), handoff: Number(base.handoff), matched: hit ? String(hit.title) : null };
}

/** 上下文状态：和换代线同一把尺子，不另造阈值。 */
function pressureState(tokens, line) {
  if (!tokens) return 'unknown';
  if (tokens >= line.handoff) return 'red';
  if (tokens >= line.warn) return 'yellow';
  return 'green';
}

// ── 3. 票：台账回放（结构化状态的唯一来源）─────────────────────────────────
function readTaskLedger() {
  try {
    return replay();
  } catch (error) {
    return { error: String(error?.message ?? error), rows: [] };
  }
}

function ledgerRows() {
  const out = readTaskLedger();
  return Array.isArray(out) ? out : [];
}

// ── 4. 视图 1：工位墙 ───────────────────────────────────────────────────────
function buildAgents(sessions, { roster, tasks, budget, now, windowMs, includeAll }) {
  const rosterBySession = new Map();
  const rosterByNo = new Map();
  for (const r of roster) {
    if (r.sessionId) rosterBySession.set(String(r.sessionId), r);
    if (r.id) rosterByNo.set(String(r.id), r);
  }

  const doingByTarget = new Map();
  const queuedByTarget = new Map();
  const blockedByTarget = new Map();
  for (const t of tasks) {
    const target = String(t.target ?? '');
    if (!target) continue;
    if (t.state === 'doing') doingByTarget.set(target, t);
    if (t.state === 'queued') {
      const list = queuedByTarget.get(target) ?? [];
      list.push(t);
      queuedByTarget.set(target, list);
    }
    if (t.blocked && (t.state === 'queued' || t.state === 'doing')) blockedByTarget.set(target, t);
  }
  for (const list of queuedByTarget.values()) {
    list.sort((a, b) => (Number(a.order ?? 0) - Number(b.order ?? 0)) || ((a.createdAt ?? 0) - (b.createdAt ?? 0)));
  }

  const rows = (sessions ?? [])
    .filter((s) => !s.blank)
    .map((s) => {
      const v = s.projections?.values ?? {};
      const wa = v.workingActivity ?? {};
      const outline = Array.isArray(v.turnOutline) ? v.turnOutline : [];
      const lastTurn = outline.length ? outline[outline.length - 1] : null;
      const updatedAt = Number(s.updatedAt ?? 0) || null;
      const waAt = Number(wa.updatedAt ?? 0) || null;
      const stamp = wa.live ? (waAt ?? updatedAt) : (updatedAt ?? waAt);
      const title = v.title ?? '(无标题)';
      const noFromTitle = /工号\s*([0-9]{2})/.exec(title)?.[1] ?? null;
      const rosterHit = rosterBySession.get(String(s.sessionId))
        ?? (noFromTitle ? rosterByNo.get(noFromTitle) : null)
        ?? null;
      const no = rosterHit?.id ?? noFromTitle ?? null;

      const pressure = v.contextPressure ?? {};
      const tokens = Number(pressure.pressureTokens ?? 0) || 0;
      const window = Number(pressure.contextWindow ?? 0) || 0;
      const line = budgetFor(title, budget);
      const todos = Array.isArray(v.todos) ? v.todos : null;

      const doing = no ? doingByTarget.get(String(no)) : null;
      const queued = no ? (queuedByTarget.get(String(no)) ?? []) : [];
      const ticket = doing
        ? { id: doing.id, ticket: doing.ticket ?? doing.id, title: clip(doing.title, 80), state: doing.state, since: iso(doing.startedAt ?? doing.dispatchedAt) }
        : (queued[0]
          ? { id: queued[0].id, ticket: queued[0].ticket ?? queued[0].id, title: clip(queued[0].title, 80), state: 'queued', since: iso(queued[0].createdAt) }
          : null);

      return {
        id: String(s.sessionId),
        short: String(s.sessionId).replace(/^session-/, '').slice(0, 8),
        title,
        no,
        role: rosterHit?.role ?? null,
        onRoster: Boolean(rosterHit),
        cwd: s.cwd ?? v.workingDirectory ?? null,
        running: Boolean(s.running),
        live: Boolean(wa.live),
        phase: wa.phase ?? null,
        doingText: wa.line ?? null,
        toolCount: Number(wa.toolCount ?? 0),

        // 目标：projections.goal 全空，改用名册 currentTask，并标明来源
        goal: rosterHit?.currentTask ? clip(rosterHit.currentTask, 220) : null,
        goalSource: rosterHit?.currentTask ? 'roster.currentTask' : null,

        todos: todos ? {
          total: todos.length,
          done: todos.filter((x) => x?.status === 'completed' || x?.status === 'done').length,
          inProgress: todos.filter((x) => x?.status === 'in_progress').length,
          items: todos.slice(0, 12).map((x) => ({ content: clip(x?.content, 100), status: x?.status ?? null }))
        } : null,

        context: {
          tokens,
          window,
          percent: window ? Math.round((tokens / window) * 1000) / 10 : null,
          warn: line.warn,
          handoff: line.handoff,
          state: pressureState(tokens, line),
          rule: line.matched
        },

        ticket,
        queued: queued.length,
        blocked: blockedByTarget.get(String(no ?? '')) ? true : false,

        idleMs: stamp ? now - stamp : null,
        idleText: stamp ? humanAge(now - stamp) : '无记录',
        lastPrompt: lastTurn ? clip(lastTurn.prompt, 100) : null,
        lastResponse: lastTurn ? clip(lastTurn.response, 100) : null,
        turns: outline.length,

        // 深链：2026-12-06 核实完毕 —— DSH Web GUI 没有会话级 URL，所以给不出能点开的链接。
        //   证据：web 前端只有 index/vendor 两个包，主包里 pushState / pathname / location.hash
        //   一个都没有；桌壳也没注册 dsh: 协议处理器（只有调试用的假文档 URL）。
        // 不编假链接：留 null + 写明原因，页面据此显示"无深链"，而不是一个点了没反应的按钮。
        deepLink: null,
        deepLinkReason: 'dsh-web-gui-has-no-session-url',
        lastSeen: iso(stamp)
      };
    });

  // 同一工号会有多代会话并存（换代后旧的还留在列表里）。只让最新一代占卡，
  // 旧代标 stale —— 不是删掉，想看还能看见，只是不重复占屏。
  const newestByNo = new Map();
  for (const a of rows) {
    if (!a.no) continue;
    const prev = newestByNo.get(a.no);
    if (!prev || (a.idleMs ?? Infinity) < (prev.idleMs ?? Infinity)) newestByNo.set(a.no, a);
  }
  for (const a of rows) {
    const best = a.no ? newestByNo.get(a.no) : null;
    a.stale = Boolean(best && best.id !== a.id);
  }

  const fresh = rows.filter((a) => a.idleMs != null && a.idleMs <= windowMs);
  const onRoster = rows.filter((a) => a.onRoster);

  // 边界④：默认只显示「在跑 + 窗口内动过 + 名册里的工号」，旧代不占卡；includeAll 才全给
  const keep = includeAll ? rows : rows.filter((a) => a.running || a.live
    || (!a.stale && (fresh.includes(a) || onRoster.includes(a))));

  const rank = (a) => (a.live ? 0 : a.running ? 1 : 2);
  return keep.sort((a, b) => (rank(a) - rank(b)) || ((a.idleMs ?? 0) - (b.idleMs ?? 0)));
}

// ── 5. 视图 2：技能库 ───────────────────────────────────────────────────────
const SKILL_GROUPS = [
  { name: '审代码', re: /review|critique|audit|pr\b|lint/i },
  { name: '写代码', re: /implement|tdd|refactor|scaffold|migrate|architect|codebase|setup-/i },
  { name: '研究', re: /research|grill|retro|triage|diagnos/i },
  { name: '文档', re: /writing|doc|spec|questionnaire|beats|fragments|shape|handoff|pr\b/i },
  { name: '流程', re: /wizard|wayfinder|factory|chief|staff|loop|ask-|wait-what|teach/i },
  { name: '运维', re: /ops|deploy|kb-retriever|sandbox/i }
];

function skillGroup(name, desc) {
  const hay = `${name} ${desc}`;
  for (const g of SKILL_GROUPS) if (g.re.test(hay)) return g.name;
  return '其它';
}

function buildSkills(sessions) {
  let dirs = [];
  try {
    dirs = fs.readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch { return []; }

  // 谁用过：只认 subagentCatalog 里能读出名字的（591 会话里仅 3 个有，不编）
  const usedByMap = new Map();
  for (const s of sessions ?? []) {
    const v = s.projections?.values ?? {};
    const cat = Array.isArray(v.subagentCatalog) ? v.subagentCatalog : [];
    const title = v.title ?? null;
    for (const entry of cat) {
      const nm = typeof entry === 'string' ? entry : (entry?.name ?? entry?.skill ?? null);
      if (!nm) continue;
      const list = usedByMap.get(String(nm)) ?? [];
      list.push(title ?? String(s.sessionId).slice(0, 12));
      usedByMap.set(String(nm), list);
    }
  }

  const out = [];
  for (const name of dirs) {
    const md = readTextSafe(path.join(SKILLS_DIR, name, 'SKILL.md'));
    if (!md) continue;
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
    const body = fm?.[1] ?? '';
    const field = (k) => {
      const m = new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(body);
      return m ? m[1].trim().replace(/^["']|["']$/g, '') : null;
    };
    const desc = field('description') ?? clip((md.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('---') && !l.startsWith('#')) ?? ''), 160);
    out.push({
      name: field('name') ?? name,
      dir: name,
      desc,
      group: skillGroup(name, desc ?? ''),
      disableModelInvocation: field('disable-model-invocation') === 'true',
      usedBy: usedByMap.get(name) ?? []
    });
  }
  return out.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
}

// ── 6. 视图 3：时间线 ───────────────────────────────────────────────────────
const EV_KIND = {
  add: '建单',
  plan: '方案',
  state: '改状态',
  comment: '评论',
  dep: '依赖',
  unblocked: '解锁',
  reorder: '排序',
  drop: '撤单',
  attach: '附加',
  reconcile: '对账',
  accepted: '验收',
  ack: '回执'
};

function buildTimeline({ tasks, limit }) {
  const rows = [];

  for (const t of tasks) {
    const ticket = t.ticket ?? t.id;
    for (const ev of (t.history ?? [])) {
      const at = Number(ev?.t ?? 0) || null;
      if (!at) continue;
      const kind = EV_KIND[ev.op] ?? ev.op;
      let text;
      if (ev.op === 'state') text = `${kind} → ${ev.state ?? '?'}`;
      else if (ev.op === 'add') text = `建单${t.title ? '：' + clip(t.title, 70) : ''}`;
      else if (ev.op === 'comment') text = clip(ev.body, 90);
      else text = clip(ev.note ?? ev.reason ?? kind, 90);
      rows.push({
        at,
        atText: iso(at),
        atLocal: localStamp(at),
        agent: t.target ?? ev.from ?? null,
        kind,
        state: ev.state ?? null,
        ticket,
        text,
        src: 'ledger'
      });
    }
  }

  // 交付：文件名里就有工号与日期
  let files = [];
  try { files = fs.readdirSync(DELIVERY_DIR); } catch { files = []; }
  for (const f of files) {
    const m = DELIVERY_RE.exec(f);
    if (!m) continue;
    const [, no, ymd, code] = m;
    let at = null;
    try { at = fs.statSync(path.join(DELIVERY_DIR, f)).mtimeMs; } catch { /* 忽略 */ }
    if (!at) continue;
    rows.push({
      at,
      atText: iso(at),
      atLocal: localStamp(at),
      agent: no,
      kind: '交付',
      state: 'submitted',
      ticket: code,
      text: `交付 ${code}`,
      src: 'delivery'
    });
  }

  rows.sort((a, b) => b.at - a.at);
  return { rows: rows.slice(0, limit), total: rows.length };
}

// ── 7. 视图 4：项目脉络（目标 → 思路 → 进度）──────────────────────────────
function buildProject({ roster, tasks, skills, sessions }) {
  // 目标：docs\项目目标.md 的编号条目 + 主线
  const goalText = readTextSafe(path.join(DOCS_DIR, '项目目标.md'));
  const goals = [];
  const mainlines = [];
  if (goalText) {
    let section = '';
    for (const raw of goalText.split(/\r?\n/)) {
      const line = raw.trim();
      if (/^##\s/.test(line)) { section = line.replace(/^##\s*/, ''); continue; }
      const numbered = /^(\d+)\.\s+\*\*(.+?)\*\*[：:]\s*(.*)$/.exec(line);
      if (numbered && /要让它能做什么/.test(section)) {
        goals.push({ n: Number(numbered[1]), name: numbered[2], desc: clip(numbered[3], 160) });
        continue;
      }
      if (/现在的主线/.test(section) && /^[-*]\s+/.test(line)) {
        mainlines.push(clip(line.replace(/^[-*]\s+/, ''), 200));
      }
    }
  }

  // 思路：架构盘点那几份的标题 + 首句
  const approach = [];
  let docs = [];
  try { docs = fs.readdirSync(DOCS_DIR); } catch { docs = []; }
  for (const f of docs.filter((x) => /鲟鱼资产与架构盘点/.test(x)).sort()) {
    const t = readTextSafe(path.join(DOCS_DIR, f));
    if (!t) continue;
    const head = /^#\s+(.+)$/m.exec(t)?.[1] ?? f;
    const firstBody = t.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('>') && !l.startsWith('---'));
    approach.push({ doc: f, title: clip(head, 120), summary: clip(firstBody, 200) });
  }

  // 进度：票的状态就是唯一可信的里程碑来源
  const byState = new Map();
  for (const t of tasks) {
    const s = t.state ?? 'unknown';
    byState.set(s, (byState.get(s) ?? 0) + 1);
  }
  const pick = (st, n, mapper) => tasks
    .filter((t) => t.state === st)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, n)
    .map(mapper);

  const milestones = [
    ...pick('doing', 8, (t) => ({ name: clip(t.title ?? t.id, 90), state: '进行中', when: iso(t.startedAt ?? t.dispatchedAt ?? t.updatedAt), owner: t.target ?? null, ticket: t.ticket ?? t.id })),
    ...pick('submitted', 6, (t) => ({ name: clip(t.title ?? t.id, 90), state: '待验收', when: iso(t.submittedAt ?? t.updatedAt), owner: t.target ?? null, ticket: t.ticket ?? t.id })),
    ...tasks.filter((t) => t.blocked).slice(0, 6).map((t) => ({ name: clip(t.title ?? t.id, 90), state: '卡住', when: iso(t.updatedAt), owner: t.target ?? null, ticket: t.ticket ?? t.id })),
    ...pick('done', 10, (t) => ({ name: clip(t.title ?? t.id, 90), state: '已完成', when: iso(t.updatedAt), owner: t.target ?? null, ticket: t.ticket ?? t.id })),
    ...pick('queued', 6, (t) => ({ name: clip(t.title ?? t.id, 90), state: '排队', when: iso(t.createdAt), owner: t.target ?? null, ticket: t.ticket ?? t.id }))
  ];

  return {
    goal: {
      doc: goalText ? 'docs\\项目目标.md' : null,
      goals,
      mainlines
    },
    approach,
    milestones,
    crew: roster.map((r) => ({
      no: r.id ?? null,
      role: r.role ?? null,
      title: r.title ?? null,
      sessionId: r.sessionId ?? null,
      status: r.status ?? null,
      lastActive: r.lastActive ?? null,
      currentTask: clip(r.currentTask, 240)
    })),
    stats: {
      sessions: (sessions ?? []).length,
      tasks: tasks.length,
      tasksByState: Object.fromEntries([...byState.entries()].sort((a, b) => b[1] - a[1])),
      skills: skills.length,
      roster: roster.length
    }
  };
}

// ── 8. 对外：一份拼好的 JSON ────────────────────────────────────────────────
/**
 * @param {{
 *   force?: boolean, window?: string|number, includeAll?: boolean, timelineLimit?: number,
 *   sessions?: Array|null, sessionsError?: string|null, sessionsBase?: string|null
 * }} [opts]
 *   sessions 可由调用方注入（工作台已经有一条到 DSH 的 RPC，再开第二条会超时）。
 *   不注入时本模块自己拉，给自检脚本和命令行单跑用。
 * @returns {Promise<object>}
 */
export async function buildWorkflowData({
  force = false, window = '24h', includeAll = false, timelineLimit = 200,
  sessions: injected = null, sessionsError = null, sessionsBase = null
} = {}) {
  const windowMs = typeof window === 'number' ? window : Number(String(window).replace(/h$/, '')) * 3600 * 1000 || DAY_MS;

  let items, sessionsErr, sessionsBaseUrl, cacheAgeMs, fromCache;
  if (Array.isArray(injected)) {
    // 工作台注入：用它自己的会话缓存，本模块不碰 RPC
    items = injected;
    sessionsErr = sessionsError ?? '';
    sessionsBaseUrl = sessionsBase ?? null;
    cacheAgeMs = null;
    fromCache = true;
  } else {
    const fetched = await fetchSessions({ force });
    items = fetched.items ?? [];
    sessionsErr = fetched.error ?? '';
    sessionsBaseUrl = fetched.base ?? null;
    // 取完数据才定格时间戳：fetchSessions 内部会把 cache.at 更新到「刚才」，
    // 用取数之前的 now 去减会算出负的 cacheAgeMs。
    const stamp = Date.now();
    cacheAgeMs = fetched.at ? stamp - fetched.at : null;
    fromCache = Boolean(fetched.at && cacheAgeMs < CACHE_TTL_MS);
  }
  const now = Date.now();
  const roster = readRoster();
  const budget = readBudget();
  const tasks = ledgerRows();
  const skills = buildSkills(items);

  const agents = buildAgents(items, { roster, tasks, budget, now, windowMs, includeAll });
  const timeline = buildTimeline({ tasks, limit: timelineLimit });
  const project = buildProject({ roster, tasks, skills, sessions: items });
  let taskFiles = 0;
  try { taskFiles = fs.readdirSync(TASKS_DIR).filter((f) => f.endsWith('.md')).length; } catch { taskFiles = 0; }

  return {
    ok: !sessionsErr,
    at: iso(now),
    ts: now,
    tool: 'workflow-data',
    source: {
      sessions: {
        base: sessionsBaseUrl,
        method: injected ? 'sessions/list（工作台既有缓存，投影，零 token）' : 'sessions/list（投影，零 token）',
        cached: fromCache,
        cacheAgeMs
      },
      tasks: 'state/worklist.jsonl（replay 回放）+ state/tasks/*.md',
      deliveries: 'records/交付/*.md 文件名 + mtime',
      skills: SKILLS_DIR,
      roster: 'state/roster.json',
      docs: 'docs/项目目标.md + docs/鲟鱼资产与架构盘点*'
    },
    error: sessionsErr || null,
    window: { label: typeof window === 'number' ? window + 'ms' : String(window), ms: windowMs, includeAll: Boolean(includeAll) },
    counts: {
      agents: agents.length,
      agentsTotal: items.filter((s) => !s.blank).length,
      live: agents.filter((a) => a.live).length,
      running: agents.filter((a) => a.running).length,
      staleHidden: agents.filter((a) => a.stale).length,
      skills: skills.length,
      timeline: timeline.rows.length,
      timelineTotal: timeline.total,
      taskFiles,
      ledgerTasks: tasks.length
    },
    agents,
    skills,
    timeline: timeline.rows,
    project,
    // 边界（照着方案§四写进响应里，免得页面误以为它是实时全量）
    bounds: [
      '只读：不在工作台里下指令、不派单',
      '「正在做什么」取 projections.workingActivity，不是实时截屏，滞后几十秒正常',
      '时间线只覆盖有台账事件/有交付的动作，纯聊天不进时间线',
      '会话默认只显示「在跑 + 窗口内动过 + 名册里的工号」；要全量传 includeAll=1',
      '「目标」来自名册 currentTask 与 docs\\项目目标.md —— projections.goal 全空，不用它',
      '技能「谁用过」取 subagentCatalog，目前几乎为空，空就是空，不编'
    ]
  };
}

// ── 9. 直接跑：给人看，或给自检脚本 import ──────────────────────────────────
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const arg = (k, d = null) => {
    const hit = process.argv.find((a) => a.startsWith(`--${k}=`));
    return hit ? hit.slice(k.length + 3) : d;
  };
  const outFile = arg('out', null);
  const data = await buildWorkflowData({
    force: process.argv.includes('--force'),
    window: arg('window', '24h'),
    includeAll: process.argv.includes('--all'),
    timelineLimit: Number(arg('timeline', 200))
  });

  if (outFile) {
    fs.writeFileSync(outFile, JSON.stringify(data, null, 2), 'utf8');
    console.log(`已写出 ${outFile}`);
  }

  console.log(`\n会话 ${data.counts.agents}/${data.counts.agentsTotal}（live ${data.counts.live}，running ${data.counts.running}）`);
  console.log(`技能 ${data.counts.skills} · 时间线 ${data.counts.timeline}/${data.counts.timelineTotal} · 台账票 ${data.counts.ledgerTasks} · 票文件 ${data.counts.taskFiles}`);
  if (data.error) console.log('⚠ 会话错误：' + data.error);

  console.log('\n工位墙：');
  for (const a of data.agents.slice(0, 14)) {
    const p = a.context.percent == null ? '—' : a.context.percent + '%';
    const flag = a.context.state === 'red' ? '🔴' : a.context.state === 'yellow' ? '🟡' : '🟢';
    const dot = a.live ? '●' : a.running ? '◉' : '○';
    console.log(`  ${padCJK(a.no ?? '--', 3)} ${dot} ${padCJK(String(a.title).slice(0, 22), 46)} ${flag}${(p).padStart(6)}  ${padCJK(a.idleText ?? '', 10)} ${a.ticket ? '票 ' + a.ticket.ticket : ''}`);
    if (a.goal) console.log(`      目标：${a.goal.slice(0, 70)}`);
    if (a.doingText) console.log(`      正在：${a.doingText.slice(0, 70)}`);
  }

  const groups = new Map();
  for (const s of data.skills) groups.set(s.group, (groups.get(s.group) ?? 0) + 1);
  console.log('\n技能分组：' + [...groups.entries()].map(([g, n]) => `${g} ${n}`).join(' · '));

  console.log('\n最近时间线：');
  for (const t of data.timeline.slice(0, 8)) {
    console.log(`  ${t.atLocal ?? ''}  ${padCJK(t.agent ?? '--', 3)} ${padCJK(t.kind, 6)} ${padCJK(t.ticket ?? '', 8)} ${t.text.slice(0, 46)}`);
  }

  console.log('\n项目：目标 ' + data.project.goal.goals.length + ' 条 · 主线 ' + data.project.goal.mainlines.length + ' 条 · 思路 ' + data.project.approach.length + ' 份 · 里程碑 ' + data.project.milestones.length + ' 条');
  console.log('票状态：' + JSON.stringify(data.project.stats.tasksByState));
}
