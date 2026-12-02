/* =====================================================================
   SoftEvo — board.js  いまの Race Day のランキング
   ---------------------------------------------------------------------
   ・エントリーは Firebase の races/{RRR}/entries/{端末のID} (1つの端末から1体。送り直すと置き換え)
     形は前の Race Day の「次回エントリー」と同じ (+ name)。動画づくり (evolab-assets の reel/race) もこれを読む
   ・届いた数字は使わない: 体と脳をこの端末で旗まで走らせ直して測る (物理は決定論的なので、だれの端末でも同じ)
   ・動画の生き物 (challenges/ の各回の記録の脳) も 🎬 として同じコースを走って並ぶ
   ・同じ体・同じ脳 (同じ名前を同じ世代まで育てた) は1体にまとめる (先にエントリーした方)
   ・自分で設計した体 (✏) も同じコースで並ぶ。名前のかわりに設計の名前 (dname)
   ===================================================================== */
import { brainLayout } from './sim.js';
import { b64ToF32, f32ToB64, hashG, hashS, cleanBlueprint } from './challenge-core.js';
import { raceSettings, measureRacer, byFinish } from './race-core.js';
import { fetchRaceEntries, putRaceEntry, myEntryKey } from './online.js';
import { nameSeed } from './name-core.js';
import { tr, isEn } from './i18n.js';
import { TOP } from './season.js';

const CH_BASE = new URL('../challenges/', import.meta.url).href;
const measured = new Map(); // 体と脳の指紋 → { cross, dist } (同じものは測り直さない)
let videoCache = null;
const boards = new Map(); // 回 → { at, rows, entries }

const printOf = (bp, g) => `${hashS(JSON.stringify(bp))}/${hashG(g)}`;
/** 名前の色 (ドット絵の輪の色相)。同じ名前ならいつも同じ色 */
export const hueOfName = name => (nameSeed(name) % 360);
/** 生き物の見分け (体 + 進化の種)。名前の生き物も設計した体も、これが同じなら同じ生き物 */
export const cidOf = (bp, seed) => `${seed}/${hashS(JSON.stringify(cleanBlueprint(bp) || bp))}`;

function measureOnce(race, bp, settings, g) {
  const k = `${race.id}/${race.distance}/${printOf(bp, g)}`;
  let m = measured.get(k);
  if (!m) { m = measureRacer(race, bp, settings, g); measured.set(k, m); }
  return m;
}
const tick = () => new Promise(r => setTimeout(r, 0));

/** 動画の生き物 (公開済みの回の記録の脳) */
export async function videoRacers(now = Date.now()) {
  if (videoCache && now - videoCache.at < 10 * 60e3) return videoCache.list;
  const idx = await fetch(`${CH_BASE}index.json`, { cache: 'no-cache' }).then(r => r.json());
  const open = (idx.list || []).filter(c => Date.parse(c.release) <= now);
  const list = [];
  await Promise.all(open.map(async m => {
    try {
      const d = await fetch(`${CH_BASE}ep${m.id}.json`, { cache: 'no-cache' }).then(r => r.json());
      const bp = cleanBlueprint(d.blueprint), gen = d.record && d.record.gen, gs = d.genomes && d.genomes[String(gen)];
      if (!bp || !gs) return;
      list.push({
        key: `v${d.id}`, kind: 'video', id: d.id, ep: d.ep, tag: d.tag || `#${d.id}`,
        name: d.name ? String(d.name).toUpperCase() : '', sub: isEn ? (d.sub || '') : (d.subJa || d.sub || ''),
        bp, settings: { ...d.settings }, g: b64ToF32(gs), gen, hue: (Number(d.id) * 47 + 200) % 360, created: Date.parse(d.release),
      });
    } catch (e) { console.warn('[softevo] video racer', m.id, e); }
  }));
  list.sort((a, b) => a.ep - b.ep);
  videoCache = { at: now, list };
  return list;
}

/**
 * ランキング (速い順)。行: { key, kind: 'player'|'video', name, user, sns, gen, cross, dist, bp, settings, g, hue, mine, rank }
 * o.force: 取り直す。o.onProgress(done, total): 測っている途中
 */
