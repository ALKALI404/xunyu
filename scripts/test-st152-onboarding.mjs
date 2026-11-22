// scripts/test-st152-onboarding.mjs —— ST-152 P1 单测（引导状态机 / 摸底入口判定）
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const O = require('E:\\DeepFish\\study\\web\\onboarding.js')

test('三步：学科 / 水平 / 计划，一次只问一个', () => {
  assert.equal(O.STEPS.length, 3)
  assert.equal(O.stepAt(0).key, 'subjects')
  assert.equal(O.stepAt(1).key, 'level')
  assert.equal(O.stepAt(2).key, 'plan')
  assert.equal(O.progressText(0), '第 1/3 步')
  assert.equal(O.progressText(2), '第 3/3 步')
})

test('progressText 反例：越界也落在 1..3', () => {
  assert.equal(O.progressText(-5), '第 1/3 步')
  assert.equal(O.progressText(99), '第 3/3 步')
})

test('第 1 步校验：至少选一个学科', () => {
  assert.equal(O.validate(0, { subjects: ['logic'] }).ok, true)
  const bad = O.validate(0, { subjects: [] })
  assert.equal(bad.ok, false)
  assert.match(bad.message, /学科/)
  assert.equal(O.validate(0, {}).ok, false)
})

test('第 2 步校验：水平必须在一档里', () => {
  assert.equal(O.validate(1, { level: '入门' }).ok, true)
  assert.equal(O.validate(1, { level: '神仙' }).ok, false)
  assert.equal(O.validate(1, {}).ok, false)
})

test('第 3 步校验：时长要选，目标可空', () => {
  assert.equal(O.validate(2, { time: '1 小时' }).ok, true)
  assert.equal(O.validate(2, { time: '1 小时', goal: '看懂新闻里的论证' }).ok, true)
  assert.equal(O.validate(2, { time: '一整天' }).ok, false)
})

test('确认那句话：「建好了：数学、逻辑学」', () => {
  assert.equal(O.confirmText(['数学', '逻辑学']), '建好了：数学、逻辑学')
  assert.equal(O.confirmText([]), '建好了')
  assert.equal(O.confirmText(null), '建好了')
})

test('弹不弹：后端 completed=true → 不弹', () => {
  assert.equal(O.shouldShow({ completed: true }, null, null), false)
})

test('弹不弹：completed=false → 弹；接口没就绪（null）→ 也弹', () => {
  assert.equal(O.shouldShow({ completed: false }, null, null), true)
  assert.equal(O.shouldShow(null, null, null), true)
})

test('弹不弹反例：本地点过"先随便看看"或答过 → 不再弹', () => {
  assert.equal(O.shouldShow({ completed: false }, '1', null), false)
  assert.equal(O.shouldShow({ completed: false }, null, '1'), false)
})

test('摸底状态：未摸底 → 「开始摸底测试」', () => {
  const c = O.assessmentCell({ assessed: false })
  assert.equal(c.assessed, false)
  assert.equal(c.text, '开始摸底测试')
})

test('摸底状态：已摸底 → 「已摸底 · 72 分」', () => {
  const c = O.assessmentCell({ assessed: true, score: 72 })
  assert.equal(c.assessed, true)
  assert.equal(c.text, '已摸底 · 72 分')
})

test('摸底状态反例：没分数就说"已摸底"，不许编 0 分', () => {
  const c = O.assessmentCell({ assessed: true })
  assert.equal(c.text, '已摸底')
  assert.ok(!/0 分/.test(c.text))
})

test('接口未就绪的提示必须写明是哪条接口', () => {
  assert.match(O.pendingNote('/onboarding/state'), /ST-151/)
  assert.match(O.pendingNote('/onboarding/state'), /\/onboarding\/state/)
})

test('卡片：只有一个问题 + 有跳过按钮 + 有进度', () => {
  const html = O.cardHtml(0, { subjects: [{ id: 'logic', name: '逻辑学' }, { id: 'insurance', name: '保险实务', type: 'skill' }], picked: ['logic'] })
  assert.match(html, /想学点什么/)
  assert.match(html, /先随便看看/)
  assert.match(html, /第 1\/3 步/)
  assert.match(html, /data-sub="logic"/)
  assert.match(html, /技能/)
  assert.equal((html.match(/class="onbbubble"/g) || []).length, 1, '一次只能有一个问题气泡')
})

test('卡片反例：pending 时顶上要写明接口未就绪', () => {
  const html = O.cardHtml(0, { subjects: [], pending: '/onboarding/state' })
  assert.match(html, /接口未就绪/)
})
