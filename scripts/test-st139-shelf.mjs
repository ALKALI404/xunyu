// scripts/test-st139-shelf.mjs —— ST-139 P1 单测：直接 import web\shelf.js（一份源码）
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const S = require('E:\\DeepFish\\study\\web\\shelf.js')

test('levelOf：后端给 level 也认（difficulty 优先）', () => {
  assert.equal(S.levelOf({ level: '进阶' }), '进阶')
  assert.equal(S.levelOf({ difficulty: '硬', level: '进阶' }), '硬')
  assert.equal(S.levelOf({}), '')
  assert.equal(S.levelOf(null), '')
})

test('难度排序：入门 → 进阶 → 硬', () => {
  const r = S.sortByDifficulty([{ title: 'c', level: '硬' }, { title: 'a', level: '入门' }, { title: 'b', difficulty: '进阶' }])
  assert.deepEqual(r.map((x) => x.title), ['a', 'b', 'c'])
})

test('难度排序反例：没标的排最后，不瞎猜', () => {
  const r = S.sortByDifficulty([{ title: 'x' }, { title: 'y', difficulty: '硬' }])
  assert.deepEqual(r.map((x) => x.title), ['y', 'x'])
  assert.equal(S.difficultyRank('随便'), 9)
  assert.equal(S.difficultyRank(null), 9)
})

test('难度标签：带字，不靠颜色；未知写「未标」', () => {
  assert.deepEqual(S.difficultyChip('入门'), { text: '入门', cls: 'diff diff-easy' })
  assert.deepEqual(S.difficultyChip('硬'), { text: '硬', cls: 'diff diff-hard' })
  assert.equal(S.difficultyChip('').text, '未标')
})

test('分区：每区先书后课，各自简→难', () => {
  const g = S.groupShelf([{ name: '逻辑学', books: [{ title: 'B', difficulty: '硬' }, { title: 'A', difficulty: '入门' }], courses: [{ title: '课2', difficulty: '硬' }, { title: '课1', difficulty: '入门' }] }])
  assert.equal(g.length, 1)
  assert.deepEqual(g[0].books.map((x) => x.title), ['A', 'B'])
  assert.deepEqual(g[0].courses.map((x) => x.title), ['课1', '课2'])
  assert.equal(g[0].bookN, 2)
  assert.equal(g[0].courseN, 2)
})

test('分区反例：空学科也留着（要显示空态）', () => {
  const g = S.groupShelf([{ name: '物理学', books: [], courses: [] }])
  assert.equal(g.length, 1)
  assert.equal(g[0].bookN + g[0].courseN, 0)
  assert.deepEqual(S.groupShelf(null), [])
})

test('上传校验：PDF 放行', () => {
  assert.equal(S.validateUpload({ name: '书.pdf', type: 'application/pdf', size: 1024 }).ok, true)
  assert.equal(S.validateUpload({ name: '书.PDF', type: '', size: 1024 }).ok, true)
})

test('上传校验反例：.txt 必须拦，并说清楚是"不是 PDF"', () => {
  const r = S.validateUpload({ name: '笔记.txt', type: 'text/plain', size: 10 })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'not-pdf')
  assert.match(r.message, /PDF/)
})

test('上传校验反例：太大 / 没文件 / 没名字', () => {
  assert.equal(S.validateUpload({ name: 'a.pdf', type: 'application/pdf', size: 999 * 1024 * 1024 }).code, 'too-big')
  assert.equal(S.validateUpload(null).code, 'no-file')
  assert.equal(S.validateUpload({ name: '', type: 'application/pdf' }).code, 'no-name')
})

test('上传错误翻人话：重名要说"自动改名"', () => {
  assert.match(S.uploadErrorMessage({ code: 'dup', renamed: '书-2.pdf' }), /自动改名/)
  assert.match(S.uploadErrorMessage({ status: 500 }), /HTTP 500/)
  assert.match(S.uploadErrorMessage({ error: '磁盘满了' }), /磁盘满了/)
})

