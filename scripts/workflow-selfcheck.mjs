// scripts/workflow-selfcheck.mjs —— 工作流可视化的自检（方案 §三.3）
//
// 干什么：把 /api/workflow 当成一次真实调用打一遍，逐项检查「该有东西的地方有没有东西」。
// 为什么不用单测：这一页的价值全在**接上真数据**；字段对不对不重要，空不空才要命。
//   一个字段悄悄变空，页面照样渲染，只是成了摆设 —— 那比报错更难发现。
//
// 用法：
//   node scripts\workflow-selfcheck.mjs
//   node scripts\workflow-selfcheck.mjs --url=http://127.1.1.2:9340
// 退出码：0 全过 / 1 有失败 / 2 连不上服务
//
// 只读：不写任何文件，不改任何状态。

const arg = (k, d = null) => {
  const hit = process.argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};

const BASE = String(arg('url', 'http://127.1.1.2:9340')).replace(/\/+$/, '');
const TIMEOUT_MS = Number(arg('timeout', 30000));

const results = [];
const ok = (name, detail) => results.push({ pass: true, name, detail });
const bad = (name, detail) => results.push({ pass: false, name, detail });

function check(name, cond, detail) {
  if (cond) ok(name, detail); else bad(name, detail);
  return Boolean(cond);
}

// ── 取数据 ──────────────────────────────────────────────────────────────────
// 工作台刚重启时到 DSH 的 RPC 还是冷的，第一次常常 2.5 秒超时（既有 /api/agents 同样如此）。
// 自检不该因为这个判失败 —— 给它一段宽限期，等接口自己爬起来；超了才算真失败。
const GRACE_MS = Number(arg('grace', 20000));
let data = null;
let httpStatus = 0;
let lastError = '';

