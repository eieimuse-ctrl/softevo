/* =====================================================================
   SoftEvo — online.js
   オンラインのかけっこ (Firebase Realtime Database の REST API)
   ---------------------------------------------------------------------
   物理が決定論的なので、公開された生物 (体 + 脳) はだれの端末でも同じように走る。
   ・かけっこの記録は見る人の端末で計算し直すので、ごまかしようがない
   データ (softevo-leaderboard プロジェクトの softevo9/v1 の下):
     creatures/{id} … 公開された生物
     stats/{id}     … 拍手 (サーバー側で加算)
     visits/{日付}/{印}/{v|e|s} … どのリンクから何人来たか (track.js。匿名・数だけ)
     challenges/{NNN}/entries/{端末のID} … 挑戦「Beat #NNN」のランキングの記録 (体 + 進化の種 + 世代のチャンピオン)。
                      鍵が端末のIDなので、1つの端末からは挑戦ごとに1件 (送り直すと PUT で置き換え)。
                      だれでも書けるので、数字は見る人の端末で走らせ直して決め、世代数は進化のやり直しで確かめる
     races/{RRR}/entries/{端末のID} … Race Day #RRR への「次回エントリー」(挑戦のランキングとは別の場所)。1つの端末から1件
   ===================================================================== */
import { brainLayout, genomeLength, validateBlueprint, OBJECTIVES } from './sim.js';
import { b64ToF32, f32ToB64, uid } from './store.js';
import { tr } from './i18n.js';
import { checkEntry, ownerKey, ID_RE } from './challenge-core.js';
import { checkRaceEntry, RACE_ID_RE } from './race-core.js';

const DEFAULT_DB = 'https://softevo-leaderboard-default-rtdb.asia-southeast1.firebasedatabase.app';
const ROOT = 'softevo9/v1';
const PROFILE_KEY = 'softevo9/profile';
export const MODES = ['race'];

export class OnlineError extends Error {
  constructor(kind, msg) { super(msg || kind); this.kind = kind; }
}

/** Firebase のルールに追加してもらう設定 (権限エラーの時に案内する) */
export const RULES_HINT = `"softevo9": { ".read": true, ".write": true }`;

function base() {
  try { return (localStorage.getItem('softevo9/dbURL') || DEFAULT_DB).replace(/\/$/, ''); } catch { return DEFAULT_DB; }
}

async function req(path, { method = 'GET', body, query } = {}) {
  const url = `${base()}/${ROOT}/${path}.json${query ? `?${query}` : ''}`;
  let res;
  try {
    // Content-Type を付けない (= プリフライトなし)。Firebase は本文を JSON として受け取る
    res = await fetch(url, { method, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  } catch (e) {
    throw new OnlineError('network', tr('ネットワークにつながりません', 'No network connection'));
  }
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    if (res.status === 401 || res.status === 403 || /permission/i.test(t)) throw new OnlineError('permission', tr('データベースへのアクセスが許可されていません', 'Access to the database is not allowed'));
    throw new OnlineError('http', tr(`サーバーエラー (${res.status})`, `Server error (${res.status})`));
  }
  return res.json();
}
const latest = n => `orderBy=${encodeURIComponent('"$key"')}&limitToLast=${n}`;
const inc = n => ({ '.sv': { increment: n } });

// ─── プロフィール (ニックネーム + 端末ごとのID) ───
export function profile() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null'); } catch { /* ignore */ }
  if (!p || !p.id) { p = { id: uid() + uid(), name: '' }; saveProfile(p); }
  return p;
}
function saveProfile(p) { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch { /* ignore */ } }
export function setName(name) { const p = profile(); p.name = cleanText(name, 16) || p.name; saveProfile(p); return p; }

// ─── 受け取ったデータの検証 (だれでも書き込めるので、信用しない) ───
const cleanText = (s, n) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '');
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

function checkBlueprint(bp) {
  if (!bp || !Array.isArray(bp.nodes) || !Array.isArray(bp.edges)) return null;
  if (bp.nodes.length < 2 || bp.nodes.length > 60 || bp.edges.length > 240) return null;
  const nodes = [];
  for (const p of bp.nodes) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || Math.abs(p.x) > 1500 || Math.abs(p.y) > 1500) return null;
    nodes.push({ x: p.x, y: p.y });
  }
  const edges = [];
  for (const e of bp.edges) {
    if (!e || !isInt(e.a, 0, nodes.length - 1) || !isInt(e.b, 0, nodes.length - 1) || e.a === e.b || (e.type !== 'bone' && e.type !== 'muscle')) return null;
    edges.push({ a: e.a, b: e.b, type: e.type });
  }
  const clean = { nodes, edges };
  return validateBlueprint(clean) ? null : clean;
}

