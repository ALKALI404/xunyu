'use strict';
// scripts\codemap.mjs —— 代码地图：扫目录里的 import 关系，出 Canvas 白板 + Mermaid 图
//
// 用法：
//   node scripts\codemap.mjs --root "E:\DeepFish\study\脚本" --out "E:\Obsidian\鲟鱼\地图" --name 学习区代码
//   node scripts\codemap.mjs --root "E:\DSH_workspace\scripts" --out "E:\Obsidian\工作组" --name 工作区脚本 --mermaid
//
// 产出：
//   <out>\<name>.canvas       —— Obsidian 白板（模块卡 + 依赖箭头，按目录分列）
//   <out>\<name>.md           —— 带 Mermaid 的说明页（GitHub/VS Code 也能看）
import fs from 'node:fs';
import path from 'node:path';

const arg = (n, d) => {
  const i = process.argv.indexOf('--' + n);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};
const ROOT = arg('root', 'E:\\DeepFish\\study\\脚本');
const OUT = arg('out', 'E:\\Obsidian\\鲟鱼\\地图');
const NAME = arg('name', path.basename(ROOT));
const WANT_MERMAID = process.argv.includes('--mermaid');

const EXT = ['.mjs', '.js'];
const files = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'vendor' || e.name === '.git') continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (EXT.includes(path.extname(e.name))) files.push(p);
  }
};
walk(ROOT);

const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');
const byName = new Map(files.map((f) => [rel(f), f]));

// 抓 import（只认相对路径，第三方不算边）
const edges = [];
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const re = /(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src))) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    let target = path.resolve(path.dirname(f), spec);
    if (!fs.existsSync(target) && fs.existsSync(target + '.mjs')) target += '.mjs';
    const r = rel(target);
    if (byName.has(r) && r !== rel(f)) edges.push([rel(f), r]);
  }
}

// 按目录分组 → 每列一个目录
const groups = {};
for (const f of files) {
  const r = rel(f);
  const dir = path.dirname(r) === '.' ? '(根)' : path.dirname(r);
  (groups[dir] = groups[dir] || []).push(r);
}
const dirs = Object.keys(groups).sort();

const nodes = [{
  id: 'title',
  type: 'text',
  text: `${NAME} · 代码地图\n${files.length} 个模块 / ${edges.length} 条依赖`,
  x: 0, y: -160, width: 420, height: 70, color: '5',
}];
const canvasEdges = [];

dirs.forEach((dir, ci) => {
  const x = ci * 380;
  nodes.push({
    id: 'dir-' + ci,
    type: 'text',
    text: dir,
    x, y: -40, width: 260, height: 50, color: '3',
  });
  groups[dir].forEach((r, ri) => {
    const id = 'n' + (nodes.length);
    nodes.push({ id, type: 'file', file: r, x, y: 30 + ri * 100, width: 320, height: 80, color: '1' });
  });
});

// 文件名 → canvas 节点 id
const fileToId = new Map();
for (const n of nodes) if (n.type === 'file') fileToId.set(n.file, n.id);
let ei = 0;
for (const [a, b] of edges) {
  const fa = fileToId.get(a), fb = fileToId.get(b);
  if (!fa || !fb) continue;
  canvasEdges.push({ id: 'e' + (ei++), fromNode: fa, fromSide: 'right', toNode: fb, toSide: 'left' });
}

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, `${NAME}.canvas`), JSON.stringify({ nodes, edges: canvasEdges }, null, 1), 'utf8');
console.log(`  ✅ ${path.join(OUT, NAME + '.canvas')}（${files.length} 模块 / ${canvasEdges.length} 边）`);

if (WANT_MERMAID) {
  const lines = [`# ${NAME} · 代码地图`, '', '```mermaid', 'graph LR'];
  const alias = new Map();
  let i = 0;
  for (const r of byName.keys()) alias.set(r, 'M' + (i++));
  for (const r of byName.keys()) lines.push(`  ${alias.get(r)}["${r}"]`);
  for (const [a, b] of edges) lines.push(`  ${alias.get(a)} --> ${alias.get(b)}`);
  lines.push('```', '');
  fs.writeFileSync(path.join(OUT, `${NAME}.md`), lines.join('\n'), 'utf8');
  console.log(`  ✅ ${path.join(OUT, NAME + '.md')}（Mermaid）`);
}
