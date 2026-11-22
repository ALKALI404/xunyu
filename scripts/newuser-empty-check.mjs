// tmp\newuser-empty-check.mjs —— 新账号逐接口扫：任何"别人的痕迹"都报红
const BASE = 'http://127.1.1.3:9350';
const USER = { name: 'probe2', pass: 'probe2pass' };

const login = async () => {
  const r = await fetch(BASE + '/login', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(USER), redirect: 'manual',
  });
  return (r.headers.get('set-cookie') || '').split(';')[0];
};

const get = async (c, p) => {
  const r = await fetch(BASE + p, { headers: { cookie: c } });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch { /* html */ }
  return { s: r.status, j, t };
};

const c = await login();
if (!c) { console.error('登录失败'); process.exit(2); }

const checks = [
  ['书架', '/shelf', (j) => (j?.subjects || []).length],
  ['学习地图', '/analysis/home', (j) => (j?.subjects || []).length],
  ['概览', '/analysis/overview', (j) => (j?.subjects || []).length],
  ['学科树', '/api/index/tree', (j) => (j?.subjects || []).length],
  ['科目条', '/api/index/subjects', (j) => (j?.subjects || []).length],
  ['答题大纲', '/quiz/outline?bookId=logic-intro', (j) => (j?.ok === false ? 0 : (j?.chapters ? 1 : 0))],
  ['错题', '/quiz/wrong?bookId=logic-intro&due=0', (j) => j?.count ?? 0],
  ['复习队列', '/review/due?limit=20', (j) => j?.count ?? 0],
  ['复习统计', '/api/review/stats', (j) => j?.total ?? 0],
  ['闪卡列表', '/cards/list?bookId=logic-intro&limit=20', (j) => j?.count ?? 0],
  ['闪卡抽取', '/analysis/flashcard?due=0', (j) => (j?.card ? 1 : 0)],
  ['笔记判定', '/note/status?bookId=logic-intro&chapter=1', (j) => j?.excerpts?.have ?? 0],
  ['阅读进度', '/reading/progress?bookId=logic-intro', (j) => (j?.has ? 1 : 0)],
];

let bad = 0;
for (const [name, path, countOf] of checks) {
  const r = await get(c, path);
  let n;
  try { n = countOf(r.j); } catch { n = 'N/A'; }
  const ok = n === 0 || n === 'N/A';
  if (!ok) bad++;
  console.log(`  ${ok ? '✅' : '❌'} ${name} → ${r.s} 计数=${n}`);
}
console.log(`\n  ${bad ? '❌ 有 ' + bad + ' 项不是空的' : '✅ 新账号全空'}`);
process.exit(bad ? 1 : 0);