/** 生物 (体・脳) を検証して、ゲームで使える形に */
export function checkFighter(x) {
  if (!x || typeof x !== 'object') return null;
  const bp = checkBlueprint(x.bp);
  if (!bp || !isInt(x.hidden, 1, 32) || !(x.hidden2 == null || isInt(x.hidden2, 0, 32))) return null;
  const obj = typeof x.obj === 'string' && OBJECTIVES[x.obj] ? x.obj : null;
  if (!obj || typeof x.g !== 'string' || x.g.length > 60000) return null;
  let g;
  try { g = b64ToF32(x.g); } catch { return null; }
  const want = genomeLength(brainLayout(bp, { hidden: x.hidden, hidden2: x.hidden2 || 0 }).sizes);
  if (g.length !== want || !g.every(Number.isFinite)) return null;
  return {
    name: cleanText(x.name, 24) || tr('名無し', 'Nameless'), owner: cleanText(x.owner, 16) || tr('名無し', 'Anonymous'), ownerId: cleanText(x.ownerId, 40),
    bp, hidden: x.hidden, hidden2: x.hidden2 || 0, obj, g, gen: Number.isInteger(x.gen) ? x.gen : null,
  };
}

function checkCreature(id, x) {
  const f = checkFighter(x);
  if (!f || !MODES.includes(x.mode)) return null;
  return { ...f, id, mode: x.mode, msg: cleanText(x.msg, 80), created: Number(x.created) || 0 };
}

const pack = f => ({ name: f.baseName || f.name, bp: f.bp, hidden: f.hidden, hidden2: f.hidden2 || 0, obj: f.obj, g: f32ToB64(f.g), gen: f.gen ?? null });

// ─── API ───
/** 公開された生物と拍手をまとめて取得 */
export async function fetchAll() {
  const [cs, st] = await Promise.all([req('creatures', { query: latest(150) }), req('stats')]);
  const creatures = [];
  for (const [id, x] of Object.entries(cs || {})) { const c = checkCreature(id, x); if (c) creatures.push(c); }
  const stats = {};
  for (const [id, s] of Object.entries(st || {})) {
    if (!s || typeof s !== 'object') continue;
    stats[id] = { cheers: Number.isFinite(s.cheers) && s.cheers >= 0 ? Math.floor(s.cheers) : 0 };
  }
  return { creatures, stats };
}

/** 生物を公開する。f: { name, bp, hidden, hidden2, obj, g(Float32Array), gen } */
export async function publish(f, mode, msg) {
  const p = profile();
  const body = { v: 1, ...pack(f), mode, msg: cleanText(msg, 80), owner: p.name || '', ownerId: p.id, created: Date.now() };
  const r = await req('creatures', { method: 'POST', body });
  return r && r.name;
}

export async function withdraw(id) {
  await req(`creatures/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await req(`stats/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
}

export async function cheer(id) {
  await req(`stats/${encodeURIComponent(id)}`, { method: 'PATCH', body: { cheers: inc(1) } });
}

// ─── どのリンクから来たか (track.js / stats.html) ───
/** 数を +1 (サーバー側で足す)。day: 'YYYY-MM-DD' (JST), src: 印, ev: 'v' 来た / 'm' 名前の生き物 / 'e' 進化 (設計から) / 's' 送信 / 'r' 勝負 / 'n' 次回エントリー / 'h' シェア */
export async function countVisit(day, src, ev) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(src) || !/^[a-z]$/.test(ev)) return;
  await req(`visits/${day}`, { method: 'PATCH', body: { [`${src}/${ev}`]: inc(1) } });
}
/** 直近 days 日分の数: { 'YYYY-MM-DD': { src: { v, e, s } } } */
export async function fetchVisits(days = 31) {
  const raw = await req('visits', { query: latest(Math.max(1, Math.min(120, days))) });
  const out = {};
  for (const [day, bySrc] of Object.entries(raw || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !bySrc || typeof bySrc !== 'object') continue;
    for (const [src, c] of Object.entries(bySrc)) {
      if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(src) || !c || typeof c !== 'object') continue;
      const n = k => (Number.isFinite(c[k]) && c[k] >= 0 ? Math.floor(c[k]) : 0);
      (out[day] ||= {})[src] = { v: n('v'), m: n('m'), e: n('e'), s: n('s'), r: n('r'), n: n('n'), h: n('h') };
    }
  }
  return out;
}

