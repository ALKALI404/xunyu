#!/usr/bin/env node
/**
 * scripts/lib/mem-core.mjs —— 内存看板纯函数（WS-034）
 *
 * 只做「算」，不做 IO 以外的事：归因表解析 / 进程归组 / 一帧汇总 / 结论句 / 历史裁剪。
 * 采样、落盘、路由在 scripts/routes/mem.mjs；页面在 workdesk-server.mjs（三处挂载）。
 *
 * 口径（方案 §1.3，写死）：
 *   · mb = PrivateMemorySize64（进程私有提交），MB 整数；组和 ≈ 整机已用（差 5–10%，含已换出页）
 *   · wsMB = WorkingSet64，只作参考（共享页重复计，组和会大于整机）
 *   · 没采到的一律 null，不给 0
 */
import fs from 'node:fs';

/** 六组固定顺序（展示顺序 = 归因匹配的兜底顺序） */
export const GROUP_ORDER = ['core', 'bridge', 'window', 'qq', 'system', 'other'];
export const GROUP_LABELS = {
  core: '鲟鱼·核心', bridge: '鲟鱼·桥与MCP', window: '鲟鱼·窗口',
  qq: 'QQ', system: '系统', other: '其他',
};
/** 每组 procs 最多给多少条（其余折成 restCount/restMB） */
export const TOP_PROCS = 20;

const MB = 1024 * 1024;
const round1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const toMB = (bytes) => (Number.isFinite(Number(bytes)) ? Math.round(Number(bytes) / MB) : null);

/**
 * 读归因表并编译正则。坏文件直接抛错，调用方负责保留上一份好表。
 * → { fallback, groups:[{key,label,match:[{kind,re?|port?|needle?}]}] }
 */
export function loadAttribution(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!raw || !Array.isArray(raw.groups) || raw.groups.length === 0) {
    throw new Error('归因表没有 groups 数组');
  }
  const groups = raw.groups.map((g, gi) => {
    if (!g || typeof g !== 'object' || !g.key) throw new Error(`第 ${gi + 1} 组缺 key`);
    const label = String(g.label ?? GROUP_LABELS[g.key] ?? g.key);
    const match = (Array.isArray(g.match) ? g.match : []).map((m, mi) => {
      if (!m || typeof m !== 'object') throw new Error(`第 ${gi + 1} 组第 ${mi + 1} 条规则不是对象`);
      if (typeof m.exe === 'string' && m.exe) return { kind: 'exe', src: m.exe, re: new RegExp(m.exe, 'i') };
      if (Number.isFinite(Number(m.port))) return { kind: 'port', port: Number(m.port) };
      if (typeof m.cmdIncludes === 'string' && m.cmdIncludes) return { kind: 'cmd', needle: m.cmdIncludes.toLowerCase() };
      throw new Error(`第 ${gi + 1} 组第 ${mi + 1} 条规则缺 exe/port/cmdIncludes`);
    });
    return { key: String(g.key), label, match };
  });
  return { fallback: String(raw.fallback ?? 'other'), groups };
}

/**
 * 把进程归到六组。
 * 顺序（实测修正，避免 core 的通用路径规则吞掉窗口子树）：
 *   exe → port → msedgewebview2 继承根宿主 → cmdIncludes → QQ/窗口祖先继承 → fallback
 * procs: [{pid,name,priv,ws,path,ppid,cmd,ports}]
 * → Map<pid, groupKey>
 */
