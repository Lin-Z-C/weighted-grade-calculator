#!/usr/bin/env node
/**
 * 零依赖静态服务器：npm start 后访问 http://127.0.0.1:4173
 * 仅用于本地预览（ES Module 无法在 file:// 下直接加载）。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 4173;
const HOST = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
};

function send(res, status, body, type = 'text/plain; charset=utf-8', headOnly = false) {
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-cache' };
  res.writeHead(status, headers);
  res.end(headOnly ? undefined : body);
}

const server = http.createServer((req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    send(res, 405, 'Method Not Allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
  } catch {
    send(res, 400, 'Bad Request');
    return;
  }

  const rel = pathname === '/' ? '/index.html' : pathname;
  let target = path.resolve(ROOT, `.${rel}`);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
    send(res, 403, 'Forbidden');
    return;
  }

  fs.stat(target, (err, stat) => {
    if (!err && stat.isDirectory()) target = path.join(target, 'index.html');
    fs.readFile(target, (readErr, data) => {
      if (readErr) {
        send(res, 404, '404 Not Found');
        return;
      }
      const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
      send(res, 200, data, type, method === 'HEAD');
    });
  });
});

server.listen(PORT, HOST, () => {
  console.log(`学分秤本地预览：http://${HOST}:${PORT}`);
  console.log('按 Ctrl+C 结束。');
});