export async function loadBoard(race, o = {}) {
  const now = Date.now(), have = boards.get(race.id);
  if (have && !o.force && now - have.at < 20e3) return have;
  const settings = raceSettings(race);
  const [entries, videos] = await Promise.all([
    fetchRaceEntries(race.id, settings).catch(e => { console.warn('[softevo] entries', e); return null; }),
    videoRacers(now).catch(e => { console.warn('[softevo] videos', e); return []; }),
  ]);
  const me = myEntryKey(), rows = [], seen = new Map();
  const list = (entries || []).slice().sort((a, b) => a.created - b.created);
  let k = 0;
  for (const e of list) {
    if (++k % 12 === 0) { await tick(); if (o.onProgress) o.onProgress(k, list.length); }
    const p = printOf(e.bp, e.best.g);
    if (seen.has(p) && e.id !== me) continue; // 同じ体・同じ脳は先にエントリーした方
    const m = measureOnce(race, e.bp, settings, e.best.g);
    if (!Number.isFinite(m.dist)) continue; // 壊れる体は出さない
    const row = {
      key: `e${e.id}`, id: e.id, kind: 'player', name: e.name || '', dname: e.dname || '', user: e.user, sns: e.sns, gen: e.best.gen,
      cross: m.cross, dist: m.dist, bp: e.bp, settings, g: e.best.g, seed: e.seed, cid: cidOf(e.bp, e.seed),
      hue: e.name || e.dname ? hueOfName(e.name || e.dname) : 300, mine: e.id === me, created: e.created,
    };
    if (seen.has(p)) { const j = seen.get(p); if (row.mine) rows[j] = row; continue; }
    seen.set(p, rows.length);
    rows.push(row);
  }
  for (const v of videos) {
    const m = measureOnce(race, v.bp, v.settings, v.g);
    if (!Number.isFinite(m.dist)) continue;
    rows.push({ ...v, cross: m.cross, dist: m.dist, mine: false, user: '', sns: '' });
  }
  rows.sort((a, b) => byFinish(a, b) || a.created - b.created);
  rows.forEach((r, i) => { r.rank = i + 1; });
  const res = { at: now, rows, players: rows.filter(r => r.kind === 'player').length, offline: entries == null };
  boards.set(race.id, res);
  return res;
}
/** この記録 (m = { cross, dist }) なら何位か。自分のいまのエントリーは数えない */
export function rankFor(rows, m) {
  let n = 1;
  for (const r of rows) if (!r.mine && byFinish(r, m) < 0) n++;
  return n;
}
/** 圏内 (動画に出る) までの差の文。入っていれば null */
export function gapText(rows, m) {
  const others = rows.filter(r => !r.mine);
  if (others.length < TOP) return null;
  const last = others[TOP - 1];
  if (byFinish(m, last) < 0) return null;
  if (last.cross != null && m.cross != null) return tr(`あと ${(m.cross - last.cross + 0.01).toFixed(2)} 秒速くなれば、動画に出られる`, `${(m.cross - last.cross + 0.01).toFixed(2)} s faster and you're in the video`);
  if (last.cross != null) return tr(`${TOP}位以内は旗まで ${last.cross.toFixed(2)} 秒。まずはゴールしよう`, `The top ${TOP} reach the flag in ${last.cross.toFixed(2)} s. Get to the flag first`);
  return tr(`あと ${((last.dist - m.dist) / 100 + 0.01).toFixed(2)} m 進めば、動画に出られる`, `${((last.dist - m.dist) / 100 + 0.01).toFixed(2)} m farther and you're in the video`);
}

/** エントリー (1つの端末から1体。置き換え)。自分で設計した体は、名前のかわりに dname (設計の名前) */
export async function enter(race, c, best, me = {}) {
  const body = { race: race.id, bp: c.bp, seed: c.evoSeed, best: { gen: best.gen, g: f32ToB64(best.g) }, name: c.design ? '' : c.name, sns: me.sns || '', user: me.user || '' };
  if (c.design) body.dname = c.name;
  const key = await putRaceEntry(race.id, body);
  boards.delete(race.id);
  return key;
}
/** 速さの文: 「7.08 秒」/ 「ゴールできず 6.3 m」 */
export const timeText = r => (r.cross != null ? tr(`${r.cross.toFixed(2)} 秒`, `${r.cross.toFixed(2)} s`) : tr(`${(Math.max(0, r.dist) / 100).toFixed(1)} m`, `${(Math.max(0, r.dist) / 100).toFixed(1)} m`));
export const rowName = r => (r.kind === 'video' ? `${r.tag}${r.name ? ` ${r.name}` : ''}` : r.name || (r.dname ? `✏ ${r.dname}` : r.user ? `@${r.user}` : tr('名無し', 'No name')));
export const layoutOf = r => brainLayout(r.bp, { ...r.settings, terrain: 'flat' });
