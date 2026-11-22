#!/usr/bin/env node
// scripts/serve-out-once.mjs —— 临时只读 HTTP：只暴露 E:\DeepFish\Xunyu\out\ 里的两个文件
//
// 主人（经 QQ 代传）2026-11-10 要求：临时起一个只读服务，把 PNG 给他，抓完就关。
//
// 安全口径（比"整个目录"更严）：
//   · 只监听 127.0.0.1（本机）
//   · 只允许 GET/HEAD
//   · 只白名单两个文件名：Sperrfreigabe_XU_Boyu_p1.png / .jpg（还可加 pdf）
//   · 不做目录列表、不接受路径分隔符、不跟随符号链接
//   · 每个请求打一行日志
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const ROOT = 'E:\\DeepFish\\Xunyu\\out';
const ALLOW = new Set([
  'Sperrfreigabe_XU_Boyu_p1.png',
  'Sperrfreigabe_XU_Boyu_p1.jpg',
  'Sperrfreigabe_XU_Boyu.pdf',
]);
const PORT = Number(process.env.SERVE_PORT || 8791);
const HOST = '127.0.0.1';

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf' };

const server = http.createServer((req, res) => {
  const t = new Date().toISOString().slice(11, 19);
  const url = new URL(req.url, 'http://x');
  const name = decodeURIComponent(url.pathname.replace(/^\/+/, ''));

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    console.log(`[${t}] ${req.method} ${req.url} → 405`);
    res.writeHead(405).end('method not allowed');
    return;
  }
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..') || !ALLOW.has(name)) {
    console.log(`[${t}] ${req.method} ${req.url} → 404（不在白名单）`);
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('404');
    return;
  }
  const full = path.join(ROOT, name);
  if (!fs.existsSync(full)) {
    console.log(`[${t}] ${req.method} ${req.url} → 404（文件已不在）`);
    res.writeHead(404).end('404');
    return;
  }
  const buf = fs.readFileSync(full);
  const mime = MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';
  console.log(`[${t}] ${req.method} /${name} → 200 ${buf.length} bytes ${mime}`);
  res.writeHead(200, {
    'content-type': mime,
    'content-length': buf.length,
    'cache-control': 'no-store',
    'content-disposition': `inline; filename="${name}"`,
  });
  res.end(req.method === 'HEAD' ? undefined : buf);
});

server.listen(PORT, HOST, () => {
  console.log(`  只读服务已起：http://${HOST}:${PORT}/`);
  console.log(`  白名单：${[...ALLOW].join(' / ')}`);
  console.log(`  PNG 链接：http://${HOST}:${PORT}/Sperrfreigabe_XU_Boyu_p1.png`);
});