async function hitOnce() {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}/api/workflow`, { signal: ctl.signal, headers: { accept: 'application/json' } });
    httpStatus = res.status;
    const text = await res.text();
    try { return JSON.parse(text); } catch {
      lastError = `HTTP ${httpStatus}，响应不是 JSON（前 120 字：${text.slice(0, 120)}）`;
      return null;
    }
  } catch (error) {
    lastError = String(error?.message ?? error);
    return null;
  } finally { clearTimeout(timer); }
}

const deadline = Date.now() + GRACE_MS;
let attempts = 0;
let warm = false;
while (Date.now() < deadline) {
  attempts++;
  data = await hitOnce();
  if (data && data.ok === true && Number(data.counts?.agents) > 0) { warm = true; break; }
  if (data) lastError = data.error || lastError;
  if (!data && httpStatus === 0) {
    // 端口都没开，等也没用
    console.error(`连不上 ${BASE}/api/workflow：${lastError}`);
    console.error('先确认工作台在跑：node tools\\db.mjs check，或 node scripts\\supervisor.mjs --status');
    process.exit(2);
  }
  await new Promise((r) => setTimeout(r, 1500));
}

if (!data) {
  console.error(`等了 ${GRACE_MS}ms 还是没拿到数据：${lastError}`);
  process.exit(2);
}
if (!warm && attempts > 1) {
  console.log(`（宽限 ${GRACE_MS}ms 内试了 ${attempts} 次仍未就绪，按失败判）`);
}

// ── 一层：接口本身 ──────────────────────────────────────────────────────────
check('HTTP 200', httpStatus === 200, `实际 ${httpStatus}`);
check('ok=true', data.ok === true, data.error ? `error=${data.error}` : '');
check('有边界声明', Array.isArray(data.bounds) && data.bounds.length > 0, `${data.bounds?.length ?? 0} 条`);

const c = data.counts ?? {};
check('会话条数 > 0', Number(c.agents) > 0, `agents=${c.agents ?? 0}（总 ${c.agentsTotal ?? 0}）`);

// ── 二层：工位墙 ────────────────────────────────────────────────────────────
const agents = Array.isArray(data.agents) ? data.agents : [];
check('工位墙非空', agents.length > 0, `${agents.length} 张卡`);

const REQUIRED_AGENT = ['id', 'title', 'idleText', 'context', 'running'];
const missing = [];
for (const a of agents) {
  for (const k of REQUIRED_AGENT) {
    if (a[k] === undefined || a[k] === null) missing.push(`${a.short ?? a.id}.${k}`);
  }
}
check('每张卡必填字段齐', missing.length === 0, missing.length ? '缺：' + missing.slice(0, 8).join(', ') : `${agents.length} 张全齐`);

// 深链：给不出链接是能力问题，但**必须表态** —— 要么给一个能点开的链接，要么写清为什么没有。
// 不许留一个字段悄悄缺了（11-23→12-06 之间就是靠"留 null 不解释"含糊过去的）。
const vagueLink = agents.filter((a) => !('deepLink' in a) || (a.deepLink === null && !a.deepLinkReason));
check('深链状态明确', vagueLink.length === 0, vagueLink.length ? `${vagueLink.length} 张既没链接也没原因` : 'null 均带原因');

const withContext = agents.filter((a) => a.context && Number(a.context.tokens) > 0);
check('上下文占用可读', withContext.length > 0, `${withContext.length}/${agents.length} 张有 tokens`);

const badState = agents.filter((a) => a.context && !['green', 'yellow', 'red', 'unknown'].includes(a.context.state));
check('上下文状态取值合法', badState.length === 0, badState.length ? `${badState.length} 张取值异常` : 'green/yellow/red/unknown');

// 目标与进度：允许为空，但**必须有来源说明**，别假装是 DSH 给的
const withGoal = agents.filter((a) => a.goal);
check('目标有来源标注', withGoal.every((a) => a.goalSource), `${withGoal.length} 张有目标`);

// ── 三层：技能库 ────────────────────────────────────────────────────────────
const skills = Array.isArray(data.skills) ? data.skills : [];
check('技能数 ≥ 40', skills.length >= 40, `实际 ${skills.length}`);
check('技能有说明', skills.filter((s) => s.desc && s.desc.length > 5).length >= Math.min(35, skills.length), `${skills.filter((s) => s.desc && s.desc.length > 5).length}/${skills.length} 条有 description`);
check('技能有分组', skills.every((s) => s.group), `${new Set(skills.map((s) => s.group)).size} 个组`);

// ── 四层：时间线 ────────────────────────────────────────────────────────────
const timeline = Array.isArray(data.timeline) ? data.timeline : [];
check('时间线非空', timeline.length > 0, `${timeline.length}/${data.counts?.timelineTotal ?? '?'} 条`);
const tlMissing = timeline.filter((t) => !t.atLocal || !t.kind || !t.text).length;
check('时间线字段齐', tlMissing === 0, tlMissing ? `${tlMissing} 条缺字段` : '时间/类型/文本都有');
const sorted = timeline.every((t, i) => i === 0 || (timeline[i - 1].at ?? 0) >= (t.at ?? 0));
check('时间线按时间倒序', sorted, sorted ? '' : '排序不对，页面会乱跳');

// ── 五层：项目脉络 ──────────────────────────────────────────────────────────
const pr = data.project ?? {};
check('目标条目非空', Array.isArray(pr.goal?.goals) && pr.goal.goals.length > 0, `${pr.goal?.goals?.length ?? 0} 条`);
check('思路来源非空', Array.isArray(pr.approach) && pr.approach.length > 0, `${pr.approach?.length ?? 0} 份`);
check('里程碑非空', Array.isArray(pr.milestones) && pr.milestones.length > 0, `${pr.milestones?.length ?? 0} 条`);
check('票状态非空', pr.stats && Object.keys(pr.stats.tasksByState ?? {}).length > 0, JSON.stringify(pr.stats?.tasksByState ?? {}));

// ── 汇总 ────────────────────────────────────────────────────────────────────
const failed = results.filter((r) => !r.pass);
console.log(`\n工作流自检 · ${BASE}/api/workflow · ${data.at ?? ''}\n`);
for (const r of results) {
  console.log(`${r.pass ? '✅' : '❌'} ${r.name.padEnd(18)} ${r.detail ?? ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  console.log('\n失败项：');
  for (const r of failed) console.log(`  · ${r.name} ${r.detail ?? ''}`);
  process.exit(1);
}
process.exit(0);
