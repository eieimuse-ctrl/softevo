/* =====================================================================
   SoftEvo — challenge-core.js
   挑戦モード「Beat #NNN」の決まりごと。画面・Worker・Node (検証ツール) で共有する純粋な関数だけを置く
   ---------------------------------------------------------------------
   ・距離は「鼻先」(いちばん前の節点) で測る。動画と同じ測り方なので、旗に触れた見た目と数字が一致する
   ・ランキングの数字 (旗までのタイム・12秒の距離) は、届いた値を使わず、見る人の端末で走らせ直して決める
   ・世代数は blueprint + 進化の種 から進化をやり直すと確かめられる (物理も進化も決定論的)
   ・だれでも書き込めるデータを受け取るので、形・大きさ・数をすべて確かめてから使う
   ===================================================================== */
import { Creature, brainLayout, genomeLength, validateBlueprint, FPS } from './sim.js';
import { Evolver } from './evo.js';

/** 挑戦の決まり。体は 2m × 2m の箱に収まること (巨大な棒を倒して第0世代で旗に届く、を防ぐ)。
 *  記録に数えるのは第600世代まで: どの端末でも、すべての記録を種からの進化のやり直しで確かめられる長さ */
export const RULES = { maxSize: 200, maxGen: 600, maxNodes: 60, maxEdges: 240, maxEntryBytes: 40000 };
export const SNS = ['tiktok', 'instagram', 'youtube'];
export const SNS_NAME = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube' };
export const ID_RE = /^\d{3}$/;

export const envOf = s => ({ terrain: s.terrain, objective: s.objective, gravity: s.gravity, friction: s.friction, evalSeconds: s.evalSeconds });
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// ─── base64 ⇔ Float32Array (ブラウザ・Worker・Node のどれでも) ───
export function f32ToB64(arr) {
  const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToF32(b64) {
  const s = atob(b64);
  if (s.length % 4) throw new Error('bad length');
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return new Float32Array(u8.buffer);
}
const sameF32 = (a, b) => {
  if (!a || !b || a.length !== b.length) return false;
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length), y = new Uint32Array(b.buffer, b.byteOffset, b.length);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
};

// ─── 走らせて測る ───
/** 鼻先が goalCm に届いた時刻 (秒。届かなければ null) と、終わりの鼻先の距離 (cm) */
export function runToFlag(bp, layout, genome, env, goalCm, secs = env.evalSeconds) {
  const c = new Creature(bp, layout, genome, env);
  const front = () => { let m = -Infinity; for (let i = 0; i < c.n; i++) if (c.x[i] > m) m = c.x[i]; return m; };
  const f0 = front();
  let cross = null, nose = 0;
  const steps = Math.round(secs * FPS);
  for (let k = 1; k <= steps; k++) {
    c.step();
    if (c.broken) return { cross: null, dist: -Infinity, broken: true };
    nose = front() - f0;
    if (cross == null && nose >= goalCm) cross = k / FPS;
  }
  return { cross, dist: nose, broken: false };
}
/** 挑戦の条件で測る */
export function measure(ch, bp, genome) {
  return runToFlag(bp, brainLayout(bp, ch.settings), genome, envOf(ch.settings), ch.goal * 100);
}

// ─── 体の決まり ───
export function sizeOf(bp) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of bp.nodes) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  return { w: bp.nodes.length ? x1 - x0 : 0, h: bp.nodes.length ? y1 - y0 : 0 };
}
/** 大きすぎなければ null、大きすぎれば { w, h } */
export function sizeError(bp) {
  const s = sizeOf(bp);
  return s.w > RULES.maxSize || s.h > RULES.maxSize ? s : null;
}
/** 受け取った体を検証して、使える形に (だめなら null) */
export function cleanBlueprint(bp) {
  if (!bp || !Array.isArray(bp.nodes) || !Array.isArray(bp.edges)) return null;
  if (bp.nodes.length < 2 || bp.nodes.length > RULES.maxNodes || bp.edges.length > RULES.maxEdges) return null;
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
  if (validateBlueprint(clean) || sizeError(clean)) return null;
  return clean;
}
/**
 * SNS のユーザー名: 文字・数字と . _ - · だけ、30文字まで (TikTok / Instagram / YouTube のハンドルで使える文字)。
 * 入力した文字は書き換えずにそのまま保存・表示する。外すのは先頭の @ と前後の空白だけで、
 * 使えない文字が入っていたら黙って消さずに、送る前に知らせる (userOK)
 */