// ─── 挑戦のランキング ───
/** 挑戦 ch (challenges/epNNN.json) の記録を取得して検証する。だめな記録は黙って捨てる */
export async function fetchEntries(ch) {
  if (!ID_RE.test(ch.id)) throw new OnlineError('http', 'bad id');
  const raw = await req(`challenges/${ch.id}/entries`, { query: latest(300) });
  const out = [];
  for (const [id, x] of Object.entries(raw || {})) { const e = checkEntry(ch, id, x); if (e) out.push(e); }
  return out;
}

/** 自分の記録の鍵 (= この端末のID)。挑戦ごとにこの鍵の1件だけ */
export const myEntryKey = () => ownerKey(profile().id);
/** 送る記録の形 (持ち主と時刻をつける)。body: { ch, bp, seed, best:{gen,g(b64)}, first, sns, user } */
export const entryBody = body => ({ v: 1, ...body, ownerId: profile().id, created: Date.now() });
/** サーバーにある自分の登録 (検証した形)。なければ null */
export async function fetchMyEntry(ch) {
  const key = myEntryKey();
  if (!ID_RE.test(ch.id) || !key) return null;
  const x = await req(`challenges/${ch.id}/entries/${key}`);
  return x ? checkEntry(ch, key, x) : null;
}
/** 登録する / 置き換える。いつも同じ鍵へ PUT するので、何度送っても1件のまま。返り値は記録の鍵 */
export async function putEntry(chId, body) {
  const key = myEntryKey();
  if (!ID_RE.test(chId) || !key) throw new OnlineError('http', 'bad id');
  await req(`challenges/${chId}/entries/${key}`, { method: 'PUT', body: entryBody(body) });
  return key;
}
/** 記録を消す (画面からは自分の記録にしか出さない) */
export async function deleteEntry(chId, key) {
  if (!ID_RE.test(chId) || typeof key !== 'string' || !/^[-A-Za-z0-9_]{1,40}$/.test(key)) throw new OnlineError('http', 'bad id');
  await req(`challenges/${chId}/entries/${key}`, { method: 'DELETE' });
}

// ─── Race Day の次回エントリー (races/{RRR}/entries/{端末のID}) ───
const keyOK = key => typeof key === 'string' && /^[-A-Za-z0-9_]{1,40}$/.test(key);
/** レース RRR へのエントリーを取得して検証する。だめなものは黙って捨てる */
export async function fetchRaceEntries(raceId, settings) {
  if (!RACE_ID_RE.test(raceId)) throw new OnlineError('http', 'bad id');
  const raw = await req(`races/${raceId}/entries`, { query: latest(300) });
  const out = [];
  for (const [id, x] of Object.entries(raw || {})) { const e = checkRaceEntry(raceId, id, x, settings); if (e) out.push(e); }
  return out;
}
/** この端末のエントリー (検証した形)。なければ null */
export async function fetchMyRaceEntry(raceId, settings) {
  const key = myEntryKey();
  if (!RACE_ID_RE.test(raceId) || !key) return null;
  const x = await req(`races/${raceId}/entries/${key}`);
  return x ? checkRaceEntry(raceId, key, x, settings) : null;
}
/** エントリーする / 置き換える (いつも端末のIDの鍵へ PUT。何度送っても1件) */
export async function putRaceEntry(raceId, body) {
  const key = myEntryKey();
  if (!RACE_ID_RE.test(raceId) || !key) throw new OnlineError('http', 'bad id');
  await req(`races/${raceId}/entries/${key}`, { method: 'PUT', body: entryBody(body) });
  return key;
}
/** エントリーを取り消す (画面からは自分のものにしか出さない) */
export async function deleteRaceEntry(raceId, key) {
  if (!RACE_ID_RE.test(raceId) || !keyOK(key)) throw new OnlineError('http', 'bad id');
  await req(`races/${raceId}/entries/${key}`, { method: 'DELETE' });
}
