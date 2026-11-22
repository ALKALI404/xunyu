// scripts/test-st149-home.mjs —— ST-149 P1 单测（新口径：两个数 / 5 档 / 复习占位）
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const H = require('E:\\DeepFish\\study\\web\\home-analysis.js')

test('fmtPct：87.5 → 87.5%，真实 0 允许 0%', () => {
  assert.equal(H.fmtPct(87.5), '87.5%')
  assert.equal(H.fmtPct(100), '100%')
  assert.equal(H.fmtPct(0), '0%')
})

test('fmtPct 反例：null/undefined/空串/非数 → 「暂无数据」', () => {
  for (const v of [null, undefined, '', 'abc', NaN]) assert.equal(H.fmtPct(v), '暂无数据')
})

test('新口径①：学科掌握同时给"学了多少"和"掌握多少"，不合成一个', () => {
  const r = H.masteryRow({ name: '逻辑学', learned: 7, total: 8, mastery: { pct: 87.5, basis: '7/8 章 done' } })
  assert.equal(r.learned, '学了 7/8 章')
  assert.equal(r.mastery, '掌握 87.5%')
  assert.notEqual(r.learned, r.mastery)
})

test('新口径①反例：章数没数时不许写 0/0', () => {
  assert.equal(H.learnedText({}), '学了 暂无数据')
  assert.equal(H.learnedText({ learned: null, total: 8 }), '学了 暂无数据')
  assert.ok(!H.learnedText({}).includes('0/0'))
})

test('新口径②：理解程度是 5 档，不是百分比', () => {
  assert.equal(H.levelOfPct(100), 5)
  assert.equal(H.levelOfPct(62.5), 3)
  assert.equal(H.levelOfPct(1), 1)
  const r = H.understandingRow({ understanding: { pct: 62.5, basis: '5/8 章有讨论' } })
  assert.equal(r.text, '3/5')
  assert.equal(r.empty, false)
  assert.match(r.dots, /class="on"/)
})

test('新口径②反例：understanding 为 null → 暂无数据，且不出现 0%', () => {
  const r = H.understandingRow({ understanding: null })
  assert.equal(r.text, '暂无数据')
  assert.equal(r.empty, true)
  const html = H.blockHtml([{ name: '化学', understanding: null }], 'understanding', '理解度')
  assert.match(html, /暂无数据/)
  assert.ok(!/0%/.test(html))
})

test('levelOfPct 反例：null/非法 → null（不上档）', () => {
  assert.equal(H.levelOfPct(null), null)
  assert.equal(H.levelOfPct('x'), null)
})

test('blockHtml（掌握）：一行里两个数都在，且没有 0%', () => {
  const html = H.blockHtml([
    { name: '逻辑学', learned: 7, total: 8, mastery: { pct: 87.5, basis: '7/8 章 done' } },
    { name: '化学', mastery: null },
  ], 'mastery', '学科掌握')
  assert.match(html, /学了 7\/8 章/)
  assert.match(html, /掌握 87\.5%/)
  assert.match(html, /学了 暂无数据/)
  assert.ok(!/0%/.test(html))
})

test('blockHtml（理解度）：有档位点阵 + x/5', () => {
  const html = H.blockHtml([{ name: '逻辑学', understanding: { pct: 62.5 } }], 'understanding', '理解度')
  assert.match(html, /u5 halevel/)
  assert.match(html, /3\/5/)
  assert.ok(!/62\.5%/.test(html), '理解度不该再露百分比')
})

test('blockHtml 反例：空学科列表给「暂无数据（还没有学科）」', () => {
  assert.match(H.blockHtml([], 'mastery', '学科掌握'), /暂无数据（还没有学科）/)
})

test('errorHtml：显式失败 + 重试，且不含 0%', () => {
  const html = H.errorHtml('HTTP 500')
  assert.match(html, /读取失败/)
  assert.match(html, /HTTP 500/)
  assert.match(html, /重试/)
  assert.ok(!/0%/.test(html))
  assert.match(H.errorHtml(''), /未知原因/)
})

test('新口径③：/review/due 没就绪 → 占位并写明', () => {
  const r = H.reviewModel(null)
  assert.equal(r.state, 'placeholder')
  assert.match(r.text, /ST-147/)
  assert.equal(r.items.length, 0)
})

test('新口径③：到期清单 → 条数 + 明细；0 条说人话不是 0', () => {
  const ok = H.reviewModel({ items: [{ kind: 'wrong', question: '甲说…', chapter: 1 }, { kind: 'section', title: '1.2 命题与论证', chapter: 1 }] })
  assert.equal(ok.state, 'ok')
  assert.match(ok.text, /今天该复习 2 条/)
  assert.match(ok.text, /错题 1/)
  assert.equal(ok.items.length, 2)
  const empty = H.reviewModel({ items: [] })
  assert.equal(empty.state, 'empty')
  assert.equal(empty.text, '今天没有要复习的')
})

test('reviewModel 反例：形状不对按占位处理，不许瞎报 0 条', () => {
  assert.equal(H.reviewModel({ items: 'x' }).state, 'placeholder')
  assert.equal(H.reviewModel({ ok: false }).state, 'placeholder')
})

test('parsePayload：形状不对返回 null；null 不被补成 0', () => {
  assert.equal(H.parsePayload(null), null)
  assert.equal(H.parsePayload({ ok: true }), null)
  const p = H.parsePayload({ subjects: [{ id: 'a', name: '化学', mastery: null, understanding: null }] })
  assert.equal(p.subjects[0].mastery, null)
  assert.equal(H.masteryRow(p.subjects[0]).mastery, '掌握 暂无数据')
})

test('allEmpty：全没数才算空；有一个有数就不算', () => {
  assert.equal(H.allEmpty([{ mastery: null }, { mastery: null }], 'mastery'), true)
  assert.equal(H.allEmpty([{ mastery: null }, { mastery: { pct: 0 } }], 'mastery'), false)
  assert.equal(H.allEmpty([], 'mastery'), false)
})