test('书链接：id 必须 encode；有页码才拼 #page', () => {
  assert.equal(S.bookHref({ id: 'logic-intro' }), '/book/file?id=logic-intro')
  assert.equal(S.bookHref({ id: 'a b', page: 61 }), '/book/file?id=a%20b#page=61')
  assert.equal(S.bookHref({ id: 'x', page: 0 }), '/book/file?id=x')
})

test('书链接反例：没 id 返回空串（不出 400 的链接）', () => {
  assert.equal(S.bookHref({ title: '只有书名' }), '')
  assert.equal(S.bookHref(null), '')
})

// —— ST-160 书架改版：一科一块（封面横排 / 课程 / 分析 / 导图）——
test('ST-160 封面地址：带 bookId 与 w=240，且编码', () => {
  assert.equal(S.coverSrc('logic-intro'), '/book/cover?bookId=logic-intro&w=240')
  assert.equal(S.coverSrc('a b'), '/book/cover?bookId=a%20b&w=240')
  assert.equal(S.coverSrc(''), '')
})

test('ST-160 灰占位首字：书名首字，去掉书名号', () => {
  assert.equal(S.coverInitial('《逻辑学导论（第15版）》'), '逻')
  assert.equal(S.coverInitial('forall x: Calgary'), 'F')
  assert.equal(S.coverInitial(''), '书')
})

test('ST-160 封面一格：有 PDF 才请求图；没下载/wanted-* 直接灰块', () => {
  assert.equal(S.hasRealPdf({ id: 'logic-intro', has: true }), true)
  assert.equal(S.hasRealPdf({ id: 'wanted-5pWw', has: false }), false)
  assert.equal(S.hasRealPdf({ id: 'logic-intro', has: false }), false)
  assert.match(S.coverHtml({ id: 'logic-intro', has: true, title: '逻辑学导论' }), /<img[^>]+src="\/book\/cover\?bookId=logic-intro&w=240"/)
  const gray = S.coverHtml({ id: 'wanted-x', has: false, title: 'forall x: Calgary' })
  assert.ok(!/<img/.test(gray), '没下载不该出现 img（避免裂图）')
  assert.match(gray, /class="cover empty"/)
})

// —— ST-162 第二轮：封面可点开书 / 全书名 / 导入位 ——
test('ST-162①：有 PDF 的封面整块是链接，指向 /book/file?id=', () => {
  const html = S.coverHtml({ id: 'logic-intro', has: true, title: '逻辑学导论（第15版）' })
  assert.match(html, /^<a class="cover" href="\/book\/file\?id=logic-intro" target="_blank" rel="noopener"/)
  assert.match(html, /<\/a>$/)
})

test('ST-162①反例：没 PDF 的书不是链接（点不开就别做成链接）', () => {
  const html = S.coverHtml({ id: 'wanted-x', has: false, title: 'forall x' })
  assert.ok(!/<a /.test(html))
})

test('ST-162④/ST-165：没封面的格子 = 首字水印 + 下方 figcaption 全书名（书名不进格子中间）', () => {
  const title = '普林斯顿微积分读本（修订版）'
  const html = S.coverHtml({ id: 'wanted-y', has: false, title })
  assert.match(html, /<span class="covf">普<\/span>/)
  assert.match(html, /<figcaption title="普林斯顿微积分读本（修订版）">普林斯顿微积分读本（修订版）<\/figcaption>/)
  assert.ok(!/covt/.test(html), '不再把整书名塞进格子（ST-165 修的就是这个）')
  assert.ok(html.indexOf('covf') < html.indexOf('figcaption'), '水印在格子内、书名在下方')
})

test('ST-165：有真封面时 img 在、水印也在（只在图挂了才显示）', () => {
  const html = S.coverHtml({ id: 'logic-intro', has: true, title: '逻辑学导论（第15版）' })
  assert.match(html, /<img /)
  assert.match(html, /<span class="covf">逻<\/span>/)
  assert.match(html, /<figcaption[^>]*>逻辑学导论（第15版）<\/figcaption>/)
})

