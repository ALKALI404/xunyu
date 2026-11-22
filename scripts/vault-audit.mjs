'use strict';
// scripts\vault-audit.mjs —— 逐个库体检：文件数、链接数、坏链、孤点、重名、挂载点、非知识目录
//
// 用法：node scripts\vault-audit.mjs [库名...]      # 不给库名就查 E:\Obsidian 下全部
import fs from 'node:fs';
import path from 'node:path';

const OBS = 'E:\\Obsidian';
const targets = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(OBS).filter((n) => fs.statSync(path.join(OBS, n)).isDirectory());

function walkFiles(root, base = root, out = []) {
  for (const e of fs.readdirSync(base, { withFileTypes: true })) {
    if (e.name === '.obsidian' || e.name === '.trash' || e.name === 'node_modules' || e.name === 'vendor') continue;
    const p = path.join(base, e.name);
    let isDir = e.isDirectory();
    try { isDir = fs.statSync(p).isDirectory(); } catch { continue; }   // 跟进 junction
    if (!isDir) { if (e.name.endsWith('.md')) out.push(p); continue; }
    walkFiles(root, p, out);
  }
  return out;
}

const summary = [];
for (const name of targets) {
  const vault = path.join(OBS, name);
  if (!fs.existsSync(vault)) { console.log(`  ✗ ${name} 不存在`); continue; }

  const files = walkFiles(vault);
  const byName = new Map();
  for (const f of files) {
    const b = path.basename(f, '.md');
    byName.set(b, (byName.get(b) || 0) + 1);
  }
  const dup = [...byName.entries()].filter(([, n]) => n > 1);

  let links = 0, broken = 0, filesWithLinks = 0;
  const brokenSamples = [];
  const linkedSet = new Set();
  const linkTargets = new Set();

  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const ms = [...text.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)];
    if (ms.length) filesWithLinks++;
    for (const m of ms) {
      links++;
      const raw = m[1].trim();
      const cand = [
        path.join(vault, raw + '.md'),
        path.join(vault, raw),
      ];
      const hit = cand.find((c) => fs.existsSync(c)) || (byName.has(path.basename(raw)) ? true : null);
      if (!hit) { broken++; if (brokenSamples.length < 3) brokenSamples.push(raw); }
      linkedSet.add(path.basename(f, '.md'));
      linkTargets.add(path.basename(raw));
    }
  }

  const orphans = files.map((f) => path.basename(f, '.md')).filter((n) => !linkedSet.has(n) && !linkTargets.has(n));

  // 挂载点 / 非知识目录
  const mounts = [];
  const noise = [];
  for (const e of fs.readdirSync(vault, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(vault, e.name);
    let st;
    try { st = fs.lstatSync(p); } catch { continue; }
    if (st.isSymbolicLink()) mounts.push(e.name);
    else if (['vendor', 'node_modules', 'web', '脚本', '缓存', '备份', '配置'].includes(e.name)) noise.push(e.name);
  }

  console.log(`\n  ══ ${name} ══`);
  console.log(`    文件 ${files.length} ｜ 链接 ${links}（${filesWithLinks} 篇有链接）｜ 坏链 ${broken}${brokenSamples.length ? '（如 ' + brokenSamples.join(' / ') + '）' : ''}`);
  console.log(`    孤点 ${orphans.length}${orphans.length ? '（如 ' + orphans.slice(0, 3).join(' / ') + '）' : ''}｜重名 ${dup.length}${dup.length ? '（如 ' + dup.slice(0, 3).map(([n, c]) => n + '×' + c).join(' / ') + '）' : ''}`);
  console.log(`    挂载点 ${mounts.length ? mounts.join('、') : '无'}｜疑似非知识目录 ${noise.length ? noise.join('、') : '无'}`);
  summary.push({ name, files: files.length, links, broken, orphans: orphans.length, dup: dup.length });
}

console.log('\n  汇总：');
for (const s of summary) console.log(`   · ${s.name}: ${s.files} 文件 / ${s.links} 链接 / 坏链 ${s.broken} / 孤点 ${s.orphans} / 重名 ${s.dup}`);