export function attribute(procs, attribution) {
  const list = Array.isArray(procs) ? procs : [];
  const groups = attribution?.groups ?? [];
  const fallback = attribution?.fallback ?? 'other';
  const assigned = new Map();
  const byPid = new Map();
  for (const p of list) byPid.set(Number(p.pid), p);

  // 1) exe 名
  for (const g of groups) {
    for (const rule of g.match) {
      if (rule.kind !== 'exe') continue;
      for (const p of list) {
        if (assigned.has(p.pid)) continue;
        if (rule.re.test(String(p.name ?? ''))) assigned.set(p.pid, g.key);
      }
    }
  }
  // 2) 监听端口
  for (const g of groups) {
    for (const rule of g.match) {
      if (rule.kind !== 'port') continue;
      for (const p of list) {
        if (assigned.has(p.pid)) continue;
        if ((p.ports ?? []).includes(rule.port)) assigned.set(p.pid, g.key);
      }
    }
  }
  // 3) WebView2 子树归根宿主所在组（窗口 / 其他宿主都适用）
  for (const p of list) {
    if (assigned.has(p.pid)) continue;
    if (String(p.name ?? '').toLowerCase() !== 'msedgewebview2') continue;
    let cur = byPid.get(Number(p.ppid));
    let guard = 0;
    while (cur && guard++ < 32) {
      if (assigned.has(cur.pid)) { assigned.set(p.pid, assigned.get(cur.pid)); break; }
      cur = byPid.get(Number(cur.ppid));
    }
  }
  // 4) cmdline 子串
  for (const g of groups) {
    for (const rule of g.match) {
      if (rule.kind !== 'cmd') continue;
      for (const p of list) {
        if (assigned.has(p.pid)) continue;
        if (String(p.cmd ?? '').toLowerCase().includes(rule.needle)) assigned.set(p.pid, g.key);
      }
    }
  }
  // 5) 兜底继承：祖先在 QQ / 窗口 组里就跟着走（QQNT 的 renderer 其实会直接命中，这条是保险）
  for (const p of list) {
    if (assigned.has(p.pid)) continue;
    let cur = byPid.get(Number(p.ppid));
    let guard = 0;
    while (cur && guard++ < 64) {
      const k = assigned.get(cur.pid);
      if (k === 'qq' || k === 'window') { assigned.set(p.pid, k); break; }
      cur = byPid.get(cur.ppid);
    }
  }
  // 6) 其余
  for (const p of list) if (!assigned.has(p.pid)) assigned.set(p.pid, fallback);
  return assigned;
}

/** DSH 宿主进程判定：Electron 主进程跑 lib\host.js（runner 是它的子进程，名字一样但 cmd 不同） */
export function isDshHost(proc) {
  return /^dsh next$/i.test(String(proc?.name ?? '').trim())
    && /host\.js/i.test(String(proc?.cmd ?? ''));
}

function sessionNote(sessions) {
  const list = (Array.isArray(sessions) ? sessions : []).filter((s) => s && s.title);
  if (!list.length) return null;
  let max = list[0];
  for (const s of list) if (Number(s.tokens ?? 0) > Number(max.tokens ?? 0)) max = s;
  const m = /工号\s*([0-9]{2})/.exec(String(max.title));
  const tag = m ? `工号${m[1]}` : String(max.title);
  const k = Math.round(Number(max.tokens ?? 0) / 1000);
  return `DSH 宿主 · ${list.length} 个会话，最大 ${tag}=${k}k`;
}

function procNote(p, sessions) {
  if (isDshHost(p)) return sessionNote(sessions);
  const ports = Array.isArray(p.ports) ? p.ports : [];
  if (ports.includes(9343)) return '彭艳助手（非鲟鱼）';
  if (ports.includes(9353)) return 'wg-shim（非鲟鱼）';
  if (ports.length) return `:${ports[0]}`;
  return null;
}

/** 一句人话（方案 §4.7 四条优先级，取第一条能成立的） */
export function buildHeadline(frame) {
  if (!frame || !Number.isFinite(frame.usedMB) || !Number.isFinite(frame.xunyuMB)) return null;
  const usedG = (frame.usedMB / 1024).toFixed(1);
  const xunyuG = (frame.xunyuMB / 1024).toFixed(1);
  const g = (key) => frame.groups.find((x) => x.key === key) ?? { mb: 0, label: GROUP_LABELS[key], procs: [] };
  const other = g('other');
  const core = g('core');
  const qq = g('qq');
  const otherTop = (other.procs ?? [])[0] ?? null;

  if (otherTop && Number(otherTop.mb) >= 1000 && Number(otherTop.mb) > frame.xunyuMB) {
    const name = /^DSH NEXT$/i.test(otherTop.name) ? 'DSH 宿主' : otherTop.name;
    return `现在 ${usedG}G，最大头 ${name} ${(otherTop.mb / 1024).toFixed(1)}G（非鲟鱼），鲟鱼这套 ${xunyuG}G`;
  }
  if (Number(core.mb) <= 1024 && Number(qq.mb) >= 800) {
    return `现在 ${usedG}G，主要不是鲟鱼：QQ ${(qq.mb / 1024).toFixed(1)}G，鲟鱼这套 ${xunyuG}G`;
  }
  const badPct = Number(frame.alerts?.badPct ?? 92);
  const maxGroup = [...frame.groups].sort((a, b) => Number(b.mb) - Number(a.mb))[0] ?? g('other');
  const maxName = maxGroup.label;
  const maxG = (Number(maxGroup.mb) / 1024).toFixed(1);
  if (Number(frame.usedPct) >= badPct) {
    return `现在 ${usedG}G（${frame.usedPct}%），偏紧。鲟鱼这套 ${xunyuG}G，最大头 ${maxName} ${maxG}G`;
  }
  const pctOfUsed = frame.usedMB > 0 ? ((frame.xunyuMB / frame.usedMB) * 100).toFixed(0) : '0';
  return `现在 ${usedG}G，鲟鱼这套 ${xunyuG}G（${pctOfUsed}%），最大头 ${maxName} ${maxG}G`;
}