test('ST-162③：最后一格是「＋ 导入」，带 data-import（学科名）', () => {
  const tile = S.importTile('逻辑学')
  assert.match(tile, /data-import="逻辑学"/)
  assert.match(tile, /导入/)
})

test('ST-162：一行 = 所有书 + 一个导入位（不切 4 格）', () => {
  const books = [1, 2, 3, 4, 5].map((i) => ({ id: 'b' + i, has: true, title: '书' + i }))
  const html = S.coverRowHtml(books, '逻辑学')
  assert.equal((html.match(/<a class="cover"/g) || []).length, 5, '5 本书 5 个链接')
  assert.equal((html.match(/data-import=/g) || []).length, 1, '只有一个导入位')
  assert.equal((html.match(/<button class="cover slot"/g) || []).length, 1, '导入位是按钮')
})

test('ST-162 反例：没书的学科也只有导入位（不再摆空位灰块）', () => {
  const html = S.coverRowHtml([], '化学')
  assert.equal((html.match(/data-import=/g) || []).length, 1)
  assert.ok(!/空位/.test(html))
})

test('ST-160 一行封面补到 4 格；没书就是 0 格', () => {
  assert.equal(S.coverSlots([{ id: 'a' }, { id: 'b' }], 4).length, 4)
  const slots = S.coverSlots([{ id: 'a' }], 4)
  assert.equal(slots.filter((x) => x.empty).length, 3)
  assert.deepEqual(S.coverSlots([], 4), [])
})

test('ST-160 课程链接：新窗 + 小图标 + B 站识别', () => {
  assert.equal(S.courseKeys({ source: 'bilibili' }).icon, '▶')
  assert.equal(S.courseKeys({ source: '其它' }).icon, '↗')
  const html = S.courseLineHtml({ title: '陈晓平 逻辑学', url: 'https://www.bilibili.com/video/BV1Gs', source: 'bilibili', by: '江年左华', hours: 12.7 })
  assert.match(html, /target="_blank"/)
  assert.match(html, /rel="noopener"/)
  assert.match(html, /B站/)
  assert.match(html, /12\.7h/)
})

test('ST-160 课程链接反例：没 url 不给可点链接（也不裂）', () => {
  const html = S.courseLineHtml({ title: '没链接的课' })
  assert.ok(!/<a /.test(html))
  assert.match(html, /暂无链接/)
})

test('ST-160/163 掌握分析：有数说数，没数「暂无数据」，绝不 0%', () => {
  const withBook = S.analysisLine({ mastery: 57, understanding: { level: 3, scale: 5 }, learned: 1, total: 14 }, { book: { title: '逻辑学导论（第15版）' }, progress: { chapter: 1 }, total: 14 })
  assert.equal(withBook.text, '《逻辑学导论（第15版）》 第 1/14 章 · 掌握 7% · 理解 60%')
  const empty = S.analysisLine(null, {})
  assert.equal(empty.text, '还没开读 · 掌握 暂无')
  assert.equal(empty.empty, true)
  assert.ok(!/0%/.test(empty.text))
})

test('ST-160 思维导图：只给入口，明说还没做', () => {
  const e = S.mapEntry()
  assert.match(e.text, /还没做/)
  assert.equal(e.disabled, true)
})

test('ST-163：挑"现在读到哪本"——只在有 PDF 的书里挑 savedAt 最新的', () => {
  const books = [{ id: 'a', has: true, title: 'A' }, { id: 'b', has: true, title: 'B' }, { id: 'wanted-c', has: false, title: 'C' }]
  const prog = {
    a: { has: true, chapter: 2, savedAt: '2026-11-12T08:00:00Z' },
    b: { has: true, chapter: 5, savedAt: '2026-11-12T10:00:00Z' },
    'wanted-c': { has: true, chapter: 9, savedAt: '2026-11-12T11:00:00Z' },
  }
  const cur = S.pickCurrentBook(books, prog)
  assert.equal(cur.book.id, 'b', 'wanted-* 不算')
})

