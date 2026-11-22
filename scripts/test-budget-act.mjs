// scripts/test-budget-act.mjs —— UG-092：budgetAct 必须听 enforce
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { budgetAct, LOCK_FILE, ALERTS_FILE, BUDGET_FILE } from './budget-gate.mjs';

const readOrNull = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
const restore = (f, v) => { if (v == null) { try { fs.rmSync(f, { force: true }); } catch { /* */ } } else fs.writeFileSync(f, v, 'utf8'); };

test('enforce=0：不写锁、不发信、actions 为空', () => {
  const cfg = JSON.parse(fs.readFileSync(BUDGET_FILE, 'utf8'));
  assert.equal(String(cfg.enforce), '0', '前置：budget.json 当前应是 enforce=0');
  const lockBak = readOrNull(LOCK_FILE);
  const alertsBak = readOrNull(ALERTS_FILE);
  try {
    // 用锁当天的 now，避免触发跨天 expired 清理干扰断言
    const lock = lockBak ? JSON.parse(lockBak) : null;
    const now = lock && lock.at ? Number(lock.at) : Date.now();
    let mailed = 0;
    const r = budgetAct({ now, spentOverride: 9999, dry: false, mailFn: () => { mailed += 1; return 1; } });
    assert.deepEqual(r.actions, []);
    assert.equal(mailed, 0, '不应发「已自动停派」');
    assert.equal(readOrNull(LOCK_FILE), lockBak, '锁文件不应被改写');
    assert.equal(readOrNull(ALERTS_FILE), alertsBak, '不应新增告警');
    assert.equal(r.gate.enforced, false);
  } finally {
    restore(LOCK_FILE, lockBak);
    restore(ALERTS_FILE, alertsBak);
  }
});

test('enforce=1 + hard=0：仍锁并发告警（对照，防误伤）', () => {
  const lockBak = readOrNull(LOCK_FILE);
  const alertsBak = readOrNull(ALERTS_FILE);
  try {
    let mailed = 0;
    const r = budgetAct({ spentOverride: 9999, dry: false, enforce: true, mailFn: () => { mailed += 1; return 1; } });
    assert.ok(r.actions.some((a) => a.type === 'hard-lock'), JSON.stringify(r.actions));
    assert.ok(r.actions.some((a) => a.type === 'hard-alert'), JSON.stringify(r.actions));
    assert.equal(mailed, 1);
    assert.ok(fs.existsSync(LOCK_FILE), 'enforce=1 时应写锁');
  } finally {
    restore(LOCK_FILE, lockBak);
    restore(ALERTS_FILE, alertsBak);
  }
});
