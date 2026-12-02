/* =====================================================================
   SoftEvo — race-core.js
   Race Day の決まりごと。画面と Node (動画づくりの reel/race/make-race.mjs) で共有する純粋な関数だけを置く
   ---------------------------------------------------------------------
   ・レースのデータは静的ファイル races/raceRRR.json (動画と同じ顔ぶれ・距離・脳)。公開時刻 (release) より前はゲームに出さない
   ・物理は決定論的なので、ゲームで走らせると動画と同じレースになる (タイムはこの端末で走らせ直して決める)
   ・「次回エントリー」は Firebase の races/{次のレースの番号}/entries/{端末のID} に1件 (挑戦のランキングとは別の場所)
     だれでも書けるので、形・大きさを確かめてから使い、動画に出す前に進化をやり直して脳が一致するか確かめる
   ===================================================================== */
import { brainLayout, genomeLength, DEFAULT_SETTINGS } from './sim.js';
import { RULES, SNS, USER_RE, envOf, runToFlag, cleanBlueprint, b64ToF32, hashG, hashS } from './challenge-core.js';
import { creatureFromName, nameOK, displayName } from './name-core.js';

export const RACE_ID_RE = /^\d{3}$/;
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const OWNER_RE = /^[a-z0-9]{8,40}$/i;

/** レースの環境: いつも平地・制限時間 (12秒)。重力・摩擦・脳の大きさなどは進化と同じ設定 */
export const raceSettings = race => ({ ...DEFAULT_SETTINGS, ...(race && race.settings), terrain: 'flat' });
export const raceEnv = race => ({ ...envOf(raceSettings(race)), evalSeconds: (race && race.limit) || 12 });

/** races/raceRRR.json を検証して使える形に (静的ファイルだが念のため) */
export function parseRace(d) {
  if (!d || d.format !== 'softevo-race/1' || !RACE_ID_RE.test(d.id)) throw new Error('bad race file');
  if (!(d.distance > 0 && d.distance <= 100) || !Array.isArray(d.racers) || d.racers.length < 2 || d.racers.length > 8) throw new Error('bad race');
  const racers = d.racers.map((r, i) => {
    const bp = cleanBlueprint(r.blueprint);
    if (!bp) throw new Error(`bad racer body ${i}`);
    const settings = { ...DEFAULT_SETTINGS, ...(r.settings || d.settings) };
    const g = b64ToF32(r.genome);
    if (g.length !== genomeLength(brainLayout(bp, settings).sizes)) throw new Error(`bad racer brain ${i}`);
    return { ...r, blueprint: bp, settings, genome: g, lane: i };
  });
  return { ...d, racers };
}
/** 1体をレースの条件で走らせて測る: { cross: ゴールの秒 | null, dist: 12秒の鼻先の距離 cm } */
export function measureRacer(race, bp, settings, g) {
  const env = raceEnv(race);
  return runToFlag(bp, brainLayout(bp, { ...settings, terrain: 'flat' }), g, env, race.distance * 100, env.evalSeconds);
}
/** 順位の比べ方: ゴールしたものはタイム順、しなかったものは距離順 */
export const byFinish = (a, b) => (a.cross != null ? (b.cross != null ? a.cross - b.cross : -1) : b.cross != null ? 1 : b.dist - a.dist);
export const ordinal = (n, en = true) => (en ? `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}` : `${n}位`);

// ─── 次回エントリー ───
/**
 * 公開ノードから受け取ったエントリー 1件を検証する。だめなら null
 * 形: { v:1, race:'002', bp, seed, best:{gen, g}, sns, user, ownerId, created }
 *   best … いちばん速い世代のチャンピオン (第600世代まで)。体 + 進化の種から進化をやり直すと同じ脳になる
 */
export function checkRaceEntry(raceId, id, x, settings = DEFAULT_SETTINGS) {
  if (!x || typeof x !== 'object' || x.race !== raceId) return null;
  let bytes = 0;
  try { bytes = JSON.stringify(x).length; } catch { return null; }
  if (bytes > RULES.maxEntryBytes) return null;
  const bp = cleanBlueprint(x.bp);
  if (!bp || !isInt(x.seed, 0, 2 ** 31 - 1)) return null;
  const r = x.best;
  if (!r || typeof r !== 'object' || !isInt(r.gen, 0, RULES.maxGen) || typeof r.g !== 'string' || r.g.length > 20000) return null;
  let g;
  try { g = b64ToF32(r.g); } catch { return null; }
  if (g.length !== genomeLength(brainLayout(bp, { ...settings, terrain: 'flat' }).sizes) || !g.every(Number.isFinite)) return null;
  return {
    id: String(id).slice(0, 40), race: raceId, bp, seed: x.seed, best: { gen: r.gen, g },
    sns: SNS.includes(x.sns) ? x.sns : '',
    user: typeof x.user === 'string' && USER_RE.test(x.user) ? x.user : '',
    ownerId: typeof x.ownerId === 'string' && OWNER_RE.test(x.ownerId) ? x.ownerId : '',
    created: Number.isFinite(x.created) ? x.created : 0,
    name: nameOf(x, bp),
    dname: dnameOf(x, bp),
  };
}
/** 自分で設計した体の名前 (名前の生き物でないときだけ。名前と同じ決まりの文字)。ほかは '' */
function dnameOf(x, bp) {
  if (typeof x.dname !== 'string' || !nameOK(x.dname) || nameOf(x, bp)) return '';
  return displayName(x.dname);
}
/** 名前の生き物なら、その名前 (体と進化の種が名前から作ったものと一致するときだけ)。ほかは '' */
function nameOf(x, bp) {
  if (typeof x.name !== 'string' || !nameOK(x.name)) return '';
  const c = creatureFromName(x.name);
  if (!c || c.evoSeed !== x.seed || JSON.stringify(cleanBlueprint(c.bp)) !== JSON.stringify(bp)) return '';
  return displayName(x.name);
}
/** エントリーの指紋 (体・種・世代・脳 + 名前 + SNS)。同じなら送り直しても何も変わらないので書き込まない */
export const raceEntryPrint = e => `${e.race}/${e.seed}/${e.best.gen}/${hashG(e.best.g)}/${hashS(JSON.stringify(e.bp))}|${e.user}|${e.sns}|${e.name || ''}${e.dname ? `|d:${e.dname}` : ''}`;
