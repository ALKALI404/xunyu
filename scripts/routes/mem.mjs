#!/usr/bin/env node
/**
 * scripts/routes/mem.mjs —— 内存看板：进程内采样器 + GET /api/mem（WS-034）
 *
 * 采样器住在工作台进程内（方案 §1.2，Q7）：常驻一个隐藏 PowerShell 子进程，
 * stdin 下发 `frame` / `meta`，stdout 读一行 JSON；端口用 netstat（46ms）由 Node 自己跑。
 * 零 npm 依赖；页面只读；不新增 harbor 服务。
 *
 * frame 只取 id/name/ws/priv，**不取进程 Path**：无权限进程读 Path 会抛异常，实测把单帧
 * 从 16–21ms 拖到 150–180ms（同一台机、同一时刻 A/B 跑过）；归因也不靠 Path。
 *
 * 节奏（Q4）：有页面在轮询 → 5s 一帧；2 分钟没人问 → 30s 一帧（仍采）。
 * 落盘（方案 §2）：mem-latest.json 每帧原子覆盖；mem-history.jsonl 60s 一行、滚 24h；
 *                mem-daily.jsonl 跨日后补写昨天峰值（01 2026-12-08 15:45 拍：不写工作日志）。
 * 看门狗：子进程退出/超时 → 1s 起重启、指数退避到 60s；连续 3 次失败 → 503 sampler-down
 *        （有旧帧时给 200 + stale:true，页面黄条 + 上一帧灰显，绝不返 0）。
 *
 * 验收开关：WORKDESK_MEM_OFF=1 → 不启采样器（用来复现「无数据是 null 不是 0」）。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadAttribution, buildFrame, trimHistory } from '../lib/mem-core.mjs';

const execFileP = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE = path.resolve(HERE, '..', '..');
const STATE = path.join(WORKSPACE, 'state');
const LATEST = path.join(STATE, 'mem-latest.json');
const HISTORY = path.join(STATE, 'mem-history.jsonl');
const DAILY = path.join(STATE, 'mem-daily.jsonl');
const ATTR_FILE = path.join(STATE, 'mem-attribution.json');
const ALERTS_FILE = path.join(STATE, 'mem-alerts.json');
const RUN_LOG = path.join(WORKSPACE, 'logs', 'workdesk.run.log');

const ACTIVE_MS = 5000;
const IDLE_MS = 30000;
const ACTIVE_WINDOW_MS = 120000;
const STALE_MS = 15000;
const HISTORY_PERIOD_MS = 60000;
const KEEP_MS = 24 * 3600 * 1000;
/** 验收/排障用：可把 PowerShell 指到别的 exe（配一个不存在的路径就能复现 503 sampler-down） */
const PS_EXE = String(process.env.WORKDESK_MEM_PS ?? '').trim() || 'powershell.exe';

const S = {
  started: false, disabled: false, deps: null,
  timer: null, tickBusy: false,
  child: null, alive: false, fails: 0, backoff: 1000, nextChildAt: 0,
  pending: new Map(), childStartedAt: 0,
  pipeline: null, nextAttemptAt: 0,
  frame: null, rawProcs: null, lastRawAt: 0, lastTotalMB: null, lastFreeMB: null,
  metaRows: [], lastMetaAt: 0, ports: [], lastPortsAt: 0,
  lastSampleAt: 0, lastPollAt: 0, lastFreshAt: 0,
  lastHistoryAt: 0, lastTrimAt: 0, lastDailyDay: '',
  lastErr: '',
  attribution: null, attrMtimeMs: 0, attrErr: '',
  alerts: { warnPct: 85, badPct: 92 }, alertsMtimeMs: 0,
  sessionsCache: { at: 0, rows: [] }, archivedCache: null,
  series: null, seriesAt: 0,
};

function logLine(line) {
  try {
    fs.mkdirSync(path.dirname(RUN_LOG), { recursive: true });
    fs.appendFileSync(RUN_LOG, new Date().toISOString() + ' ' + line + '\n', 'utf8');
  } catch { /* 日志写不进去不影响采样 */ }
}
const iso = (ms) => (Number.isFinite(Number(ms)) ? new Date(Number(ms)).toISOString() : null);
function localDay(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}
function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