test('ST-163 反例：没读过 / 进度里 has:false → 返回 null（不能瞎挑）', () => {
  assert.equal(S.pickCurrentBook([{ id: 'a', has: true }], {}), null)
  assert.equal(S.pickCurrentBook([{ id: 'a', has: true }], { a: { has: false } }), null)
  assert.equal(S.pickCurrentBook([], {}), null)
})

test('ST-163：那一行 = 《书名》第 X/Y 章 · 掌握 · 理解', () => {
  const line = S.analysisLine(
    { mastery: 57, understanding: { level: 3, scale: 5 }, total: 14 },
    { book: { title: '逻辑学导论（第15版）' }, progress: { chapter: 1 }, total: 14 }
  )
  assert.equal(line.text, '《逻辑学导论（第15版）》 第 1/14 章 · 掌握 7% · 理解 60%')
})

test('ST-163：没读过 → 「还没开读 · 掌握 暂无」，不许 0%', () => {
  const line = S.analysisLine({ mastery: null, understanding: null }, {})
  assert.equal(line.text, '还没开读 · 掌握 暂无')
  assert.ok(!/0%/.test(line.text))
})

test('ST-163：chapter 读不到当 1；Y 缺了就只写「第 N 章」', () => {
  const l1 = S.analysisLine({ mastery: 50 }, { book: { title: 'X' }, progress: {}, total: 10 })
  assert.match(l1.text, /第 1\/10 章/)
  const l2 = S.analysisLine({ mastery: 50 }, { book: { title: 'X' }, progress: { chapter: 3 }, total: 0 })
  assert.match(l2.text, /第 3 章/)
})

test('ST-160/163/167：一科一块里那行带书名与整数百分比（端到端串起来）', () => {
  const html = S.subjectBlockHtml(
    { name: '逻辑学', id: 'logic', books: [{ id: 'logic-intro', has: true, title: '逻辑学导论（第15版）' }], courses: [], bookN: 1, courseN: 0 },
    { analysis: { 逻辑学: { learned: 1, mastery: 57, understanding: { level: 3, scale: 5 }, total: 14 } }, progress: { 逻辑学: { 'logic-intro': { has: true, chapter: 1, savedAt: '2026-11-12T10:43:32Z' } } } }
  )
  assert.match(html, /《逻辑学导论（第15版）》 第 1\/14 章 · 掌握 7% · 理解 60%/)
})

test('ST-166：书名规范化（书名号/全半角括号/空白都不算差异）', () => {
  assert.equal(S.normTitle('《简明逻辑学》'), '简明逻辑学')
  assert.equal(S.normTitle('简明逻辑学（修订版）'), S.normTitle('简明逻辑学(修订版)'))
  assert.equal(S.normTitle('简明逻辑学 (修订版)'), S.normTitle('简明逻辑学（修订版）'))
  assert.equal(S.normTitle('  简明   逻辑学 '), '简明 逻辑学')
})

test('ST-166：同名书合并成一格——has:true 优先，标「同名 N 本」', () => {
  const merged = S.mergeSameTitle([
    { id: 'a', title: '《简明逻辑学》', has: false },
    { id: 'b', title: '简明逻辑学', has: true, chapters: 10 },
    { id: 'c', title: '别的书', has: false },
  ])
  assert.equal(merged.length, 2, '两本同名合成一格')
  assert.equal(merged[0].book.id, 'b', '代表取 has:true 那本')
  assert.equal(merged[0].count, 2)
  assert.equal(merged[1].count, 1)
})

test('ST-166 反例：不同书名的书不许被合并', () => {
  const merged = S.mergeSameTitle([{ id: 'a', title: '书甲' }, { id: 'b', title: '书乙' }])
  assert.equal(merged.length, 2)
  assert.equal(merged[0].count, 1)
})

