// scripts/test-st169-quizgen.mjs —— ST-169 P1 单测（生成练习卡）
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const G = require('E:\\DeepFish\\study\\web\\quiz-gen.js')

test('书下拉：未下载的禁用并标「未下载」', () => {
  const opts = G.bookOptions([{ id: 'logic-intro', title: '逻辑学导论', has: true }, { id: 'wanted-x', title: 'forall x', has: false }], 'logic-intro')
  assert.equal(opts[0].enabled, true)
  assert.equal(opts[1].enabled, false)
  assert.equal(opts[1].note, '未下载')
  assert.equal(opts[0].selected, true)
})

test('书下拉反例：wanted-* 即使 has 没写也当未下载', () => {
  assert.equal(G.bookOptions([{ id: 'wanted-abc', title: 'x' }])[0].enabled, false)
})

test('章节下拉：整本在最前，后面是第 1..N 章', () => {
  const c = G.chapterOptions(3)
  assert.equal(c[0].value, 0)
  assert.equal(c[0].label, '整本')
  assert.equal(c.length, 4)
  assert.equal(c[3].label, '第 3 章')
})

test('章节下拉反例：章数未知时只有「整本」，不瞎造', () => {
  assert.deepEqual(G.chapterOptions(null), [{ value: 0, label: '整本' }])
  assert.deepEqual(G.chapterOptions(0), [{ value: 0, label: '整本' }])
})

test('能不能生成：没选书 → 不放行并说人话', () => {
  const r = G.canGenerate({})
  assert.equal(r.ok, false)
  assert.match(r.reason, /选一本书/)
})

test('能不能生成反例：书没下载 → 拦住', () => {
  const r = G.canGenerate({ bookId: 'wanted-x', bookEnabled: false })
  assert.equal(r.ok, false)
  assert.match(r.reason, /还没下载/)
})

test('能不能生成反例：来源选练习册但还没传 → 拦住', () => {
  const r = G.canGenerate({ bookId: 'b', bookEnabled: true, source: 'workbook', hasWorkbook: false })
  assert.equal(r.ok, false)
  assert.match(r.reason, /练习册/)
  assert.equal(G.canGenerate({ bookId: 'b', bookEnabled: true, source: 'workbook', hasWorkbook: true }).ok, true)
})

test('生成结果人话：成功给条数 + 费曼卡数', () => {
  assert.equal(G.genMessage(200, { ok: true, count: 8 }).text, '出了 8 道')
  const withF = G.genMessage(200, { ok: true, count: 10, feynmanCount: 3 })
  assert.equal(withF.text, '出了 10 道 + 3 张费曼卡')
  assert.equal(withF.canGo, true)
})

test('生成结果反例：409 没材料 / 400 解析失败 / 404 未就绪 各有各的人话', () => {
  assert.match(G.genMessage(409, {}).text, /还没材料/)
  assert.match(G.genMessage(400, { error: 'parse-failed' }).text, /解析失败/)
  assert.match(G.genMessage(404, {}).text, /ST-168/)
  for (const s of [200, 409, 400, 404, 500]) {
    assert.ok(G.genMessage(s, {}).text.length > 4, '每种状态都要有话说')
  }
})

test('上传练习册人话：成功给「识别出 N 道」', () => {
  assert.equal(G.uploadMessage(200, { ok: true, count: 36 }).text, '识别出 36 道，已入库')
  assert.match(G.uploadMessage(404, {}).text, /ST-168/)
})

test('勾选状态：本地存取（接口没就绪时也不丢）', () => {
  const store = {}
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v) },
    removeItem: (k) => { delete store[k] },
  }
  G.savePrefs({ feynman: true, count: 20 })
  const p = G.loadPrefs()
  assert.equal(p.feynman, true)
  assert.equal(p.count, 20)
  G.savePrefs({ feynman: false, count: 5 })
  assert.equal(G.loadPrefs().feynman, false)
})

test('卡片：书/章/题数/来源/勾选/上传都在', () => {
  const html = G.cardHtml({ books: [{ id: 'b1', title: '书1', has: true }], total: 3, prefs: { feynman: true, count: 10 } })
  assert.match(html, /生成练习/)
  assert.match(html, /id="qgBook"/)
  assert.match(html, /id="qgChap"/)
  assert.match(html, /id="qgCount"/)
  assert.match(html, /id="qgSource"/)
  assert.match(html, /id="qgFeynman" checked/)
  assert.match(html, /id="qgFile"[^>]*accept="application\/pdf"/)
})

test('卡片反例：接口未就绪时顶上要写明', () => {
  const html = G.cardHtml({ books: [], total: 0, pending: '/prefs/quiz' })
  assert.match(html, /接口未就绪|qgnote/)
})
