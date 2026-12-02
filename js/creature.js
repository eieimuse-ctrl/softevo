/* =====================================================================
   SoftEvo — creature.js
   生き物のページ (進化ラボ) で使う、画面から切り離せる部品
   ・見出しの数字: 名前の生き物は「鼻先の12秒の距離」(動画・挑戦と同じ測り方)、設計した生き物はその目標の記録
   ・シェアの画像 (1080×1350)・勝負のレーンと勝負の画像
   ・名前の生き物を、決まった世代まで育てる (友だちの名前と勝負するとき。どの端末でも同じ結果)
   ===================================================================== */
import { DEFAULT_SETTINGS, Creature, FPS, brainLayout, formatFitness, groundY } from './sim.js';
import { Camera, drawWorld } from './world.js';
import { PAL, hueColor } from './ui.js';
import { drawBody } from './smooth.js';
import { tr, isEn, genLabel } from './i18n.js';
import { runToFlag, envOf } from './challenge-core.js';
import { byFinish } from './race-core.js';
import { creatureFromName } from './name-core.js';
import * as store from './store.js';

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
  X.fillStyle = PAL.ink; X.fillRect(0, 420, W, lh * 3 + 12);
  X.drawImage(lo, 0, 426, W, lh * 3);
  // 生き物はなめらかに (世界はドット絵のまま)
  X.save(); X.translate(0, 426); X.imageSmoothingEnabled = true;
  drawBody(X, cr, Object.assign(new Camera(), { zoom: cam.zoom * 3, x: cam.x, y: cam.y }), W, lh * 3, { tint: hueColor(named ? 160 : 40, 2) });
  X.restore(); X.imageSmoothingEnabled = false;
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

// ─── 名前の生き物を、決まった世代まで育てる ───
// 友だちの名前と「同じ世代まで育てて」勝負するとき・勝負のリンクを開いたとき。物理と進化は決定論的なので、
// 同じ名前・同じ世代なら、だれの端末でも同じいちばんの脳になる (動画の名前の回とも同じ)
export const QUICK_FLAG_CM = 500; // 名前どうし・マイ生物どうしの勝負は 5 m の旗まで (名前の回の動画と同じ)
const grown = new Map(), growing = new Set();
/** → Promise<{ c, layout, best: { gen, value, g }, gen }>。onProgress(できた世代, 全部) */
export function growName(name, gen, onProgress) {
  const c = creatureFromName(name);
  if (!c) return Promise.reject(new Error('bad name'));
  const key = `${c.key}@${gen}`, layout = brainLayout(c.bp, NAME_SETTINGS);
  if (grown.has(key)) return Promise.resolve(grown.get(key));
  // マイ生物に、ちょうどこの世代まで育てた同じ名前があれば、それを使う (やり直しても同じになるので)
  const m = store.listRuns().find(r => r.nameKey === c.key && r.nm && r.gen === gen);
  const d = m && store.loadRun(m.id);
  if (d && d.nm && d.nm.best) {
    const r = { c, layout, gen, best: { gen: d.nm.best.gen, value: d.nm.best.dist, g: store.b64ToF32(d.nm.best.g) } };
    grown.set(key, r);
    return Promise.resolve(r);
  }
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    const job = { w, reject };
    growing.add(job);
    let best = null;
    w.onmessage = ev => {
      if (ev.data.type !== 'gen') return;
      const s = ev.data.s, dist = s.ch ? s.ch.dist : s.champ.distance;
      if (!best || dist > best.value) best = { gen: s.gen, value: dist, g: s.champ.genome };
      if (onProgress) onProgress(s.gen, gen);
      if (s.gen >= gen) { w.terminate(); growing.delete(job); const r = { c, layout, gen, best }; grown.set(key, r); resolve(r); }
    };
    w.onerror = e => { w.terminate(); growing.delete(job); reject(e); };
    w.postMessage({ type: 'init', blueprint: c.bp, settings: NAME_SETTINGS, opts: { seed: c.evoSeed, challenge: MEASURE_CM } });
    w.postMessage({ type: 'until', gen });
    w.postMessage({ type: 'mode', mode: 'fast' });
  });
}
/** 育てている途中のものをやめる (勝負の画面を離れたとき) */
export function stopGrowing() {
  for (const j of growing) { j.w.terminate(); j.reject(new Error('stopped')); }
  growing.clear();
}

