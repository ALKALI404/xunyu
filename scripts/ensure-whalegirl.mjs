// ensure-whalegirl.mjs —— 看门狗：内核(8787)或桥(8790)不通就拉起来
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const W = 'E:\\DeepFish\\WhaleGirl';
const LOG = 'E:\\DSH_workspace\\logs\\whalegirl-watchdog.log';

async function up(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch { return false; }
}

function log(s) {
  const line = `[${new Date().toISOString()}] ${s}`;
  try { fs.appendFileSync(LOG, line + '\n'); } catch { /* ignore */ }
}

const kernelOk = await up('http://127.0.0.1:8787/healthz');
if (!kernelOk) {
  log('内核没起，拉起');
  spawn('C:\\Program Files\\nodejs\\node.exe', ['server.js'], { cwd: W, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  await new Promise((r) => setTimeout(r, 15000));
}

const bridgeOk = await up('http://127.0.0.1:8790/health');
if (!bridgeOk) {
  log('桥没起，拉起');
  spawn(`${W}\\runtime\\python\\python.exe`, ['start_bridge.py'], { cwd: W, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  await new Promise((r) => setTimeout(r, 8000));
}

const after = { kernel: await up('http://127.0.0.1:8787/healthz'), bridge: await up('http://127.0.0.1:8790/health') };
log(`巡检结果 kernel=${after.kernel} bridge=${after.bridge}`);