function alertOf(usedPct, cfg) {
  const warnPct = Number.isFinite(Number(cfg?.warnPct)) ? Number(cfg.warnPct) : 85;
  const badPct = Number.isFinite(Number(cfg?.badPct)) ? Number(cfg.badPct) : 92;
  if (!Number.isFinite(usedPct)) return { level: 'ok', warnPct, badPct, message: null };
  if (usedPct >= badPct) return { level: 'bad', warnPct, badPct, message: null };   // 文案要总表，下面补
  if (usedPct >= warnPct) return { level: 'warn', warnPct, badPct, message: null };
  return { level: 'ok', warnPct, badPct, message: null };
}

/**
 * 汇总一帧（不含 series；series 由路由从历史补）。
 * procs: 原始帧 [{pid,name,priv,ws,path}]；meta: {at, procs:[{id,ppid,cmd}]}；ports: [{port,pid}]
 * totals: {totalMB, freeMB}；attribution: loadAttribution 的产物；alerts: {warnPct,badPct}；sessions: [{title,tokens}]
 */
export function buildFrame({ procs, meta, ports, totals, attribution, alerts, sessions } = {}) {
  const sampledAt = Number(meta?.at);
  const byMeta = new Map();
  for (const m of meta?.procs ?? []) byMeta.set(Number(m.id), m);
  const portsByPid = new Map();
  for (const it of ports ?? []) {
    const pid = Number(it?.pid);
    const port = Number(it?.port);
    if (!Number.isFinite(pid) || !Number.isFinite(port)) continue;
    const arr = portsByPid.get(pid) ?? [];
    arr.push(port);
    portsByPid.set(pid, arr);
  }
  const merged = (procs ?? []).map((p) => {
    const pid = Number(p.pid ?? p.id);
    const m = byMeta.get(pid);
    return {
      pid,
      name: String(p.name ?? ''),
      priv: p.priv,
      ws: p.ws,
      path: String(p.path ?? ''),
      ppid: Number(m?.ppid ?? p.ppid ?? 0),
      cmd: String(m?.cmd ?? p.cmd ?? '').slice(0, 120),
      ports: (portsByPid.get(pid) ?? []).sort((a, b) => a - b),
    };
  });

  const assigned = attribute(merged, attribution);
  const buckets = new Map(GROUP_ORDER.map((k) => [k, []]));
  for (const p of merged) {
    const key = assigned.get(p.pid) ?? attribution?.fallback ?? 'other';
    (buckets.get(key) ?? buckets.get('other')).push(p);
  }

  const groups = GROUP_ORDER.map((key) => {
    const rows = (buckets.get(key) ?? [])
      .map((p) => ({
        pid: p.pid,
        name: p.name,
        mb: toMB(p.priv) ?? 0,
        wsMB: toMB(p.ws),
        note: procNote(p, sessions),
        cmd: p.cmd || null,
        ports: p.ports,
      }))
      .sort((a, b) => b.mb - a.mb);
    const shown = rows.slice(0, TOP_PROCS);
    const rest = rows.slice(TOP_PROCS);
    return {
      key,
      label: GROUP_LABELS[key],
      mb: rows.reduce((n, r) => n + r.mb, 0),
      pct: null,
      shareOfXunyu: null,
      count: rows.length,
      procs: shown,
      restCount: rest.length,
      restMB: rest.reduce((n, r) => n + r.mb, 0),
    };
  });

  const sixSum = groups.reduce((n, g) => n + g.mb, 0);
  const xunyuMB = groups.filter((g) => ['core', 'bridge', 'window', 'qq'].includes(g.key))
    .reduce((n, g) => n + g.mb, 0);
  for (const g of groups) {
    g.pct = sixSum > 0 ? round1((g.mb / sixSum) * 100) : null;
    g.shareOfXunyu = ['core', 'bridge', 'window', 'qq'].includes(g.key) && xunyuMB > 0
      ? round1((g.mb / xunyuMB) * 100)
      : null;
  }

  const totalMB = Number.isFinite(Number(totals?.totalMB)) ? Math.round(Number(totals.totalMB)) : null;
  const freeMB = Number.isFinite(Number(totals?.freeMB)) ? Math.round(Number(totals.freeMB)) : null;
  const usedMB = totalMB != null && freeMB != null ? totalMB - freeMB : null;
  const usedPct = usedMB != null && totalMB > 0 ? round1((usedMB / totalMB) * 100) : null;
  const xunyuPct = usedMB != null && usedMB > 0 ? round1((xunyuMB / usedMB) * 100) : null;

  const frame = {
    ok: true,
    at: null,                       // 路由每次响应时填
    sampledAt: Number.isFinite(sampledAt) ? new Date(sampledAt).toISOString() : null,
    ageMs: null,
    stale: false,
    metric: 'priv',
    totalMB,
    freeMB,
    usedMB,
    usedPct,
    groups,
    xunyuMB,
    xunyuPct,
    headline: null,
    series: [],
    alerts: alertOf(usedPct, alerts),
    notes: ['各组 MB 为进程私有提交之和（含已换出页），内环合计≈不等于整机已用；工作集口径更大，仅作参考'],
  };

  // 92% 那一句提示（方案 §4.4 只要求 bad 时给；warn 靠页头变色）
  if (frame.alerts.level === 'bad') {
    const top = [...groups].filter((g) => ['core', 'bridge', 'window', 'qq'].includes(g.key))
      .sort((a, b) => b.mb - a.mb).slice(0, 2);
    const tips = top.map((g) => `${g.label} ${(g.mb / 1024).toFixed(1)}G`).join(' ／ ');
    frame.alerts.message = `现在 ${usedPct}%，鲟鱼这套 ${(xunyuMB / 1024).toFixed(1)}G。想降：${tips || '—'}`;
  }

  frame.headline = buildHeadline(frame);
  return frame;
}