test('ST-166：同名但都没 PDF 时取 chapters 大的那本当代表', () => {
  const merged = S.mergeSameTitle([
    { id: 'a', title: '同名', has: false, chapters: 5 },
    { id: 'b', title: '同名', has: false, chapters: 12 },
  ])
  assert.equal(merged[0].book.id, 'b')
  assert.equal(merged[0].count, 2)
})

test('ST-166：格子上的「同名 N 本」只在该科出现多本时给', () => {
  const one = S.coverRowHtml([{ id: 'a', title: '书甲', has: false }], '逻辑学')
  assert.ok(!/同名/.test(one))
  const two = S.coverRowHtml([{ id: 'a', title: '书甲', has: false }, { id: 'b', title: '《书甲》', has: false }], '逻辑学')
  assert.match(two, /同名 2 本/)
  assert.equal((two.match(/<figure class="cover|<a class="cover/g) || []).length, 1, '两本同名只剩一格')
  assert.equal((two.match(/data-import=/g) || []).length, 1, '导入位还在')
})

test('ST-167：掌握=已学/全书 取整；理解=档位/档位总数 取整', () => {
  const line = S.analysisLine(
    { learned: 1, total: 14, understanding: { level: 3, scale: 5, basis: '讨论 1 章 / 均分 0.3' } },
    { book: { title: '逻辑学导论（第15版）' }, progress: { chapter: 1 }, total: 14 }
  )
  assert.equal(line.text, '《逻辑学导论（第15版）》 第 1/14 章 · 掌握 7% · 理解 60%')
  assert.equal(line.basis, '讨论 1 章 / 均分 0.3')
})

test('ST-167：7/14 → 50%；不许出现小数', () => {
  const line = S.analysisLine({ learned: 7, total: 14 }, { book: { title: 'X' }, progress: { chapter: 7 }, total: 14 })
  assert.match(line.text, /掌握 50%/)
  assert.ok(!/\.\d/.test(line.text), '不许有小数')
})

test('ST-167 反例：分母为 0 / 缺数据 → 「掌握 暂无」，不是 0% 也不是 NaN', () => {
  const zero = S.analysisLine({ learned: 3, total: 0 }, { book: { title: 'Y' }, progress: {}, total: 0 })
  assert.match(zero.text, /掌握 暂无/)
  assert.ok(!/NaN|0%/.test(zero.text))
  const nodata = S.analysisLine({ learned: null, total: null, understanding: null }, {})
  assert.equal(nodata.text, '还没开读 · 掌握 暂无')
})

test('ST-167：理解 scale 是 "3/5" 这种串也要解析；解析不出 → 「理解 暂无」', () => {
  const s = S.analysisLine({ learned: 2, total: 10, understanding: { scale: '4/8' } }, { book: { title: 'Z' }, progress: {}, total: 10 })
  assert.match(s.text, /理解 50%/)
  const bad = S.analysisLine({ learned: 2, total: 10, understanding: { level: 'x', scale: 'y' } }, { book: { title: 'Z' }, progress: {}, total: 10 })
  assert.match(bad.text, /理解 暂无/)
})

test('ST-167：learned 缺失时退到"读到第几章"算掌握', () => {
  const line = S.analysisLine({ understanding: null }, { book: { title: 'W' }, progress: { chapter: 3 }, total: 12 })
  assert.match(line.text, /掌握 25%/, '3/12 = 25%')
})

test('ST-160 一科一块：四段都在（封面行/课程/分析/导图）', () => {
  const html = S.subjectBlockHtml({ name: '逻辑学', id: 'logic', books: [{ id: 'wanted-a', has: false, title: 'forall x' }, { id: 'logic-intro', has: true, title: '逻辑学导论' }], courses: [{ title: '课', url: 'https://x', source: 'bilibili' }], bookN: 2, courseN: 1 }, { analysis: { 逻辑学: { mastery: 57 } } })
  assert.match(html, /class="coverrow"/)
  assert.match(html, /class="clink"/)
  assert.match(html, /看分析/)
  assert.match(html, /思维导图/)
})