// ─── 勝負のレーン ───
/** racers: [{ bp, settings, g, label, name, hue, you? }]・goalCm: 旗・env: 世界 → { lanes, all (順位順), you, D } */
export function raceLanes(racers, goalCm, env) {
  const lanes = [], all = [];
  for (const r of racers) {
    const L = brainLayout(r.bp, { ...DEFAULT_SETTINGS, ...r.settings, terrain: env.terrain });
    const res = runToFlag(r.bp, L, r.g, env, goalCm, env.evalSeconds);
    lanes.push({ bp: r.bp, layout: L, genome: r.g, env, label: r.label, hue: r.hue, tint: r.hue, flagCm: goalCm, flagLabel: `${goalCm / 100} m`,
      score: u => (res.cross != null && u.t / FPS >= res.cross ? `🏁 ${res.cross.toFixed(2)} s` : fmtM(nose(u))) }); // 時間は上の「残り」に
    all.push({ ...r, layout: L, cross: res.cross, dist: res.dist, broken: res.broken });
  }
  return { lanes, all: all.slice().sort(byFinish), you: all.find(a => a.you) || null, D: goalCm, env };
}

// ─── 勝負の画像 (縦長 1080×1350): レーン (2体なら大きく、Race Day の顔ぶれなら6体まで) と結果 ───
/** o: { race: raceLanes の結果, title?: 上の大きな1行 (ふだんは「A vs B」), head: 大きな1行, sub: 小さな1行, foot: 下の呼びかけ } → File */
export async function raceCard({ race, title, head, sub, foot }) {
  const W = 1080, H = 1350, FONT = '"DotGothic16", monospace';
  const top = race.all.slice(0, 6), n = top.length, names = race.all.slice(0, 2).map(r => r.name);
  const ttl = title || `${names[0] || ''}  vs  ${names[1] || ''}`;
  try { await document.fonts.load(`64px ${FONT}`, `${top.map(r => r.name).join('')}${ttl}${head}${sub}${foot}0123456789.mvs🏁`); } catch { /* 字が届かなくても描く */ }
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const X = cv.getContext('2d'); X.imageSmoothingEnabled = false;
  X.fillStyle = PAL.n1; X.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 24) for (let x = 0; x < W; x += 24) { X.fillStyle = PAL.n2; X.fillRect(x, y, 6, 6); }
  const text = (s, x, y, size, col, max = W - 80) => { let fs = size; X.font = `${fs}px ${FONT}`; while (X.measureText(s).width > max && fs > 24) { fs -= 4; X.font = `${fs}px ${FONT}`; } X.textAlign = 'center'; X.textBaseline = 'alphabetic'; X.fillStyle = PAL.ink; X.fillText(s, x + fs / 16, y + fs / 16); X.fillStyle = col; X.fillText(s, x, y); };
  text('SOFTEVO', W / 2, 100, 48, PAL.t3);
  text(ttl, W / 2, 210, 96, PAL.g2);
  // レーン: みんなを同じ時刻 (いちばん先にゴールした体の到着の少し前) で、同じ縮尺・同じ範囲 (スタートから旗まで) に。
  // だから、どれだけ差がついたかが、そのまま見える
  const tShow = Math.min(...top.map(r => (r.cross != null ? r.cross : race.env.evalSeconds))) * 0.85;
  const sims = top.map(r => {
    const cr = new Creature(r.bp, r.layout, r.g, race.env);
    let n0 = -Infinity; for (let k = 0; k < cr.n; k++) n0 = Math.max(n0, cr.x[k]);
    for (let k = 0; k < Math.round(tShow * FPS) && !cr.broken; k++) cr.step();
    let x0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let k = 0; k < cr.n; k++) { x0 = Math.min(x0, cr.x[k]); x1 = Math.max(x1, cr.x[k]); y1 = Math.max(y1, cr.y[k]); }
    return { r, cr, n0, x0, x1, y1 };
  });
  const relLo = Math.min(-30, ...sims.map(q => q.x0 - q.n0)) - 30, relHi = Math.max(race.D + 60, ...sims.map(q => q.x1 - q.n0)) + 30;
  const k = n > 2 ? 2 : 3, lw = W / k, gap = n > 2 ? 12 : 50, Y0 = 262, Y1 = 1040;
  const sh = n > 2 ? Math.floor((Y1 - Y0 - gap * (n - 1)) / n) : 330, lh = Math.round(sh / k);
  const zoom = Math.min(lw / (relHi - relLo), (lh * 0.58) / Math.max(40, ...sims.map(q => q.y1)));
  const fs = n > 2 ? 30 : 40;
  sims.forEach(({ r, cr, n0, x0, x1 }, i) => {
    const lo = document.createElement('canvas'); lo.width = lw; lo.height = lh;
    const L = lo.getContext('2d'); L.imageSmoothingEnabled = false;
    const cam = new Camera(); cam.zoom = zoom; cam.x = n0 + (relLo + relHi) / 2;
    cam.y = groundY(race.env.terrain, (x0 + x1) / 2) + (lh * 0.24) / zoom;
    // 旗: 2体なら世界の旗。6体のときはレーンが低いので、旗はこの画像に描く (上が切れないように)
    drawWorld(L, cam, lw, lh, race.env.terrain, { startX: n0, record: n > 2 ? null : { x: n0 + race.D, label: `${race.D / 100} m` } });
    const y = n > 2 ? Y0 + i * (sh + gap) : 270 + i * 380;
    X.fillStyle = PAL.ink; X.fillRect(0, y, W, sh + 12);
    X.drawImage(lo, 0, y + 6, W, lh * k);
    X.save(); X.translate(0, y + 6); X.beginPath(); X.rect(0, 0, W, lh * k); X.clip(); X.imageSmoothingEnabled = true;
    drawBody(X, cr, Object.assign(new Camera(), { zoom: cam.zoom * k, x: cam.x, y: cam.y }), W, lh * k, { tint: r.hue != null ? hueColor(r.hue, 2) : undefined });
    X.restore(); X.imageSmoothingEnabled = false;
    if (n > 2) {
      const fx = Math.round(cam.sx(n0 + race.D, lw) * k), gy = Math.round(cam.sy(groundY(race.env.terrain, n0 + race.D), lh) * k);
      X.fillStyle = PAL.g2; X.fillRect(fx - 1, y + 10, 3, gy - 4);
      for (let q = 0; q <= 16; q++) { const len = Math.round(28 * (1 - Math.abs(q - 8) / 8)); if (len > 0) X.fillRect(fx + 2, y + 12 + q, len, 1); }
      X.font = `24px ${FONT}`; X.textAlign = 'right'; X.fillStyle = PAL.ink; X.fillText(`${race.D / 100} m`, fx - 8, y + 34); X.fillStyle = PAL.g2; X.fillText(`${race.D / 100} m`, fx - 10, y + 32);
    }
    const place = i + 1, line = `${place}. ${r.name} · ${r.cross != null ? `${r.cross.toFixed(2)} s` : fmtM(r.dist)}`;
    X.font = `${fs}px ${FONT}`; X.textAlign = 'left'; X.textBaseline = 'alphabetic';
    X.fillStyle = PAL.ink; X.fillText(line, 34, y + fs + 12);
    X.fillStyle = r.you ? '#ff7fd8' : place === 1 ? PAL.g2 : PAL.white; X.fillText(line, 30, y + fs + 8);
  });
  text(head, W / 2, 1100, 68, PAL.white);
  text(sub, W / 2, 1160, 34, PAL.n6);
  X.fillStyle = PAL.t3; X.fillRect(0, 1210, W, 140);
  X.font = `40px ${FONT}`; X.textAlign = 'center'; X.fillStyle = PAL.ink;
  X.fillText(foot, W / 2, 1262);
  X.font = `56px ${FONT}`; X.fillText('softevo.app', W / 2, 1326);
  const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
  return new File([blob], `softevo-${names.join('-vs-').replace(/[^\p{L}\p{N}-]+/gu, '-')}.png`, { type: 'image/png' });
}