/** 无数据帧（采样器还没出第一帧 / 文件被挪走）：字段 null，groups 空，绝不写 0 */
export function emptyFrame(nowMs = Date.now()) {
  return {
    ok: true,
    at: new Date(nowMs).toISOString(),
    sampledAt: null,
    ageMs: null,
    stale: true,
    metric: 'priv',
    totalMB: null,
    freeMB: null,
    usedMB: null,
    usedPct: null,
    groups: [],
    xunyuMB: null,
    xunyuPct: null,
    headline: null,
    series: [],
    alerts: { level: 'ok', warnPct: 85, badPct: 92, message: null },
    notes: ['还没有采到第一帧（采样器刚起或文件被挪走）；这里给 null 不给 0'],
  };
}

/** 24h 历史裁剪：坏行跳过，按 t 升序，最多 1,440 点 */
export function trimHistory(lines, nowMs, keepMs = 24 * 3600 * 1000) {
  const minT = nowMs - keepMs;
  const out = [];
  for (const line of lines ?? []) {
    const s = String(line).trim();
    if (!s) continue;
    let row = null;
    try { row = JSON.parse(s); } catch { continue; }
    const t = Number(row?.t);
    if (!Number.isFinite(t) || t < minT || t > nowMs + 60000) continue;
    const used = Number(row?.usedMB);
    out.push({ t, usedMB: Number.isFinite(used) ? Math.round(used) : null });
  }
  out.sort((a, b) => a.t - b.t);
  return out.length > 1440 ? out.slice(out.length - 1440) : out;
}