export const USER_RE = /^[\p{L}\p{M}\p{N}._\-·]{1,30}$/u;
export const normUser = s => (typeof s === 'string' ? s.trim().replace(/^@+/, '') : '');
export const userOK = u => u === '' || USER_RE.test(u);
const OWNER_RE = /^[a-z0-9]{8,40}$/i;

// ─── ランキングの記録 ───
/**
 * 公開ノードから受け取った記録 1件を検証する。だめなら null
 * 記録の形: { v:1, ch:'004', bp, seed, best:{gen, g}, first:{gen, g}|null, sns, user, ownerId, created }
 *   best  … いちばん速い (旗に早く届いた / 届かなければいちばん遠い) 世代のチャンピオン → 速さの順位
 *   first … はじめて旗に届いた世代のチャンピオン → 世代数の順位 (少ないほど上)
 */
export function checkEntry(ch, id, x) {
  if (!x || typeof x !== 'object' || x.ch !== ch.id) return null;
  let bytes = 0;
  try { bytes = JSON.stringify(x).length; } catch { return null; }
  if (bytes > RULES.maxEntryBytes) return null;
  const bp = cleanBlueprint(x.bp);
  if (!bp || !isInt(x.seed, 0, 2 ** 31 - 1)) return null;
  const want = genomeLength(brainLayout(bp, ch.settings).sizes);
  const rec = r => {
    if (!r || typeof r !== 'object' || !isInt(r.gen, 0, RULES.maxGen) || typeof r.g !== 'string' || r.g.length > 20000) return null;
    let g;
    try { g = b64ToF32(r.g); } catch { return null; }
    if (g.length !== want || !g.every(Number.isFinite)) return null;
    return { gen: r.gen, g };
  };
  const best = rec(x.best);
  if (!best) return null;
  const first = x.first == null ? null : rec(x.first);
  if (x.first != null && !first) return null;
  if (first && first.gen > best.gen) return null;
  const sns = SNS.includes(x.sns) ? x.sns : '';
  return {
    id: String(id).slice(0, 40), ch: ch.id, bp, seed: x.seed, best, first, sns,
    user: typeof x.user === 'string' && USER_RE.test(x.user) ? x.user : '', // 使えない文字の名前は (削って変えずに) 出さない
    ownerId: typeof x.ownerId === 'string' && OWNER_RE.test(x.ownerId) ? x.ownerId : '',
    created: Number.isFinite(x.created) ? x.created : 0,
  };
}
/** 記録を挑戦の条件で走らせ直して、タイムと距離をつける (届いた値は使わない) */
export function measureEntry(ch, e) {
  const L = brainLayout(e.bp, ch.settings), env = envOf(ch.settings), goal = ch.goal * 100;
  for (const r of [e.best, e.first]) if (r) Object.assign(r, runToFlag(e.bp, L, r.g, env, goal));
  if (e.first && e.first.cross == null) e.first = null; // 旗に届いていない「はじめて」は数えない
  return e;
}
/**
 * 動画の生物自身の記録 (静的ファイル = 公開ノードではないので、荒らされても消えない)。
 * ほかの記録と同じく、この端末で走らせ直して測る (measureEntry)。動画の数字と一致すれば「動画と同じ」の印
 */
export function officialEntry(ch) {
  const g = ch.genomes[String(ch.record.gen)];
  return { id: 'video', official: true, ch: ch.id, bp: ch.blueprint, seed: ch.seed, best: { gen: ch.record.gen, g }, first: { gen: ch.record.gen, g }, sns: '', user: '', created: 0 };
}
/** この端末で測った動画の生物の記録が、動画の数字 (ch.record) と同じか */
export function matchesVideo(ch, e) {
  const r = e.best;
  return r.cross != null && Math.abs(r.cross - ch.record.cross) < 0.002 && Math.abs(r.dist / 100 - ch.record.dist) < 0.002;
}

// ─── 1つの端末から挑戦ごとに1件 ───
/**
 * 端末のID (online.js の profile().id) → ランキングでの記録の鍵。
 * 記録はいつも challenges/{NNN}/entries/{端末のID} に書く (PUT) ので、送り直すと置き換わり、1つの端末からは1件だけになる
 */
export const ownerKey = id => (typeof id === 'string' && OWNER_RE.test(id) ? id : null);
/**
 * 同じ持ち主 (ownerId) の記録は1件にする: 持ち主の鍵 (記録の ID = ownerId) にあるものを優先し、なければいちばん新しいもの。
 * 以前の版は送るたびに新しい ID で追加していたので、同じ持ち主の記録が複数残っていることがある
 */
