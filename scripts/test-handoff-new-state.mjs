// scripts/test-handoff-new-state.mjs —— UG-094：handoff.mjs new 必须写 lastWho
import test from 'node:test';
import assert from 'node:assert/strict';

import { applyNewState } from './handoff.mjs';

test('new 落盘：lastWho = 传入 who（不再沿用上一场）', () => {
  const prev = { lastWho: '00', oldSessionId: 's-old' };
  const st = applyNewState(prev, { who: '07', handoff: 'D:\\x\\交接稿.md', sessionId: 's-new', oldSessionId: 's-old' });
  assert.equal(st.lastWho, '07');
  assert.equal(st.lastHandoff, 'D:\\x\\交接稿.md');
  assert.equal(st.newSessionId, 's-new');
  assert.equal(st.oldSessionId, 's-old');
  assert.ok(st.pendingArchive.some((p) => p.sessionId === 's-old'));
  assert.equal(prev.lastWho, '00', '不应修改原对象');
});

test('new 不带旧会话：不清空已有 pendingArchive', () => {
  const st = applyNewState({ lastWho: '00', pendingArchive: [{ sessionId: 's0' }] }, { who: '07', handoff: 'h', sessionId: 's2' });
  assert.equal(st.lastWho, '07');
  assert.deepEqual(st.pendingArchive, [{ sessionId: 's0' }]);
});

test('who 归一化（空白/推断）', () => {
  assert.equal(applyNewState({}, { who: ' 04 ', handoff: 'h', sessionId: 's' }).lastWho, '04');
  assert.equal(applyNewState({}, { who: '00（推断）', handoff: 'h', sessionId: 's' }).lastWho, '00（推断）');
});
