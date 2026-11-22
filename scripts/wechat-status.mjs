#!/usr/bin/env node
// scripts/wechat-status.mjs —— 一眼看微信链路三件事：桥、shim、账号
const probe = async (url) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const t = await r.text();
    let j = null; try { j = JSON.parse(t); } catch { /* */ }
    return { status: r.status, json: j, head: t.slice(0, 120) };
  } catch (e) { return { status: 0, error: String(e.message).slice(0, 60) }; }
};

const bridge = await probe('http://127.0.0.1:8790/health');
const shim = await probe('http://127.1.1.6:9353/health');
const kernel = await probe('http://127.0.0.1:8787/healthz');

const line = (name, r, extra = '') => {
  const ok = r.status === 200;
  console.log(`  ${ok ? '✅' : '❌'} ${name.padEnd(12)} ${ok ? '200' : (r.status || r.error)} ${extra}`);
};

line('桥 8790', bridge, bridge.json ? `账号=${bridge.json.account?.name || bridge.json.account || '?'} 在线=${bridge.json.online ?? '?'}` : bridge.head);
line('shim 9353', shim, shim.json?.session ? `会话=${shim.json.session.title} found=${shim.json.session.found}` : '');
line('内核 8787', kernel);
