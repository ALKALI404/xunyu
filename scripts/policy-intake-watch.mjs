// scripts/policy-intake-watch.mjs —— 收件箱巡检：判断新文件是不是"保单/条款"，是就交给 P01 录入保单库
//
// 触发：计划任务每 2 分钟跑一次（XunyuPolicyIntake）
// 判据：
//   ① 文件名命中（保单/保险单/投保单/条款/批单/plan/policy）
//   ② PDF 前 8 页文字命中关键词 ≥3 个（保险公司/保单号/投保人/被保险人/受益人/保险责任/保险金额/犹豫期/缴费）
//   ③ 图片 → Windows OCR 前 2000 字做同样判断
// 命中后：向 P01（保单助理，session-2a2bc8b5…）投递一条录入任务，说明文件路径与判据
//
// 台账：收件箱\_intake.jsonl（已处理文件不重复投）
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const INBOX = 'E:\\DSH-WeChat\\PengYan_Assistant\\收件箱';
const LEDGER = path.join(INBOX, '_intake.jsonl');
const PY = 'C:\\Users\\Xuchi\\.dsh\\dsh-runtimes\\dsh-next-primary-runtime\\dependencies\\python\\python.exe'; // 这个才有 pdfplumber
const P01_SESSION = 'session-2a2bc8b5-a878-484c-8583-c40e45e89c04';   // 彭艳·保单助理

const POLICY_WORDS = ['保险公司', '保单号', '投保人', '被保险人', '受益人', '保险责任', '保险金额', '犹豫期', '缴费', '保险期间', '责任免除'];
const NAME_HINT = /(保单|保险单|投保单|条款|批单|plan|policy|endorsement)/i;
const NAME_NEG = /(不是保单|非保单|无关)/;

fs.mkdirSync(INBOX, { recursive: true });

const seen = new Set();
if (fs.existsSync(LEDGER)) {
  for (const line of fs.readFileSync(LEDGER, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { const j = JSON.parse(line); if (j.file) seen.add(j.file); } catch { /* ignore */ }
  }
}

const DRY = process.argv.includes('--dry');

const files = fs.readdirSync(INBOX, { withFileTypes: true })
  .filter((d) => d.isFile() && !d.name.startsWith('_') && !seen.has(d.name))
  .map((d) => d.name);

if (!files.length) { console.log('  收件箱没有新文件'); process.exit(0); }

function textOfPdf(p) {
  try {
    const out = execFileSync(PY, ['-c', `
import sys, pdfplumber
p = sys.argv[1]
t = []
try:
    with pdfplumber.open(p) as pdf:
        for pg in pdf.pages[:8]:
            t.append(pg.extract_text() or "")
except Exception as e:
    print("")
    sys.exit(0)
print("\\n".join(t)[:20000])
`, p], { encoding: 'utf8', timeout: 60000 });
    return String(out || '');
  } catch { return ''; }
}

function textOfImage(p) {
  try {
    const tmpTxt = path.join('E:\\DSH_workspace\\tmp', '_ocr_probe.txt');
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      'E:\\DSH_workspace\\tmp\\winocr.ps1', '-Image', p, '-Out', tmpTxt], { timeout: 60000 });
    return fs.existsSync(tmpTxt) ? fs.readFileSync(tmpTxt, 'utf8').slice(0, 20000) : '';
  } catch { return ''; }
}

function classify(name) {
  const p = path.join(INBOX, name);
  const ext = path.extname(name).toLowerCase();
  let text = '';
  if (ext === '.pdf') text = textOfPdf(p);
  else if (['.png', '.jpg', '.jpeg', '.bmp', '.webp'].includes(ext)) text = textOfImage(p);

  const hits = POLICY_WORDS.filter((w) => text.includes(w));
  const byName = NAME_HINT.test(name) && !NAME_NEG.test(name);
  const isPolicy = byName || hits.length >= 3;
  return { isPolicy, hits, byName, chars: text.length };
}

function submitToP01(name) {
  const code = `
import json, sys
sys.path.insert(0, r"E:/DSH_workspace/scripts")
import importlib.util, pathlib
spec = importlib.util.spec_from_file_location("dshbase", r"E:/DSH_workspace/scripts/dsh-base.mjs")
`;
  // 直接用 node 侧调用更稳（复用已装好的 dsh-client）
  const node = `
import { NodeApiClient, unwrap } from 'file:///E:/DeepFish/qq-bridge-0.2.1-r1/qq-bridge-0.2.1-r1/src/dsh-client.js';
import { resolveDshBase } from 'file:///E:/DSH_workspace/scripts/dsh-base.mjs';
const base = resolveDshBase();
const api = new NodeApiClient(base.url, undefined, { token: base.token || '', tokenExplicit: false, header: 'authorization', prefix: 'Bearer', allowRemote: false });
const text = ${JSON.stringify(`【微信来件】收件箱里有一份疑似保单文件：${name}
路径：${path.join(INBOX, name)}
请按 P01 的录入规则解析（抽投保人/被保险人/保单号/保额/保费/生效日/缴费期），写进保单库；拿不准的字段留 pending，不要猜。
处理完回一句：录了几张单、哪些字段待补。`)};
const r = await api.sessions.prompt({ sessionId: '${P01_SESSION}', mode: 'queue', content: [{ type: 'text', text }] });
console.log('  prompt → ' + JSON.stringify(r).slice(0, 80));
`;
  fs.writeFileSync('E:\\DSH_workspace\\tmp\\_intake_submit.mjs', node, 'utf8');
  return execFileSync(process.execPath, ['E:\\DSH_workspace\\tmp\\_intake_submit.mjs'], { encoding: 'utf8', timeout: 120000 });
}

let submitted = 0;
for (const name of files) {
  const c = classify(name);
  const rec = { at: new Date().toISOString(), file: name, ...c, submitted: false };
  if (c.isPolicy && DRY) {
    console.log(`  [dry] 判为保单：${name}（关键词 ${c.hits.length} 个${c.byName ? '，文件名命中' : ''}）→ 会交给 P01`);
  } else if (c.isPolicy) {
    try {
      submitToP01(name);
      rec.submitted = true;
      submitted++;
      console.log(`  ✅ 保单文件 → 已交给 P01：${name}（关键词 ${c.hits.length} 个${c.byName ? '，文件名命中' : ''}）`);
    } catch (e) {
      rec.error = String(e.message).slice(0, 200);
      console.log(`  ❌ 交给 P01 失败：${name} — ${rec.error}`);
    }
  } else {
    console.log(`  · 不是保单，跳过：${name}（关键词 ${c.hits.length} 个，文字 ${c.chars} 字）`);
  }
  fs.appendFileSync(LEDGER, JSON.stringify(rec) + '\n', 'utf8');
}

console.log(`  本次处理 ${files.length} 个，交给 P01 ${submitted} 个`);
