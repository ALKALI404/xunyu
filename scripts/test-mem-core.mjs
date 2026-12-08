#!/usr/bin/env node
/**
 * scripts/test-mem-core.mjs —— 内存看板纯函数单测（WS-034）
 * 跑法：node --test scripts\test-mem-core.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadAttribution, attribute, buildFrame, buildHeadline, trimHistory, emptyFrame,
  GROUP_ORDER, TOP_PROCS,
} from './lib/mem-core.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-core-'));
const attrFile = path.join(dir, 'attr.json');
fs.writeFileSync(attrFile, JSON.stringify({
  fallback: 'other',
  groups: [
    { key: 'core', label: '鲟鱼·核心', match: [{ exe: '^DSH NEXT$' }, { port: 9340 }, { cmdIncludes: 'scripts\\' }] },
    { key: 'window', label: '鲟鱼·窗口', match: [{ exe: '^XunyuWebWindow$' }, { port: 9342 }] },
    { key: 'qq', label: 'QQ', match: [{ exe: '^QQ$' }] },
  ],
}), 'utf8');

test('loadAttribution：编译 exe/port/cmd 三类规则，坏文件抛错', () => {
  const a = loadAttribution(attrFile);
  assert.equal(a.fallback, 'other');
  assert.equal(a.groups.length, 3);
  const core = a.groups[0];
  assert.equal(core.match[0].kind, 'exe');
  assert.ok(core.match[0].re.test('dsh next'), 'exe 正则大小写不敏感');
  assert.equal(core.match[1].kind, 'port');
  assert.equal(core.match[1].port, 9340);
  assert.equal(core.match[2].kind, 'cmd');
  assert.equal(core.match[2].needle, 'scripts\\');

  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{oops', 'utf8');
  assert.throws(() => loadAttribution(bad));
  fs.writeFileSync(bad, JSON.stringify({ groups: [{ key: 'x', match: [{}] }] }), 'utf8');
  assert.throws(() => loadAttribution(bad), /缺 exe\/port\/cmdIncludes/);
});

test('attribute：exe / port / cmd 顺序，WebView2 归根宿主，QQ 子树继承，兜底 other', () => {
  const a = loadAttribution(attrFile);
  const procs = [
    { pid: 1, name: 'DSH NEXT', ppid: 0, cmd: 'app.asar\\lib\\host.js', ports: [] },
    { pid: 2, name: 'node', ppid: 0, cmd: 'node relay.mjs', ports: [9334] },        // 端口不在本表 → other
    { pid: 3, name: 'XunyuWebWindow', ppid: 0, cmd: '', ports: [] },
    { pid: 4, name: 'msedgewebview2', ppid: 3, cmd: '', ports: [] },               // 继承窗口
    { pid: 5, name: 'QQ', ppid: 0, cmd: '', ports: [] },
    { pid: 6, name: 'helper', ppid: 5, cmd: '', ports: [] },                        // 继承 QQ
    { pid: 7, name: 'notepad', ppid: 1, cmd: '', ports: [] },                       // 兜底 other
    { pid: 8, name: 'node', ppid: 0, cmd: 'node scripts\\workdesk-server.mjs', ports: [9340] },
  ];
  const m = attribute(procs, a);
  assert.equal(m.get(1), 'core');
  assert.equal(m.get(2), 'other', '本表没有 9334 端口规则，落兜底');
  assert.equal(m.get(3), 'window');
  assert.equal(m.get(4), 'window', 'msedgewebview2 归到根宿主');
  assert.equal(m.get(5), 'qq');
  assert.equal(m.get(6), 'qq', 'QQ 子树继承');
  assert.equal(m.get(7), 'other');
  assert.equal(m.get(8), 'core', '端口 9340 先命中');
});

test('buildFrame：六组固定顺序、MB 整数、xunyu 四组和、note 带会话数', () => {
  const a = loadAttribution(attrFile);
  const procs = [
    { pid: 1, name: 'DSH NEXT', priv: 2482 * 1048576, ws: 2712 * 1048576, path: 'x', ppid: 0, cmd: 'app.asar\\lib\\host.js', ports: [53008] },
    { pid: 2, name: 'XunyuWebWindow', priv: 99 * 1048576, ws: 120 * 1048576, path: 'x', ppid: 0, cmd: '', ports: [] },
    { pid: 3, name: 'QQ', priv: 1193 * 1048576, ws: 1200 * 1048576, path: 'x', ppid: 0, cmd: '', ports: [] },
    { pid: 4, name: 'notepad', priv: 10 * 1048576, ws: 12 * 1048576, path: 'x', ppid: 0, cmd: '', ports: [] },
  ];
  const frame = buildFrame({
    procs,
    meta: { at: Date.now(), procs: [] },
    ports: [],
    totals: { totalMB: 32000, freeMB: 10000 },
    attribution: a,
    alerts: { warnPct: 85, badPct: 92 },
    sessions: [{ title: '鲟鱼工作组工号04·代码', tokens: 531000 }, { title: '鲟鱼', tokens: 3000 }],
  });
  assert.equal(frame.groups.length, 6);
  assert.deepEqual(frame.groups.map((g) => g.key), GROUP_ORDER);
  assert.equal(frame.usedMB, 22000);
  assert.equal(frame.usedPct, 68.8);
  assert.ok(Number.isInteger(frame.groups[0].mb), 'MB 必须是整数');
  assert.equal(frame.xunyuMB, 2482 + 99 + 1193);
  assert.equal(frame.xunyuPct, Math.round(((2482 + 99 + 1193) / 22000) * 1000) / 10);
  const hostNote = frame.groups[0].procs[0].note;
  assert.match(hostNote, /DSH 宿主/);
  assert.match(hostNote, /2 个会话/);
  assert.match(hostNote, /工号04=531k/);
  assert.ok(frame.headline && frame.headline.length > 0);
  assert.equal(frame.alerts.level, 'ok');
});

test('buildFrame：没采到给 null 不给 0；top20 截断', () => {
  const a = loadAttribution(attrFile);
  const frame = buildFrame({
    procs: [{ pid: 1, name: 'notepad', priv: 5 * 1048576, ws: 6 * 1048576, ppid: 0, cmd: '', ports: [] }],
    meta: { at: Date.now(), procs: [] }, ports: [], totals: {},
    attribution: a, alerts: {}, sessions: [],
  });
  assert.equal(frame.totalMB, null);
  assert.equal(frame.usedMB, null);
  assert.equal(frame.usedPct, null);
  assert.equal(frame.xunyuPct, null);

  const many = Array.from({ length: 25 }, (_, i) => ({
    pid: 100 + i, name: 'notepad', priv: 1048576, ws: 1048576, ppid: 0, cmd: '', ports: [],
  }));
  const f2 = buildFrame({
    procs: many, meta: { at: Date.now(), procs: [] }, ports: [], totals: { totalMB: 1000, freeMB: 500 },
    attribution: a, alerts: {}, sessions: [],
  });
  const other = f2.groups.find((g) => g.key === 'other');
  assert.equal(other.count, 25);
  assert.equal(other.procs.length, TOP_PROCS);
  assert.equal(other.restCount, 5);
  assert.equal(other.restMB, 5);
});

test('buildHeadline：四条分支各走一条', () => {
  const base = {
    usedMB: 23000, xunyuMB: 6000, usedPct: 72, alerts: { badPct: 92 },
    groups: [
      { key: 'core', label: '鲟鱼·核心', mb: 4000, procs: [] },
      { key: 'bridge', label: '鲟鱼·桥与MCP', mb: 600, procs: [] },
      { key: 'window', label: '鲟鱼·窗口', mb: 100, procs: [] },
      { key: 'qq', label: 'QQ', mb: 1300, procs: [] },
      { key: 'system', label: '系统', mb: 2000, procs: [] },
      { key: 'other', label: '其他', mb: 15000, procs: [{ name: 'chrome', mb: 7000 }] },
    ],
  };
  const h1 = buildHeadline(base);
  assert.match(h1, /非鲟鱼/, 'other 大进程 ≥1G 且 > 鲟鱼这套');

  const h2 = buildHeadline({
    ...base, xunyuMB: 1500,
    groups: base.groups.map((g) => g.key === 'core' ? { ...g, mb: 800 }
      : g.key === 'qq' ? { ...g, mb: 900 }
        : g.key === 'other' ? { ...g, procs: [] } : g),
  });
  assert.match(h2, /主要不是鲟鱼/);

  const h3 = buildHeadline({
    ...base, usedPct: 95, usedMB: 30000,
    groups: base.groups.map((g) => g.key === 'other' ? { ...g, procs: [] } : g),
  });
  assert.match(h3, /偏紧/);

  const h4 = buildHeadline({
    ...base, xunyuMB: 6000, usedMB: 23000, usedPct: 72,
    groups: base.groups.map((g) => g.key === 'other' ? { ...g, mb: 3000, procs: [{ name: 'chrome', mb: 400 }] } : g),
  });
  assert.match(h4, /鲟鱼这套/);
  assert.doesNotMatch(h4, /偏紧|主要不是鲟鱼/);
});

test('trimHistory：滤掉 24h 外与坏行，按时间升序', () => {
  const now = 1_800_000_000_000;
  const lines = [
    JSON.stringify({ t: now - 1000, usedMB: 100 }),
    'not json',
    JSON.stringify({ t: now - 25 * 3600 * 1000, usedMB: 999 }),
    JSON.stringify({ t: now - 2000, usedMB: 90 }),
    '',
  ];
  const out = trimHistory(lines, now, 24 * 3600 * 1000);
  assert.equal(out.length, 2);
  assert.equal(out[0].usedMB, 90);
  assert.equal(out[1].usedMB, 100);
});

test('emptyFrame：null 而不是 0，groups 空', () => {
  const f = emptyFrame();
  assert.equal(f.usedMB, null);
  assert.equal(f.usedPct, null);
  assert.equal(f.groups.length, 0);
  assert.equal(f.stale, true);
});
