/* =====================================================================
   SoftEvo — name-core.js
   「あなたの名前が生き物になる」: 名前 → 体と進化の種 (画面と Node (動画づくり) で共有する純粋な関数だけ)
   ---------------------------------------------------------------------
   ・名前を整えて (前後の空白・連続する空白・全角半角をそろえ、大文字小文字は区別しない) 32bit の種にする
   ・種から「おまかせ」と同じ作り方 (randbody.js) で体を、続く乱数で進化の種を決める
   ・物理も進化も決定論的なので、同じ名前ならだれの端末でも同じ体・同じ進化・同じ結果になる (動画の数字とも一致する)
   ===================================================================== */
import { randomBody } from './randbody.js';

export const NAME_MAX = 20;
/** 表示と種のもとにする形 (NFKC・空白を1つに・20文字まで) */
export function normName(s) {
  return String(s ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}
/** 種のもと (大文字小文字を区別しない: Emma = EMMA = emma) */
export const nameKey = s => normName(s).toLocaleLowerCase('en-US');
/** 画面・動画に出す形 (英字は大文字。ほかの文字はそのまま) */
export const displayName = s => normName(s).toLocaleUpperCase('en-US');
/** 使える名前か: 文字 (どの言語でも)・数字・空白・' - . だけ、1〜20文字 */
export const NAME_RE = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} '\-.]{0,19}$/u;
export const nameOK = s => NAME_RE.test(normName(s));

/** 名前 → 32bit の種 (FNV-1a。文字のコードポイントごと) */
export function nameSeed(name) {
  let h = 2166136261 >>> 0;
  for (const ch of nameKey(name)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
/** 種から決まる乱数 (mulberry32。動画づくりの make-episode.mjs と同じ) */
export function rng32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/**
 * 名前 → { name: 表示の形, key, seed, bp: 体, evoSeed: 進化の種 }。
 * 体の作り方は「おまかせ」と同じ。まれに作れない種は、決まった順に次の種を試す (どの端末でも同じ結果)
 */
export function creatureFromName(name) {
  const seed = nameSeed(name);
  for (let k = 0; k < 16; k++) {
    const r = rng32((seed + k * 0x9E3779B9) >>> 0), bp = randomBody(r);
    if (bp) return { name: displayName(name), key: nameKey(name), seed, try: k, bp, evoSeed: (r() * 2 ** 31) | 0 };
  }
  return null;
}
