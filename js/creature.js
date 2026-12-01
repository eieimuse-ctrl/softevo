/* =====================================================================
   SoftEvo — creature.js
   生き物のページ (進化ラボ) で使う、画面から切り離せる部品
   ・見出しの数字: 名前の生き物は「鼻先の12秒の距離」(動画・挑戦と同じ測り方)、設計した生き物はその目標の記録
   ・シェアの画像 (1080×1350) と、今日の動画の生き物 / Race Day の顔ぶれと並べて走るレーン
   ===================================================================== */
import { DEFAULT_SETTINGS, Creature, FPS, brainLayout, formatFitness } from './sim.js';
import { Camera, drawWorld, drawCreature } from './world.js';
import { PAL } from './ui.js';
import { tr, isEn, genLabel } from './i18n.js';
import { runToFlag, envOf } from './challenge-core.js';
import { loadChallenge } from './challenge.js';
import { raceEnv } from './race-core.js';

/** 名前の生き物の進化の設定 (動画の名前の回 make-episode.mjs --from-name と同じ) */
export const NAME_SETTINGS = { ...DEFAULT_SETTINGS, terrain: 'flat' };
/** 名前の生き物は毎世代のチャンピオンの鼻先の12秒の距離を測る (旗は使わないので遠くに置く) */
export const MEASURE_CM = 10000;
export const FIRST_GEN = 20; // 生まれてから最初の結果を出す世代
export const fmtM = cm => `${(Math.max(0, cm) / 100).toFixed(1)} m`;
/** 再生中の生き物の鼻先が、スタートの鼻先から進んだ距離 */
export const nose = u => { let m = -Infinity; for (let i = 0; i < u.n; i++) m = Math.max(m, u.x[i]); return m - u.nose0; };

const isName = run => !!(run && run.fromName);
const secs = run => (run.settings && run.settings.evalSeconds) || 12;

/** 記録の数字を文字に (名前の生き物は鼻先の距離 / ほかはその目標の記録) */
export function metricText(run, v) {
  if (v == null) return '—';
  return isName(run) ? fmtM(v) : formatFitness(v, run.settings.objective);
}
/** 再生中の数字 (劇場の上に出す) */
export function liveMetric(run) {
  if (isName(run)) return u => fmtM(nose(u));
  const obj = run.settings.objective;
  return u => formatFitness(u.fitness(obj), obj);
}
/** 「OLIVER は12秒で 7.0 m 進む」 */
export function headText(run, rec) {
  const name = run.name;
  if (!rec) return name;
  const obj = isName(run) ? 'distance' : run.settings.objective, s = secs(run);
  if (obj === 'jump') return tr(`${name} は ${metricText(run, rec.value)} 跳ぶ`, `${name} jumps ${metricText(run, rec.value)}`);
  if (obj === 'efficiency') return tr(`${name} の省エネ記録 ${metricText(run, rec.value)}`, `${name} scores ${metricText(run, rec.value)} (efficiency)`);
  if (rec.value < 100) return tr(`${name} はまだほとんど進めない (${metricText(run, rec.value)})`, `${name} can barely move yet (${metricText(run, rec.value)})`);
  return tr(`${name} は${s}秒で ${metricText(run, rec.value)} 進む`, `${name} walks ${metricText(run, rec.value)} in ${s} s`);
}
/** 結果の2行目 */
export function subText(run, rec, tries) {
  if (!rec) return '';
  const base = tr(`${genLabel(rec.gen)}の脳・${tries.toLocaleString()} 回の試行のなかでいちばん`, `best brain from gen ${rec.gen} · ${tries.toLocaleString('en-US')} tries`);
  return isName(run) ? tr(`${base}。同じ名前なら、だれが打っても同じ結果`, `${base}. Same name, same result — on any phone`)
    : tr(`${base}。体はあなたの設計`, `${base}. A body you designed`);
}