// ── 常驻 PowerShell 子进程 ────────────────────────────────────────────────────
// 一行命令进、一行 JSON 出；用 StreamWriter(UTF8 无 BOM) 保证中文路径不花。
const PS_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object System.Text.UTF8Encoding($false)))
$out.AutoFlush = $true
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $cmd = $line.Trim()
  if ($cmd -eq 'frame') {
    $rows = New-Object System.Collections.Generic.List[object]
    foreach ($p in [System.Diagnostics.Process]::GetProcesses()) {
      $priv = 0L; $ws = 0L
      try { $priv = $p.PrivateMemorySize64 } catch {}
      try { $ws = $p.WorkingSet64 } catch {}
      $rows.Add([pscustomobject]@{ id = $p.Id; name = $p.ProcessName; ws = $ws; priv = $priv })
    }
    $obj = [pscustomobject]@{ kind = 'frame'; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); procs = $rows }
    $out.WriteLine((ConvertTo-Json -InputObject $obj -Compress -Depth 4))
  }
  elseif ($cmd -eq 'meta') {
    $rows = New-Object System.Collections.Generic.List[object]
    foreach ($p in (Get-CimInstance Win32_Process)) {
      $c = [string]$p.CommandLine
      if ($c -and $c.Length -gt 120) { $c = $c.Substring(0, 120) }
      $rows.Add([pscustomobject]@{ id = [int]$p.ProcessId; ppid = [int]$p.ParentProcessId; cmd = $c })
    }
    $obj = [pscustomobject]@{ kind = 'meta'; procs = $rows }
    $out.WriteLine((ConvertTo-Json -InputObject $obj -Compress -Depth 4))
  }
}
`.replace(/^\n/, '');

function failPending(why) {
  for (const [kind, p] of S.pending) {
    try { p.reject(new Error(why)); } catch { /* ignore */ }
  }
  S.pending.clear();
}

function spawnChild() {
  if (S.disabled) return;
  const b64 = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
  let child;
  try {
    child = spawn(PS_EXE, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', b64], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    S.lastErr = '起不了 PowerShell：' + String(e?.message ?? e);
    scheduleRestart();
    return;
  }
  S.child = child;
  S.alive = true;
  S.childStartedAt = Date.now();
  child.on('error', (e) => {
    S.lastErr = 'PowerShell 子进程异常：' + String(e?.message ?? e);
    S.alive = false;
    if (S.child === child) S.child = null;
    failPending('采样器起不来：' + String(e?.message ?? e));
    scheduleRestart();
  });
  child.on('exit', (code) => {
    S.alive = false;
    if (S.child === child) S.child = null;
    failPending('采样器退出 code=' + code);
    logLine('[mem] sampler exit code=' + code);
    scheduleRestart();
  });
  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    const text = String(line ?? '').trim();
    if (!text) return;
    let msg = null;
    try { msg = JSON.parse(text); } catch { return; }
    const kind = String(msg?.kind ?? '');
    const p = S.pending.get(kind);
    if (p) { S.pending.delete(kind); p.resolve(msg); }
  });
  child.stderr.on('data', (buf) => {
    const text = String(buf ?? '').trim();
    if (text) S.lastErr = text.split('\n')[0].slice(0, 160);
  });
  child.stdin.on('error', () => { /* 子进程先退时写 stdin 会 EPIPE，忽略 */ });
}

function scheduleRestart() {
  S.nextChildAt = Date.now() + S.backoff;
  S.backoff = Math.min(60000, S.backoff * 2);
}

function ensureChild() {
  if (S.disabled) return false;
  if (S.alive) return true;
  if (Date.now() < S.nextChildAt) return false;
  spawnChild();
  return S.alive;
}

function ask(kind, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (!S.alive || !S.child) return reject(new Error('采样器没在跑'));
    if (S.pending.has(kind)) return reject(new Error('已有同类型请求在等：' + kind));
    const timer = setTimeout(() => {
      S.pending.delete(kind);
      reject(new Error(kind + ' 超时 ' + timeoutMs + 'ms'));
    }, timeoutMs);
    S.pending.set(kind, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    try { S.child.stdin.write(kind + '\n'); } catch (e) {
      S.pending.delete(kind);
      clearTimeout(timer);
      reject(e);
    }
  });
}

async function listPorts() {
  const { stdout } = await execFileP('netstat', ['-ano', '-p', 'tcp'], {
    windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024,
  });
  const seen = new Set();
  const out = [];
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    if (!line.includes('LISTENING')) continue;
    const parts = line.trim().split(/\s+/);
    const local = parts[1] ?? '';
    const pid = Number(parts[parts.length - 1]);
    const port = Number(local.split(':').pop());
    if (!Number.isFinite(port) || !Number.isFinite(pid)) continue;
    const key = port + ':' + pid;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ port, pid });
  }
  return out;
}

// ── 归因表 / 阈值：每帧 stat 一次，变了才重读 ────────────────────────────────
function getAttribution() {
  let st = null;
  try { st = fs.statSync(ATTR_FILE); } catch { /* 文件不在 */ }
  if (st && st.mtimeMs !== S.attrMtimeMs) {
    try {
      S.attribution = loadAttribution(ATTR_FILE);
      S.attrMtimeMs = st.mtimeMs;
      S.attrErr = '';
    } catch (e) {
      S.attrErr = '归因表坏了，沿用上一份：' + String(e?.message ?? e);
    }
  }
  if (S.attrErr === '' && !S.attribution) {
    // 文件从来不存在：全部落 other（页面 notes 会点名，不静默）
    S.attrErr = '归因表不存在（' + ATTR_FILE + '），全部落「其他」';
    S.attribution = { fallback: 'other', groups: [] };
  }
  return S.attribution ?? { fallback: 'other', groups: [] };
}

function getAlerts() {
  let st = null;
  try { st = fs.statSync(ALERTS_FILE); } catch { /* 用默认 */ }
  if (st && st.mtimeMs !== S.alertsMtimeMs) {
    const doc = readJsonFile(ALERTS_FILE);
    if (doc && Number.isFinite(Number(doc.warnPct)) && Number.isFinite(Number(doc.badPct))) {
      S.alerts = { warnPct: Number(doc.warnPct), badPct: Number(doc.badPct) };
      S.alertsMtimeMs = st.mtimeMs;
    }
  }
  return S.alerts;
}

async function sessionsRows() {
  const now = Date.now();
  if (now - S.sessionsCache.at < 60000 && S.sessionsCache.rows.length) return S.sessionsCache.rows;
  let items = [];
  try {
    const r = await S.deps?.sessions?.();
    items = r?.items ?? [];
  } catch { items = []; }
  // 只数「看得到的」会话：归档的不算（与工作台 /api/agents 同口径，498 → 11 那种差别就在这）
  let archived = S.archivedCache;
  if (!archived || now - archived.at > 60000) {
    archived = { at: now, ids: readArchivedIds() };
    S.archivedCache = archived;
  }
  const rows = items
    .filter((s) => !s.blank && !archived.ids.has(String(s.sessionId)))
    .map((s) => {
      const v = s.projections?.values ?? {};
      return { title: String(v.title ?? ''), tokens: Number(v.contextPressure?.pressureTokens ?? 0) || 0 };
    });
  S.sessionsCache = { at: now, rows };
  return rows;
}

function readArchivedIds() {
  try {
    const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
    const ws = JSON.parse(fs.readFileSync(path.join(home, '.dsh', 'storages', 'workspace.json'), 'utf8').replace(/^\uFEFF/, ''));
    const arr = ws?.global?.archivedSessionIds ?? ws?.archivedSessionIds ?? [];
    return new Set(arr.map(String));
  } catch { return new Set(); }
}

// ── 采样 ────────────────────────────────────────────────────────────────────
async function sampleOnce() {
  if (S.pipeline) return S.pipeline;
  const p = (async () => {
    const t0 = Date.now();
    if (!ensureChild()) throw new Error('采样器没在跑（重启等待中）');
    const raw = await ask('frame', 8000);
    const frameMs = Date.now() - t0;
    if (!raw || !Array.isArray(raw.procs)) throw new Error('frame 返回形状不对');
    const now = Date.now();
    if (!S.metaRows.length || now - S.lastMetaAt > 60000) {
      const meta = await ask('meta', 20000);
      S.metaRows = Array.isArray(meta?.procs) ? meta.procs : [];
      S.lastMetaAt = now;
    }
    if (!S.ports.length || now - S.lastPortsAt > 60000) {
      try { S.ports = await listPorts(); S.lastPortsAt = now; } catch (e) { S.lastErr = 'netstat 失败：' + String(e?.message ?? e); }
    }
    const totals = { totalMB: os.totalmem() / 1048576, freeMB: os.freemem() / 1048576 };
    const sessions = await sessionsRows();
    const attribution = getAttribution();
    const body = buildFrame({
      procs: raw.procs,
      meta: { at: raw.at, procs: S.metaRows },
      ports: S.ports,
      totals,
      attribution,
      alerts: getAlerts(),
      sessions,
    });
    body.at = iso(now);
    body.ageMs = 0;
    body.stale = false;
    if (S.attrErr) body.notes.push(S.attrErr);

    S.frame = body;
    S.rawProcs = raw.procs;
    S.lastRawAt = raw.at;
    S.lastTotalMB = totals.totalMB;
    S.lastFreeMB = totals.freeMB;
    S.lastSampleAt = now;
    S.fails = 0;
    S.backoff = 1000;
    S.nextAttemptAt = 0;
    S.lastErr = '';
    writeLatest(body);
    maybeHistory(body, now);
    maybeDaily(now);
    logLine('[mem] frame ' + frameMs + 'ms procs=' + raw.procs.length
      + ' used=' + body.usedMB + 'MB xunyu=' + body.xunyuMB + 'MB');
    return body;
  })().catch((e) => {
    S.fails += 1;
    S.lastErr = String(e?.message ?? e);
    S.nextAttemptAt = Date.now() + Math.min(30000, 2000 * S.fails);
    logLine('[mem] sample failed (' + S.fails + ')：' + S.lastErr);
    if (S.fails >= 3 && S.child) {
      try { S.child.kill(); } catch { /* ignore */ }
    }
    throw e;
  }).finally(() => { S.pipeline = null; });
  S.pipeline = p;
  return p;
}

function writeLatest(body) {
  try {
    writeAtomic(LATEST, JSON.stringify({
      at: body.at, sampledAt: body.sampledAt, metric: body.metric,
      totalMB: body.totalMB, freeMB: body.freeMB, usedMB: body.usedMB, usedPct: body.usedPct,
      groups: body.groups, xunyuMB: body.xunyuMB, xunyuPct: body.xunyuPct,
      headline: body.headline, alerts: body.alerts, notes: body.notes,
    }) + '\n');
  } catch (e) {
    logLine('[mem] mem-latest 写失败：' + String(e?.message ?? e));
  }
}

function readLatest() {
  const doc = readJsonFile(LATEST);
  if (!doc || doc.ok === false || !Array.isArray(doc.groups) || doc.groups.length !== 6) return null;
  return { ...doc, ok: true, series: [] };
}

const groupMb = (body, key) => body.groups.find((g) => g.key === key)?.mb ?? null;

function maybeHistory(body, now) {
  if (body.usedMB == null) return;
  if (now - S.lastHistoryAt < HISTORY_PERIOD_MS) return;
  S.lastHistoryAt = now;
  const row = {
    t: now,
    usedMB: body.usedMB,
    usedPct: body.usedPct,
    coreMB: groupMb(body, 'core'),
    bridgeMB: groupMb(body, 'bridge'),
    windowMB: groupMb(body, 'window'),
    qqMB: groupMb(body, 'qq'),
    sysMB: groupMb(body, 'system'),
    otherMB: groupMb(body, 'other'),
  };
  try { fs.appendFileSync(HISTORY, JSON.stringify(row) + '\n', 'utf8'); } catch (e) {
    logLine('[mem] history 写失败：' + String(e?.message ?? e));
  }
  if (now - S.lastTrimAt > 3600000) {
    S.lastTrimAt = now;
    try { trimHistoryFile(now); } catch (e) { logLine('[mem] history 裁剪失败：' + String(e?.message ?? e)); }
  }
}

function trimHistoryFile(now) {
  let lines = [];
  try { lines = fs.readFileSync(HISTORY, 'utf8').split('\n'); } catch { return; }
  const minT = now - KEEP_MS;
  const kept = [];
  for (const line of lines) {
    const s = line.trim();
    if (!s) continue;
    let row = null;
    try { row = JSON.parse(s); } catch { continue; }
    const t = Number(row?.t);
    if (Number.isFinite(t) && t >= minT && t <= now + 60000) kept.push(s);
  }
  const capped = kept.length > 1440 ? kept.slice(kept.length - 1440) : kept;
  writeAtomic(HISTORY, capped.length ? capped.join('\n') + '\n' : '');
}

function historyRows() {
  let lines = [];
  try { lines = fs.readFileSync(HISTORY, 'utf8').split('\n'); } catch { return []; }
  const out = [];
  for (const line of lines) {
    const s = line.trim();
    if (!s) continue;
    try { out.push(JSON.parse(s)); } catch { /* 坏行跳过 */ }
  }
  return out;
}

function hasDaily(date) {
  let lines = [];
  try { lines = fs.readFileSync(DAILY, 'utf8').split('\n'); } catch { return false; }
  for (const line of lines) {
    const s = line.trim();
    if (!s) continue;
    try { if (String(JSON.parse(s).date) === date) return true; } catch { /* skip */ }
  }
  return false;
}

function topGroupOf(row) {
  const pairs = [['coreMB', '核心'], ['bridgeMB', '桥与MCP'], ['windowMB', '窗口'], ['qqMB', 'QQ'], ['sysMB', '系统'], ['otherMB', '其他']];
  let best = null;
  for (const [k, label] of pairs) {
    const v = Number(row?.[k]);
    if (!Number.isFinite(v)) continue;
    if (!best || v > best.mb) best = { mb: v, label };
  }
  return best ? best.label : null;
}

/** 跨日后补写昨天一行峰值（不写工作日志：01 2026-12-08 15:45 拍的口径） */
function maybeDaily(now) {
  const today = localDay(now);
  if (S.lastDailyDay === today) return;
  S.lastDailyDay = today;
  const yesterday = localDay(now - 86400000);
  if (hasDaily(yesterday)) return;
  const rows = historyRows().filter((r) => Number.isFinite(Number(r.t)) && localDay(Number(r.t)) === yesterday);
  if (!rows.length) return;
  let peak = rows[0];
  for (const r of rows) if (Number(r.usedPct ?? 0) > Number(peak.usedPct ?? 0)) peak = r;
  const line = {
    date: yesterday,
    maxUsedPct: Number(peak.usedPct ?? 0),
    maxUsedMB: Number(peak.usedMB ?? 0),
    at: iso(Number(peak.t)),
    topGroup: topGroupOf(peak),
  };
  try { fs.appendFileSync(DAILY, JSON.stringify(line) + '\n', 'utf8'); } catch (e) {
    logLine('[mem] daily 写失败：' + String(e?.message ?? e));
  }
}

function getSeries(now) {
  if (S.series && now - S.seriesAt < 30000) return S.series;
  let lines = [];
  try { lines = fs.readFileSync(HISTORY, 'utf8').split('\n'); } catch { lines = []; }
  S.series = trimHistory(lines, now, KEEP_MS);
  S.seriesAt = now;
  return S.series;
}

// ── 循环 ────────────────────────────────────────────────────────────────────
async function tick() {
  if (S.tickBusy || S.disabled) return;
  S.tickBusy = true;
  try {
    const now = Date.now();
    if (now < S.nextAttemptAt) return;
    const active = now - S.lastPollAt < ACTIVE_WINDOW_MS;
    const interval = active ? ACTIVE_MS : IDLE_MS;
    if (!S.lastSampleAt || now - S.lastSampleAt >= interval) await sampleOnce();
  } catch { /* sampleOnce 已记账 */ } finally {
    S.tickBusy = false;
  }
}

export function startSampler(deps = null) {
  if (deps && typeof deps.sessions === 'function') S.deps = deps;
  if (S.started) return { started: !S.disabled, disabled: S.disabled };
  S.started = true;
  if (String(process.env.WORKDESK_MEM_OFF ?? '') === '1') {
    S.disabled = true;
    logLine('[mem] 采样器被 WORKDESK_MEM_OFF=1 关闭（验收/排障模式）');
    return { started: false, disabled: true };
  }
  S.timer = setInterval(() => { tick(); }, 1000);
  S.timer.unref?.();
  tick();
  logLine('[mem] sampler start（常驻 PowerShell，5s/30s）');
  return { started: true, disabled: false };
}

export function stopSampler() {
  if (S.timer) clearInterval(S.timer);
  S.timer = null;
  S.started = false;
  if (S.child) { try { S.child.kill(); } catch { /* ignore */ } }
  S.child = null;
  S.alive = false;
}

process.on('exit', () => { try { S.child?.kill(); } catch { /* ignore */ } });

// ── HTTP ────────────────────────────────────────────────────────────────────
function withSeries(body, now) {
  const ageMs = body.sampledAt ? Math.max(0, now - Date.parse(body.sampledAt)) : null;
  return {
    ...body,
    at: iso(now),
    ageMs,
    stale: Boolean(body.stale) || (ageMs != null && ageMs > STALE_MS) || S.fails > 0,
    series: body.series?.length ? body.series : getSeries(now),
  };
}

export async function handleMem({ route, method, url, deps } = {}) {
  if (route !== '/api/mem') return null;
  if (method !== 'GET') return { status: 405, body: { ok: false, error: '只支持 GET（本页只读，没有任何按钮）' } };
  startSampler(deps);
  S.lastPollAt = Date.now();
  const now = Date.now();

  const fresh = url.searchParams.get('fresh') === '1';
  const attributionPath = url.searchParams.get('attribution');

  if (fresh) {
    if (now - S.lastFreshAt < 1000) return { status: 429, body: { ok: false, code: 'fresh-too-often' } };
    S.lastFreshAt = now;
    if (!S.disabled) {
      try { await sampleOnce(); } catch { /* 下面按失败状态回 */ }
    }
  }

  const at = Date.now();   // ⚠ 必须重新取：fresh=1 会同步采一帧，用请求进来的 now 会算出负 ageMs

  if (S.fails >= 3 && !S.frame) {
    return {
      status: 503,
      body: { ok: false, code: 'sampler-down', detail: S.lastErr || '采样器连续 3 次失败' },
    };
  }

  if (attributionPath) {
    if (!path.isAbsolute(attributionPath)) {
      return { status: 400, body: { ok: false, error: '?attribution= 要绝对路径' } };
    }
    let alt = null;
    try { alt = loadAttribution(attributionPath); } catch (e) {
      return { status: 400, body: { ok: false, error: '归因表读不了：' + String(e?.message ?? e) } };
    }
    if (!S.rawProcs?.length) {
      return { status: 409, body: { ok: false, error: '还没有采样帧，先 GET /api/mem 等一帧' } };
    }
    const body = buildFrame({
      procs: S.rawProcs,
      meta: { at: S.lastRawAt, procs: S.metaRows },
      ports: S.ports,
      totals: { totalMB: S.lastTotalMB, freeMB: S.lastFreeMB },
      attribution: alt,
      alerts: getAlerts(),
      sessions: S.sessionsCache.rows,
    });
    body.notes = [...body.notes, '试算：用 ' + attributionPath + '，未落盘'];
    return { status: 200, body: withSeries({ ...body, stale: false }, at) };
  }

  const frame = S.frame ?? readLatest();
  if (!frame) return { status: 200, body: empty() };
  return { status: 200, body: withSeries(frame, at) };
}

function empty() {
  return {
    ok: true, at: iso(Date.now()), sampledAt: null, ageMs: null, stale: true, metric: 'priv',
    totalMB: null, freeMB: null, usedMB: null, usedPct: null, groups: [],
    xunyuMB: null, xunyuPct: null, headline: null, series: [],
    alerts: { level: 'ok', warnPct: S.alerts.warnPct, badPct: S.alerts.badPct, message: null },
    notes: ['还没有采到第一帧（采样器刚起或文件被挪走）；这里给 null 不给 0'],
  };
}
