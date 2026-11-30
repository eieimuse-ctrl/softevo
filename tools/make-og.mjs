#!/usr/bin/env node
/* =====================================================================
   SoftEvo — tools/make-og.mjs
   リンクのプレビュー画像 og.png (1200×630) を tools/og-image.html から書き出す
   使い方: node tools/make-og.mjs [ep 番号 (省略時 004)]   ※ Playwright (Chromium) が要る
   ===================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  const p = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(r);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const ep = (process.argv[2] || '004').padStart(3, '0');
const b = await chromium.launch();
const pg = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await pg.goto(`http://127.0.0.1:${srv.address().port}/tools/og-image.html?ep=${ep}`);
await pg.waitForFunction(() => window.__ogReady, null, { timeout: 30000 });
const out = path.join(root, 'og.png');
await pg.screenshot({ path: out });
await b.close(); srv.close();
console.log(`→ ${path.relative(process.cwd(), out)} (${(fs.statSync(out).size / 1024).toFixed(0)} KB, #${ep})`);
