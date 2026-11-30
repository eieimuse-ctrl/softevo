#!/usr/bin/env node
/* =====================================================================
   SoftEvo — tools/verify-board.mjs
   挑戦「Beat #NNN」のランキングの記録を、手元 (Node) で全部確かめる
   ---------------------------------------------------------------------
   記録は Firebase の公開ノードにあり、だれでも書ける。だから:
     1. 形を検証する (体の大きさ・脳の長さ・世代の範囲など。ゲームと同じ checkEntry)
     2. 速さを走らせ直して測る (届いた数字は使わない)
     3. 世代数を確かめる: blueprint + 進化の種 から進化をやり直し、記録の世代のチャンピオンの脳がビット単位で一致するか
   使い方:
     node tools/verify-board.mjs 004                     公開ノードから取得して確かめる (ネットにつながる所で)
     node tools/verify-board.mjs 004 entries.json        保存した JSON (Firebase の REST の中身) を確かめる
     node tools/verify-board.mjs 004 entries.json --out verified-004.json   結果を書き出す (保管用)
   取得の URL: https://softevo-leaderboard-default-rtdb.asia-southeast1.firebasedatabase.app/softevo9/v1/challenges/004/entries.json
   ===================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseChallenge, checkEntry, measureEntry, verifyEntry, officialEntry, matchesVideo, rankBoards, onePerOwner, SNS_NAME } from '../js/challenge-core.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const id = String(argv[0] || '').padStart(3, '0');
if (!/^\d{3}$/.test(id)) { console.error('使い方: node tools/verify-board.mjs 004 [entries.json|URL] [--out file.json]'); process.exit(1); }
const src = argv[1] && !argv[1].startsWith('--') ? argv[1] : `https://softevo-leaderboard-default-rtdb.asia-southeast1.firebasedatabase.app/softevo9/v1/challenges/${id}/entries.json`;
const outI = argv.indexOf('--out'), out = outI >= 0 ? argv[outI + 1] : null;

const ch = parseChallenge(JSON.parse(fs.readFileSync(path.join(root, 'challenges', `ep${id}.json`), 'utf8')));
let raw;
if (/^https?:/.test(src)) { const r = await fetch(src); if (!r.ok) throw new Error(`HTTP ${r.status}`); raw = await r.json(); }
else raw = JSON.parse(fs.readFileSync(src, 'utf8'));
const items = Array.isArray(raw) ? raw.map((x, i) => [x && x.id || String(i), x]) : Object.entries(raw || {});

const off = measureEntry(ch, officialEntry(ch));
console.log(`#${id}: 旗 ${ch.goal} m・動画の記録 第${ch.record.gen}世代 ${ch.record.cross} 秒 / ${ch.record.dist} m → この環境で走らせ直すと ${off.best.cross} 秒 / ${(off.best.dist / 100).toFixed(3)} m (${matchesVideo(ch, off) ? '一致' : '★不一致'})`);
console.log(`記録 ${items.length} 件を確かめます (世代数の確認は進化のやり直しなので、世代が多いと時間がかかります)`);
const results = [], ok = [off];
// 1つの端末 (ownerId) から1件: 鍵が端末のIDの登録を優先し、なければいちばん新しいもの (ゲームの表示と同じ)
const valid = items.map(([key, x]) => checkEntry(ch, key, x)).filter(Boolean);
const kept = new Set(onePerOwner(valid).map(e => e.id));
for (const [key, x] of items) {
  const e = checkEntry(ch, key, x);
  if (!e) { results.push({ id: key, valid: false }); console.log(`  ✗ ${key}: 形が正しくない (捨てる)`); continue; }
  if (!kept.has(e.id)) { results.push({ id: key, valid: true, duplicate: true, ownerId: e.ownerId, raw: x }); console.log(`  – ${key}: 同じ端末 (${e.ownerId}) の古い登録 (数えない)`); continue; }
  measureEntry(ch, e);
  const t0 = Date.now(), v = verifyEntry(ch, e);
  const who = e.user ? `@${e.user}${e.sns ? ` (${SNS_NAME[e.sns]})` : ''}` : '名無し';
  const fmt = r => (r ? `第${r.gen}世代 ${r.cross != null ? `${r.cross.toFixed(3)} 秒` : `届かず ${(r.dist / 100).toFixed(2)} m`}` : '—');
  console.log(`  ${v ? '✓' : '✗'} ${key} ${who}: 速さ ${fmt(e.best)} / はじめて旗 ${fmt(e.first)}  (やり直し ${((Date.now() - t0) / 1000).toFixed(1)} 秒)`);
  results.push({ id: key, valid: true, verified: v, user: e.user, sns: e.sns, seed: e.seed, created: e.created,
    best: e.best && { gen: e.best.gen, cross: e.best.cross, dist: e.best.dist }, first: e.first && { gen: e.first.gen, cross: e.first.cross, dist: e.first.dist }, raw: x });
  if (v) ok.push(e);
}
const B = rankBoards(ok);
const line = (e, i, r) => `${String(i + 1).padStart(2)}. ${e.official ? `#${id} (動画)` : e.user ? `@${e.user}` : '名無し'}  第${r.gen}世代  ${r.cross != null ? `${r.cross.toFixed(3)} 秒` : `${(r.dist / 100).toFixed(2)} m`}`;
console.log('\n⚡ 速さ (確かめられたものだけ)'); B.speed.slice(0, 10).forEach((e, i) => console.log('  ' + line(e, i, e.best)));
console.log('🧬 最少GEN = 旗に初めて届いた世代 (確かめられたものだけ)'); B.gen.slice(0, 10).forEach((e, i) => console.log('  ' + line(e, i, e.first)));
if (out) {
  fs.writeFileSync(out, JSON.stringify({ format: 'softevo-board-archive/1', challenge: id, checked: new Date().toISOString(), results }, null, 1) + '\n');
  console.log(`\n→ ${out}`);
}
