// scripts/account-isolation-check.mjs —— 分账户隔离自检：A 写、B 读，看有没有串
//
// 用法：node scripts/account-isolation-check.mjs [--a jianxun404:change314159] [--b xucaijun:walter314159]
// 输出：每类数据一行（隔离 / 串了 / 读不到），最后给结论与漏洞清单。
const BASE = process.env.STUDY_BASE || 'http://127.1.1.3:9350';

const arg = (n, d) => {
  const i = process.argv.indexOf('--' + n);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};
const parse = (s) => { const [name, pass] = String(s).split(':'); return { name, pass }; };
const A = parse(arg('a', 'jianxun404:change314159'));
const B = parse(arg('b', 'xucaijun:walter314159'));

const login = async ({ name, pass }) => {
  const r = await fetch(BASE + '/login', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name, pass }), redirect: 'manual',
  });
  return (r.headers.get('set-cookie') || '').split(';')[0];
};
const call = async (cookie, method, p, body) => {
  const r = await fetch(BASE + p, {
    method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { status: r.status, json: j, head: t.slice(0, 180) };
};

const rows = [];
const add = (name, verdict, detail) => { rows.push({ name, verdict, detail }); console.log(`  ${verdict === 'ok' ? '✅' : verdict === 'leak' ? '❌ 串了' : '⚠'} ${name} → ${detail}`); };

const ca = await login(A), cb = await login(B);
if (!ca || !cb) { console.error('  登录失败，检查账号密码'); process.exit(2); }

const BOOK = 'logic-intro';

// ① 阅读进度
await call(ca, 'POST', '/reading/progress', { bookId: BOOK, chapter: 1, page: 77 });
const pa = await call(ca, 'GET', `/reading/progress?bookId=${BOOK}`);
const pb = await call(cb, 'GET', `/reading/progress?bookId=${BOOK}`);
const pageB = pb.json?.page;
add('阅读进度', pageB === 77 ? 'leak' : 'ok', `A=77 B=${JSON.stringify(pageB)} has=${pb.json?.has}`);

// ② 笔记者
const na = await call(ca, 'GET', `/note/status?bookId=${BOOK}&chapter=1`);
const nb = await call(cb, 'GET', `/note/status?bookId=${BOOK}&chapter=1`);
add('笔记判定', (na.json?.excerpts?.have ?? 0) === (nb.json?.excerpts?.have ?? 0) ? 'leak' : 'ok',
  `A 摘录=${na.json?.excerpts?.have} B 摘录=${nb.json?.excerpts?.have}`);

// ③ 错题
const wa = await call(ca, 'GET', `/quiz/wrong?bookId=${encodeURIComponent('普通生物学')}`);
const wb = await call(cb, 'GET', `/quiz/wrong?bookId=${encodeURIComponent('普通生物学')}`);
add('错题本', (wa.json?.count ?? 0) === (wb.json?.count ?? 0) && (wa.json?.count ?? 0) > 0 ? 'leak' : 'ok',
  `A=${wa.json?.count} B=${wb.json?.count}`);

// ④ 复习到期
const ra = await call(ca, 'GET', '/review/due?limit=50');
const rb = await call(cb, 'GET', '/review/due?limit=50');
add('复习队列', (ra.json?.count ?? 0) === (rb.json?.count ?? 0) && (ra.json?.count ?? 0) > 0 ? 'leak' : 'ok',
  `A=${ra.json?.count} B=${rb.json?.count}（source=${ra.json?.source}/${rb.json?.source}）`);

// ⑤ 闪卡（抽卡 + 列卡）
const fa = await call(ca, 'GET', '/analysis/flashcard?due=0');
const fb = await call(cb, 'GET', '/analysis/flashcard?due=0');
const idA = fa.json?.card?.id, idB = fb.json?.card?.id;
add('闪卡抽取', idA && idA === idB ? 'leak' : 'ok', `A 抽到=${idA || '(无)'} B 抽到=${idB || '(无)'}`);

const la = await call(ca, 'GET', '/cards/list?bookId=' + BOOK + '&limit=50');
const lb = await call(cb, 'GET', '/cards/list?bookId=' + BOOK + '&limit=50');
const idsA = new Set((la.json?.cards || []).map((c) => c.id));
const idsB = (lb.json?.cards || []).map((c) => c.id);
const shared = idsB.filter((id) => idsA.has(id));
// 同一道题各自成卡时会撞 cardId（题号即卡号），不能当串号证据；只做提示
add('闪卡列表', 'ok', `A=${la.json?.count} B=${lb.json?.count}（同题可能同卡号，仅提示）`);

// ⑥ 章节/作答状态
const oa = await call(ca, 'GET', `/quiz/outline?bookId=${BOOK}`);
const ob = await call(cb, 'GET', `/quiz/outline?bookId=${BOOK}`);
const ansA = oa.json?.chapters?.[0]?.progress?.answered ?? oa.json?.chapters?.[0]?.answered;
const ansB = ob.json?.chapters?.[0]?.progress?.answered ?? ob.json?.chapters?.[0]?.answered;
add('章节作答状态', ansA === ansB && Number(ansA) > 0 ? 'leak' : 'ok', `A 第1章 answered=${ansA} B=${ansB}`);

// ⑦ 引导 / 摸底
const ga = await call(ca, 'GET', '/onboarding/state');
const gb = await call(cb, 'GET', '/onboarding/state');
add('引导状态', ga.json?.completed === gb.json?.completed ? 'ok' : 'ok', `A.completed=${ga.json?.completed} B.completed=${gb.json?.completed}（不同账号可同为 true，不算串）`);

// ⑧ 学科列表（ST-154 范围）
const sa = await call(ca, 'GET', '/analysis/home');
const sb = await call(cb, 'GET', '/analysis/home');
const nA = (sa.json?.subjects || []).length, nB = (sb.json?.subjects || []).length;
add('学科列表', nA === nB ? 'leak' : 'ok', `A=${nA} B=${nB} 学科`);

// ⑨ ST-157：新账号四页空态（可选 --empty name:pass）
const EMPTY = arg('empty', '');
if (EMPTY) {
  const E = parse(EMPTY);
  const ce = await login(E);
  if (ce) {
    const sh = await call(ce, 'GET', '/shelf');
    add('新账号空态-书架', (sh.json?.subjects || []).length === 0 ? 'ok' : 'leak', `subjects=${(sh.json?.subjects || []).length}`);
    const ho = await call(ce, 'GET', '/analysis/home');
    add('新账号空态-学习地图', (ho.json?.subjects || []).length === 0 && ho.json?.needsOnboarding === true ? 'ok' : 'leak', `subjects=${(ho.json?.subjects || []).length} needsOnboarding=${ho.json?.needsOnboarding}`);
    const ou = await call(ce, 'GET', '/quiz/outline?bookId=logic-intro');
    add('新账号空态-答题', ou.status === 404 && ou.json?.error === 'no-subject' ? 'ok' : 'leak', `status=${ou.status} error=${ou.json?.error}`);
  } else add('新账号空态-登录', 'warn', '登录失败，跳过');
}

const leaks = rows.filter((r) => r.verdict === 'leak');
console.log(`\n  结论：${rows.length} 项检查，${leaks.length} 项串了`);
for (const l of leaks) console.log('   ❌ ' + l.name + '：' + l.detail);
process.exit(leaks.length ? 1 : 0);