export function onePerOwner(list) {
  const out = [], by = new Map();
  const rank = e => (e.id === e.ownerId ? 1 : 0);
  for (const e of list) {
    if (!e.ownerId) { out.push(e); continue; }
    const c = by.get(e.ownerId);
    if (!c || rank(e) > rank(c) || (rank(e) === rank(c) && e.created > c.created)) by.set(e.ownerId, e);
  }
  return out.concat([...by.values()]);
}
/** 遺伝子・文字列の指紋 */
export function hashG(g) {
  const u = new Uint32Array(g.buffer, g.byteOffset, g.length);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36);
}
export function hashS(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36);
}
/** 記録の中身 (体・種・2つの世代の脳) の指紋。検証の結果を覚えておく鍵・同じ記録の重複を外すのに使う */
export const recordKey = e => `${e.ch}/${e.seed}/${e.best.gen}/${hashG(e.best.g)}/${e.first ? `${e.first.gen}/${hashG(e.first.g)}` : '-'}/${hashS(JSON.stringify(e.bp))}`;
/** 登録の指紋 (記録 + 名前 + SNS)。これが同じなら送り直しても何も変わらないので、書き込まない */
export const entryPrint = e => `${recordKey(e)}|${e.user}|${e.sns}`;

// ─── 並べ方 ───
/** 速さ: 旗に届いたものが上 (タイムの短い順)、届かなかったものはその下 (距離の長い順) */
export function bySpeed(a, b) {
  const ra = a.best.cross != null, rb = b.best.cross != null;
  if (ra !== rb) return ra ? -1 : 1;
  if (ra && a.best.cross !== b.best.cross) return a.best.cross - b.best.cross;
  if (!ra && a.best.dist !== b.best.dist) return b.best.dist - a.best.dist;
  return a.best.gen - b.best.gen || (a.official ? -1 : b.official ? 1 : a.created - b.created);
}
/** 世代数: 旗に届いた世代が少ない順 (同じならタイムの短い順) */
export function byGen(a, b) {
  return a.first.gen - b.first.gen || a.first.cross - b.first.cross || (a.official ? -1 : b.official ? 1 : a.created - b.created);
}
export function rankBoards(entries) {
  const speed = entries.filter(e => e.best && Number.isFinite(e.best.dist)).sort(bySpeed);
  const gen = entries.filter(e => e.first && e.first.cross != null).sort(byGen);
  return { speed, gen };
}
/** 速さの比べ方 (自分の挑戦の中で「いちばん速い世代」を更新するか) */
export const fasterThan = (a, b) => (a.cross != null ? b.cross == null || a.cross < b.cross : b.cross == null && a.dist > b.dist);

// ─── 世代数の検証: 進化をやり直す ───
/** blueprint + 進化の種 から進化をやり直して、指定した世代のチャンピオンの遺伝子を返す */
export function replayChampions(bp, settings, seed, gens, onProgress) {
  const ev = new Evolver(bp, settings, { seed });
  const want = new Set(gens), maxG = Math.max(...gens), out = {};
  for (let i = 0; i <= maxG; i++) {
    const s = ev.runGeneration();
    if (want.has(s.gen)) out[s.gen] = f32ToB64(s.champ.genome);
    if (onProgress && i % 5 === 0) onProgress(i, maxG + 1);
  }
  return out;
}
/** やり直した遺伝子と、記録の遺伝子がビット単位で同じか */
export function matchesReplay(e, genomes) {
  const ok = r => !r || (genomes[r.gen] != null && sameF32(b64ToF32(genomes[r.gen]), r.g));
  return ok(e.best) && ok(e.first);
}
/** 1件をその場で検証 (Node の検証ツール用。画面では verify-worker.js で裏で回す) */
export function verifyEntry(ch, e) {
  const gens = [e.best.gen, ...(e.first ? [e.first.gen] : [])];
  return matchesReplay(e, replayChampions(e.bp, ch.settings, e.seed, gens));
}

// ─── 挑戦のファイル ───
/** challenges/epNNN.json を検証して使える形に (静的ファイルだが念のため) */
export function parseChallenge(d) {
  if (!d || d.format !== 'softevo-challenge/1' || !ID_RE.test(d.id)) throw new Error('bad challenge file');
  const bp = cleanBlueprint(d.blueprint);
  if (!bp) throw new Error('bad challenge body');
  const genomes = {};
  for (const [k, v] of Object.entries(d.genomes || {})) genomes[k] = b64ToF32(v);
  if (!genomes[String(d.record.gen)]) throw new Error('missing record genome');
  return { ...d, blueprint: bp, genomes };
}