// ─── シェアの画像 (縦長の投稿の形 1080×1350) ───
/** o: { run, rec (いちばんの記録 { gen, value, g }), layout } → File */
export async function shareCard({ run, rec, layout }) {
  const W = 1080, H = 1350, FONT = '"DotGothic16", monospace', name = run.name, named = isName(run);
  const env = { ...envOf({ ...DEFAULT_SETTINGS, ...run.settings }) };
  const big = isEn ? headLine(run, rec) : headLineJa(run, rec);
  try { await document.fonts.load(`64px ${FONT}`, `${name}0123456789.mcpts walksjumpsinWhatdoesyournamebecome?softevo.appafterbornfromthenamedesignedbyhandgenerations·`); } catch { /* 字が届かなくても描く */ }
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const X = cv.getContext('2d'); X.imageSmoothingEnabled = false;
  X.fillStyle = PAL.n1; X.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 24) for (let x = 0; x < W; x += 24) { X.fillStyle = PAL.n2; X.fillRect(x, y, 6, 6); }
  const text = (s, x, y, size, col, align = 'center') => { X.font = `${size}px ${FONT}`; X.textAlign = align; X.textBaseline = 'alphabetic'; X.fillStyle = PAL.ink; X.fillText(s, x + size / 16, y + size / 16); X.fillStyle = col; X.fillText(s, x, y); };
  text('SOFTEVO', W / 2, 110, 48, PAL.t3);
  text(named ? (isEn ? 'a creature born from the name' : 'この名前から生まれた生き物') : (isEn ? 'a creature designed by hand' : '自分で設計した生き物'), W / 2, 200, 40, PAL.n7);
  let fs = 150; X.font = `${fs}px ${FONT}`; while (X.measureText(name).width > W - 120 && fs > 60) { fs -= 6; X.font = `${fs}px ${FONT}`; }
  text(name, W / 2, 360, fs, PAL.g2);
  // 生き物: いちばんの脳で 6 秒走ったところ (ドットの絵: 小さく描いて 3 倍に)
  const cr = new Creature(run.blueprint, layout, rec.g, env);
  let n0 = -Infinity; for (let i = 0; i < cr.n; i++) n0 = Math.max(n0, cr.x[i]); // スタートの鼻先 (地面の目盛りの 0 m)
  for (let k = 0; k < 6 * FPS && !cr.broken; k++) cr.step();
  let x0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < cr.n; i++) { x0 = Math.min(x0, cr.x[i]); x1 = Math.max(x1, cr.x[i]); y1 = Math.max(y1, cr.y[i]); }
  const lw = 360, lh = 200, lo = document.createElement('canvas'); lo.width = lw; lo.height = lh;
  const L = lo.getContext('2d'); L.imageSmoothingEnabled = false;
  // 生き物は横幅の4割ほど・地面は下から3割の高さ (動画の画角に近く)
  const cam = new Camera(); cam.zoom = Math.min(lw * 0.4 / Math.max(60, x1 - x0), lh * 0.5 / Math.max(40, y1)); cam.x = (x0 + x1) / 2; cam.y = lh * 0.22 / cam.zoom;
  drawWorld(L, cam, lw, lh, env.terrain, { startX: n0 });
  L.save(); cam.apply(L, lw, lh); drawCreature(L, cr, { tint: named ? 160 : 40 }); L.restore();
  X.fillStyle = PAL.ink; X.fillRect(0, 420, W, lh * 3 + 12);
  X.drawImage(lo, 0, 426, W, lh * 3);
  let bs = 72; X.font = `${bs}px ${FONT}`; while (X.measureText(big).width > W - 80 && bs > 40) { bs -= 4; X.font = `${bs}px ${FONT}`; }
  text(big, W / 2, 1110, bs, PAL.white);
  text(isEn ? `after ${rec.gen} generations of evolution` : `進化 ${rec.gen} 世代目`, W / 2, 1170, 36, PAL.n6);
  X.fillStyle = PAL.t3; X.fillRect(0, 1210, W, 140);
  X.font = `40px ${FONT}`; X.textAlign = 'center'; X.fillStyle = PAL.ink;
  X.fillText(isEn ? 'What does YOUR name become?' : 'あなたの名前は何になる？', W / 2, 1262);
  X.font = `56px ${FONT}`; X.fillText('softevo.app', W / 2, 1326);
  const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
  return new File([blob], `softevo-${name.replace(/[^\p{L}\p{N}]+/gu, '-')}.png`, { type: 'image/png' });
}
// 画像の大きな1行 (名前は上に大きく出ているので、数字だけ)
function headLine(run, rec) {
  const obj = isName(run) ? 'distance' : run.settings.objective;
  if (obj === 'jump') return `jumps ${metricText(run, rec.value)}`;
  if (obj === 'efficiency') return `${metricText(run, rec.value)} (efficiency)`;
  return `walks ${metricText(run, rec.value)} in ${secs(run)} s`;
}
function headLineJa(run, rec) {
  const obj = isName(run) ? 'distance' : run.settings.objective;
  if (obj === 'jump') return `${metricText(run, rec.value)} 跳ぶ`;
  if (obj === 'efficiency') return `省エネ記録 ${metricText(run, rec.value)}`;
  return `${secs(run)}秒で ${metricText(run, rec.value)} 歩く`;
}

// ─── 今日の動画の生き物 (Race Day の日は顔ぶれ) と並べて走る ───
/** today: { kind: 'race', race } | { kind: 'challenge', meta } / me: { bp, settings, g, label } → { lanes, all, D } */
export async function raceLanesToday(today, me) {
  let D, env;
  const lanes = [], all = [];
  const lane = (bp, settings, g, label, hue) => {
    const L = brainLayout(bp, { ...DEFAULT_SETTINGS, ...settings, terrain: 'flat' }), r = runToFlag(bp, L, g, env, D, env.evalSeconds);
    return { lane: { bp, layout: L, genome: g, env, label, hue, tint: hue, flagCm: D, flagLabel: `${D / 100} m`, score: u => (r.cross != null && u.t / FPS >= r.cross ? `🏁 ${r.cross.toFixed(2)} s` : `${fmtM(nose(u))} · ${(u.t / FPS).toFixed(1)} s`) }, r };
  };
  if (today.kind === 'race') {
    const race = today.race;
    env = raceEnv(race); D = race.distance * 100;
    const m = lane(me.bp, me.settings, me.g, me.label, 315);
    lanes.push(m.lane); all.push({ you: true, label: me.name, ...m.r });
    for (const r of race.racers) { const x = lane(r.blueprint, r.settings, r.genome, `${r.tag} ${isEn ? r.name : r.nameJa || r.name}`, r.hue); lanes.push(x.lane); all.push({ label: r.tag, ...x.r }); }
  } else {
    const ch = await loadChallenge(today.meta.id);
    env = { ...envOf(NAME_SETTINGS) }; D = ch.goal * 100; // どちらも平地・12秒 (挑戦の回のゴールまで)
    const m = lane(me.bp, me.settings, me.g, me.label, 315);
    const them = lane(ch.blueprint, ch.settings, ch.genomes[String(ch.record.gen)], `#${ch.id}${ch.name ? ` ${ch.name}` : ''} · ${genLabel(ch.record.gen)}`, 210);
    lanes.push(m.lane, them.lane); all.push({ you: true, label: me.name, ...m.r }, { label: `#${ch.id}`, ...them.r });
  }
  const byFinish = (a, b) => (a.cross != null ? (b.cross != null ? a.cross - b.cross : -1) : b.cross != null ? 1 : b.dist - a.dist);
  return { lanes, all: all.slice().sort(byFinish), you: all[0], D };
}
