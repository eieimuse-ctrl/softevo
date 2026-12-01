/* =====================================================================
   SoftEvo — app.js
   画面の流れ:  ホーム (名前を打つ) → 名前の生き物 (生まれて進化)   /   ホーム → 設計 → 進化ラボ
   どの生き物も名前を持ち、マイ生物 (localStorage の run) に入る。名前の生き物は run.fromName + 決まった進化の種
   進化ラボ = 劇場 (再生) + 脳 + 推移/歩容/系統/物語/環境
   ===================================================================== */
import { DEFAULT_SETTINGS, PRESETS, TERRAINS, OBJECTIVES, FPS, Creature, brainLayout, validateBlueprint, blueprintStats, formatFitness, rhythmHz, gaitDistance, cloneBlueprint } from './sim.js';
import { Builder } from './builder.js';
import { Theater } from './theater.js';
import { Arena } from './arena.js';
import { Lobby } from './lobby.js';
import { BrainView } from './brainview.js';
import { TimelineChart, GaitChart, CladeChart } from './charts.js';
import { drawThumb } from './world.js';
import { randomBody } from './randbody.js';
import * as store from './store.js';
import { $, $$, el, toast, confirmDialog, infoDialog, askText, fitCanvas, clamp, muscleColor, PAL } from './ui.js';
import { tr, isEn, LANG, setLang, applyStaticText, genLabel } from './i18n.js';
import { ChallengeUI, loadIndex, isOpen, challengeCard, attemptsOf } from './challenge.js';
import { RaceUI, loadRaceIndex, isOpen as raceIsOpen, raceCard } from './race.js';
import { NameUI } from './name.js';
import { normName } from './name-core.js';
import { sizeError, RULES, fasterThan } from './challenge-core.js';
import { initTrack, track } from './track.js';

// ════════════════════════════════════════════════════════════
//  画面切り替え
// ════════════════════════════════════════════════════════════
let screen = 'home';
function show(name) {
  if (screen === 'challenge' && name !== 'challenge') chUI.leave();
  if (screen === 'race' && name !== 'race') raceUI.leave();
  if (screen === 'name' && name !== 'name') nameUI.leave();
  screen = name;
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === `screen-${name}`));
  document.body.dataset.screen = name;
  if (name === 'home') renderHome();
  if (name === 'build') requestAnimationFrame(() => builder.fit());
  if (name === 'arena') arena.enter();
  if (name === 'online') lobby.enter();
  if (name === 'challenge') chUI.enter();
  if (name === 'race') raceUI.enter();
  if (name === 'name') nameUI.enter();
}

// ════════════════════════════════════════════════════════════
//  ホーム
// ════════════════════════════════════════════════════════════
function renderHome() {
  nameUI.renderHome();
  renderHomeRaces();
  renderHomeChallenges();
  const list = $('#run-list');
  list.innerHTML = '';
  const runs = store.listRuns();
  $('#home-empty').classList.toggle('hidden', runs.length > 0);
  for (const meta of runs) {
    const cv = el('canvas', { class: 'thumb' });
    const isName = !!meta.nameKey; // 🧬 名前から生まれた体 / ✏ 自分で設計した (または改造した) 体
    const card = el('article', { class: `run-card${isName ? ' is-name' : ''}` },
      cv,
      el('div', { class: 'run-info' },
        el('h3', {}, meta.name, el('span', { class: 'run-mark', title: isName ? tr('名前から生まれた体', 'Body grown from its name') : tr('自分で設計した体', 'A body designed by hand') }, isName ? '🧬' : '✏')),
        isName ? el('p', { class: 'run-from' }, tr('名前から生まれた体', 'Body grown from its name')) : null,
        meta.race ? el('p', { class: 'run-ch' }, `🏁 Race Day #${+meta.race}${meta.chBest ? ` · ${meta.chBest.cross != null ? `${meta.chBest.cross.toFixed(2)} s` : `${(Math.max(0, meta.chBest.dist) / 100).toFixed(1)} m`}` : ''}`) : null,
        meta.ch ? el('p', { class: 'run-ch' }, `🏁 #${meta.ch}${meta.chBest ? ` · ${meta.chBest.cross != null ? `${meta.chBest.cross.toFixed(2)} s` : `${(Math.max(0, meta.chBest.dist) / 100).toFixed(1)} m`}` : ''}`) : null,
        el('p', {}, isName ? genLabel(meta.gen) : `${genLabel(meta.gen)} · ${TERRAINS[meta.terrain]?.icon || ''} ${OBJECTIVES[meta.objective]?.name || ''}`),
        el('p', { class: 'run-best' }, isName && meta.nm ? tr(`🏆 12秒で ${(Math.max(0, meta.nm.dist) / 100).toFixed(1)} m`, `🏆 ${(Math.max(0, meta.nm.dist) / 100).toFixed(1)} m in 12 s`) : meta.best != null ? `🏆 ${formatFitness(meta.best, meta.objective)}` : '—'),
        el('p', { class: 'run-date' }, new Date(meta.updated).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))),
      el('div', { class: 'run-actions' },
        el('button', { class: 'btn primary', onclick: () => resumeRun(meta.id) }, tr('▶ 続きから', '▶ Continue')), // 名前の生き物は名前の画面で
        el('button', { class: 'btn ghost', title: tr('この体をもとに新しく設計', 'Design a new body based on this one'), onclick: () => editFrom(meta.id) }, tr('✎ 改造', '✎ Edit body')),
        el('button', { class: 'btn ghost icon', title: tr('ファイルに書き出し', 'Export to file'), onclick: () => exportRun(meta.id) }, '⤓'),
        el('button', { class: 'btn ghost icon danger-text', title: tr('削除', 'Delete'), onclick: async () => {
          if (await confirmDialog(tr('削除しますか？', 'Delete?'), tr(`「${meta.name}」の進化の記録をすべて削除します。元に戻せません。`, `This deletes the whole evolution record of "${meta.name}". It can't be undone.`), tr('削除する', 'Delete'), true)) { store.deleteRun(meta.id); renderHome(); }
        } }, '🗑')));
    list.append(card);
    const data = store.loadRun(meta.id);
    requestAnimationFrame(() => data && drawThumb(cv, data.blueprint));
  }
}

function editFrom(id) {
  const d = store.loadRun(id);
  if (!d) return toast(tr('読み込めませんでした', "Couldn't load it"));
  openBuilder(d.blueprint, d.fromName ? d.name : d.name + tr('・改', ' II'), d.settings, d.challenge ? chCtx(d.challenge.id, d.challenge.goal, d.settings, d.challenge.kind) : null);
}

/** ホームの「挑戦」: 公開済みの回を新しい順に。自分が勝った回には印 */
async function renderHomeChallenges() {
  const box = $('#ch-list');
  let list;
  try { list = await loadIndex(); } catch { $('#home-ch').classList.add('hidden'); return; }
  const open = list.filter(c => isOpen(c)).sort((a, b) => b.ep - a.ep);
  $('#home-ch').classList.toggle('hidden', !open.length);
  box.innerHTML = '';
  for (const c of open) {
    const beaten = attemptsOf(c.id).some(m => m.chBest && m.chBest.cross != null && m.chBest.cross < c.record.cross);
    box.append(challengeCard(c, () => openChallenge(c.id), beaten));
  }
}

function exportRun(id) {
  const d = store.loadRun(id);
  if (d) store.downloadJSON({ softevo: 1, ...d }, `softevo-${d.name}.json`);
}

async function importRun() {
  try {
    const d = await store.pickJSONFile();
    if (!d || !d.blueprint || !(d.softevo || d.softevo9 || d.softevo8)) throw new Error(tr('形式が違います', 'Wrong file format'));
    // softevo8 で対戦の特訓をした記録は、対戦がないので読み込めない
    if (d.battle || !OBJECTIVES[d.settings && d.settings.objective]) throw new Error(tr('すもう・つなひきの特訓の記録は SoftEvo では使えません', 'Sumo / tug-of-war training files are not supported in Softevo'));
    d.id = store.uid();
    delete d.softevo; delete d.softevo9; delete d.softevo8;
    store.saveRun(d, metaOf(d));
    toast(tr(`「${d.name}」を読み込みました`, `Loaded "${d.name}"`));
    renderHome();
  } catch (e) { if (e.message !== 'no file') toast(tr('読み込みに失敗しました: ', 'Import failed: ') + e.message); }
}

// ════════════════════════════════════════════════════════════
//  設計画面
// ════════════════════════════════════════════════════════════
let buildSettings = { ...DEFAULT_SETTINGS };
let buildCh = null; // 挑戦の設計なら { id, goal, settings } (設定は動画と同じに固定)。Race Day のレーサーは kind: 'race' (id はレースの番号、goal は距離)
const chCtx = (id, goal, settings, kind = null) => ({ id, goal, settings: { ...settings }, ...(kind ? { kind } : {}) });
const isRace = c => !!(c && c.kind === 'race');
/** 挑戦・レースの呼び名 (日記・バーの文字) */
const ctxName = c => (isRace(c) ? `Race Day #${+c.id}` : `#${c.id}`);
const builder = new Builder($('#build-canvas'), {
  onChange: bp => updateBuildInfo(bp),
  onHint: (msg, warn) => setHint(msg, warn),
});

function setHint(msg, warn, ms = 3200) {
  const h = $('#build-hint');
  h.textContent = msg; h.classList.toggle('warn', !!warn); h.classList.add('show');
  clearTimeout(setHint.t); setHint.t = setTimeout(() => h.classList.remove('show'), ms);
}

const TOOL_HINT = {
  node: tr('空いている所をタップでノード追加。ノードはドラッグで移動', 'Tap empty space to add a node. Drag nodes to move them'),
  bone: tr('ノードからノードへドラッグで「骨」(硬い棒)。空白で離すと新ノードごと伸びる', 'Drag from node to node for a bone (a stiff rod). Release on empty space to grow a new node'),
  muscle: tr('ノードからノードへドラッグで「筋肉」(脳が伸び縮みさせる)。辺をタップで変換', 'Drag from node to node for a muscle (the brain makes it stretch and contract). Tap an edge to convert it'),
  erase: tr('ノードや辺をタップして削除', 'Tap a node or an edge to delete it'),
};

function updateBuildInfo(bp) {
  const s = blueprintStats(bp);
  let err = validateBlueprint(bp);
  const big = buildCh && !err ? sizeError(bp) : null;
  if (big) err = isRace(buildCh) ? tr(`レーサーの体は 2m×2m まで (いまは 幅${Math.round(big.w)}cm × 高さ${Math.round(big.h)}cm)`, `Racer bodies must fit in 2 m × 2 m (now ${Math.round(big.w)} × ${Math.round(big.h)} cm)`)
    : tr(`挑戦の体は 2m×2m まで (いまは 幅${Math.round(big.w)}cm × 高さ${Math.round(big.h)}cm)`, `Challenge bodies must fit in 2 m × 2 m (now ${Math.round(big.w)} × ${Math.round(big.h)} cm)`);
  const L = brainLayout(bp, buildSettings);
  $('#build-stats').innerHTML = `<span>● ${s.nodes}</span><span class="bone">━ ${s.bones}</span><span class="muscle">〰 ${s.muscles}</span>` +
    (s.muscles ? `<span class="brainsz" title="${tr('脳の大きさ', 'Brain size')}">🧠 ${L.sizes.join('→')}</span>` : '');
  const btn = $('#btn-evolve');
  btn.disabled = !!err;
  $('#build-error').textContent = err || '';
}

function openBuilder(bp, name, settings, ch = null) {
  closeLabWorker();
  buildCh = ch;
  buildSettings = { ...DEFAULT_SETTINGS, ...(ch ? ch.settings : settings || {}) };
  $('#build-settings').classList.toggle('hidden', !!ch);
  const banner = $('#build-ch');
  banner.classList.toggle('hidden', !ch);
  if (ch) banner.textContent = isRace(ch)
    ? tr(`🏁 Race Day #${+ch.id} のレーサー: ${ch.goal} m・12秒・平地・進化の設定は動画と同じ・体は 2m×2m まで`, `🏁 Racer for Race Day #${+ch.id}: ${ch.goal} m · 12 s · flat · same evolution settings as the videos · body up to 2 m × 2 m`)
    : tr(`🏁 #${ch.id} に挑戦: 旗 ${ch.goal} m・12秒・進化の設定は動画と同じ・体は 2m×2m まで`, `🏁 Challenge #${ch.id}: ${ch.goal} m flag · 12 s · same evolution settings as the video · body up to 2 m × 2 m`);
  if (!OBJECTIVES[buildSettings.objective]) Object.assign(buildSettings, { objective: DEFAULT_SETTINGS.objective, terrain: DEFAULT_SETTINGS.terrain });
  $('#creature-name').value = name || ''; // 名前はつける人が決める (🎲 でランダムな名前)
  $('#creature-name').classList.remove('need');
  builder.undoStack = []; builder.redoStack = [];
  builder.load(bp || { nodes: [], edges: [] });
  renderBuildSettings();
  show('build');
  setHint(TOOL_HINT[builder.tool]);
}

function renderBuildSettings() {
  const box = $('#build-settings-body');
  box.innerHTML = '';
  const rows = [
    ['population', tr('個体数', 'Population'), 16, 120, 4, v => tr(`${v}体`, `${v}`)],
    ['hidden', tr('脳: 隠れ層1', 'Brain: hidden layer 1'), 4, 24, 1, v => tr(`${v}個`, `${v}`)],
    ['hidden2', tr('脳: 隠れ層2', 'Brain: hidden layer 2'), 0, 16, 1, v => v ? tr(`${v}個`, `${v}`) : tr('なし', 'none')],
    ['evalSeconds', tr('評価時間', 'Trial time'), 5, 30, 1, v => tr(`${v}秒`, `${v} s`)],
  ];
  for (const [key, label, min, max, step, fmt] of rows) box.append(sliderRow(label, buildSettings[key], min, max, step, fmt, v => { buildSettings[key] = v; updateBuildInfo(builder.bp); }));
  box.append(choiceRow(tr('地形', 'Terrain'), TERRAINS, buildSettings.terrain, v => { buildSettings.terrain = v; }));
  box.append(choiceRow(tr('目標', 'Goal'), OBJECTIVES, buildSettings.objective, v => { buildSettings.objective = v; }));
}

function sliderRow(label, value, min, max, step, fmt, onInput) {
  const out = el('output', {}, fmt(value));
  const inp = el('input', { type: 'range', min, max, step, value });
  inp.addEventListener('input', () => { const v = +inp.value; out.textContent = fmt(v); onInput(v); });
  return el('label', { class: 'slider-row' }, el('span', {}, label), inp, out);
}
function choiceRow(label, defs, value, onPick) {
  const wrap = el('div', { class: 'choice-row' }, el('span', {}, label));
  const seg = el('div', { class: 'seg small' });
  for (const [k, d] of Object.entries(defs)) {
    const b = el('button', { class: k === value ? 'active' : '', onclick: () => { $$('button', seg).forEach(x => x.classList.remove('active')); b.classList.add('active'); onPick(k); } }, `${d.icon} ${d.name}`);
    seg.append(b);
  }
  wrap.append(seg);
  return wrap;
}

function initBuilderUI() {
  $$('#tools [data-tool]').forEach(b => b.addEventListener('click', () => {
    $$('#tools [data-tool]').forEach(x => x.classList.toggle('active', x === b));
    builder.tool = b.dataset.tool; builder.pending = -1;
    setHint(TOOL_HINT[builder.tool]);
  }));
  $('#btn-mirror').addEventListener('click', e => { builder.mirror = !builder.mirror; e.currentTarget.classList.toggle('active', builder.mirror); setHint(builder.mirror ? tr('左右対称モード: 中心線をはさんで自動でコピーします', 'Mirror mode: everything is copied across the center line') : tr('左右対称モード OFF', 'Mirror mode OFF')); });
  $('#btn-undo').addEventListener('click', () => builder.undo());
  $('#btn-redo').addEventListener('click', () => builder.redo());
  $('#btn-fit').addEventListener('click', () => builder.fit());
  $('#btn-clear').addEventListener('click', async () => { if (!builder.bp.nodes.length || await confirmDialog(tr('全部消しますか？', 'Clear everything?'), tr('設計中の体をすべて消去します（元に戻すで復元できます）', 'This clears the whole body (you can bring it back with Undo)'), tr('消去', 'Clear'))) builder.clear(); });
  $('#build-home').addEventListener('click', () => show('home'));
  $('#build-dice').addEventListener('click', () => { const i = $('#creature-name'); i.value = store.randomName(); i.classList.remove('need'); });
  $('#creature-name').addEventListener('input', e => e.target.classList.remove('need'));
  $('#btn-preview').addEventListener('click', () => { if (builder.preview) builder.stopPreview(); else if (builder.startPreview(buildSettings)) setHint(tr('ランダムな脳で動かしています。形が崩れないか確認しよう', 'Running with a random brain. Check that the shape holds together')); });
  $('#btn-evolve').addEventListener('click', () => {
    const err = validateBlueprint(builder.bp);
    if (err) return setHint(err, true);
    const name = normName($('#creature-name').value);
    if (!name) { $('#creature-name').classList.add('need'); return setHint(tr('まず名前をつけてね (🎲 でランダムな名前)', 'Give it a name first (🎲 for a random one)'), true); }
    track('e'); // どのリンクから来た人が進化を始めたか (匿名)
    if (buildCh && sizeError(builder.bp)) return setHint($('#build-error').textContent, true);
    const run = newRun(cloneBlueprint(builder.bp), name, buildSettings);
    // 挑戦: 進化の種を記録しておく (blueprint + 種 で、あとから同じ進化をやり直して記録を確かめられる)
    if (buildCh) run.challenge = { ...(isRace(buildCh) ? { kind: 'race' } : {}), id: buildCh.id, goal: buildCh.goal, seed: (Math.random() * 2 ** 31) | 0, best: null, first: null };
    startLab(run);
  });
  const pr = $('#presets');
  // おまかせ: 押すたびに別の体
  pr.append(el('button', { class: 'chip-btn dice', onclick: () => { builder.load(randomBody(), true); setHint(tr('🎲 おまかせの体をつくりました。押すたびに別の体になります', '🎲 Here is a random body. Tap again for a different one')); } }, tr('🎲 おまかせ', '🎲 Random')));
  for (const [k, p] of Object.entries(PRESETS)) {
    pr.append(el('button', { class: 'chip-btn', onclick: () => { builder.load(p.bp, true); setHint(tr(`プリセット「${p.name}」を読み込みました。自由に改造できます`, `Loaded the "${p.name}" preset. Modify it freely`)); } }, `${p.icon} ${p.name}`));
  }
  window.addEventListener('keydown', e => {
    if (screen !== 'build' || e.target.tagName === 'INPUT') return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? builder.redo() : builder.undo(); }
    const map = { 1: 'node', 2: 'bone', 3: 'muscle', 4: 'erase' };
    if (map[e.key]) $(`#tools [data-tool="${map[e.key]}"]`).click();
  });
}

// ════════════════════════════════════════════════════════════
//  実験 (run) データ
// ════════════════════════════════════════════════════════════
function newRun(bp, name, settings) {
  return {
    id: store.uid(), name, blueprint: bp, settings: { ...settings }, created: Date.now(),
    history: [], envChanges: [], journal: [], clades: {}, cladeHist: [],
    best: null, lastRecordGait: null, flags: { milestones: [], sweeps: {}, stall: false, lastGaitGen: -99 },
    genTimes: [], challenge: null, seed: null, fromName: null, nm: null,
  };
}
// 挑戦の記録 (世代・タイム・距離・その世代のチャンピオンの脳)
const packRec = r => r && { gen: r.gen, cross: r.cross, dist: Math.round(r.dist * 10) / 10, g: store.f32ToB64(r.g) };
const unpackRec = r => r && { gen: r.gen, cross: r.cross, dist: r.dist, g: store.b64ToF32(r.g) };
const recMeta = r => r && { gen: r.gen, cross: r.cross, dist: r.dist };

function metaOf(d) {
  const c = d.challenge;
  return { id: d.id, name: d.name, gen: d.gen ?? 0, best: d.best ? d.best.fitness : null, terrain: d.settings.terrain, objective: d.settings.objective,
    nameKey: d.fromName ? d.fromName.key : null, nm: d.nm ? { gen: d.nm.gen, dist: d.nm.best.dist, bgen: d.nm.best.gen } : null,
    ch: c && !isRace(c) ? c.id : null, race: isRace(c) ? c.id : null, // Race Day のレーサーは挑戦の一覧に混ぜない
    chBest: c ? recMeta(c.best) : null, chFirst: c ? recMeta(c.first) : null };
}

function serialize(run) {
  const H = run.history;
  const r1 = v => Math.round(v * 10) / 10;
  const keep = new Set();
  for (const j of run.journal) keep.add(j.gen);
  if (run.best) keep.add(run.best.gen);
  if (H.length) keep.add(H[H.length - 1].gen);
  const withG = H.filter(e => e.g);
  const stride = Math.max(1, Math.ceil(withG.length / 30));
  withG.forEach((e, i) => { if (i % stride === 0) keep.add(e.gen); });
  const genomes = withG.filter(e => keep.has(e.gen)).slice(-70).map(e => ({ gen: e.gen, g: store.f32ToB64(e.g), pg: e.pg ? store.f32ToB64(e.pg) : null, clade: e.clade, env: e.env, dist: e.dist }));
  let ch = run.cladeHist;
  if (ch.length > 500) { const s = ch.length / 500; ch = Array.from({ length: 500 }, (_, i) => ch[Math.floor(i * s)]); }
  return {
    v: 1, id: run.id, name: run.name, blueprint: run.blueprint, settings: run.settings, created: run.created,
    gen: H.length ? H[H.length - 1].gen : 0,
    genBase: H.length ? H[0].gen : 0,
    H: { best: H.map(e => r1(e.best)), median: H.map(e => r1(e.median)), p10: H.map(e => r1(e.p10)), p90: H.map(e => r1(e.p90)), bestEver: H.map(e => r1(e.bestEver)), clade: H.map(e => e.clade) },
    envChanges: run.envChanges, journal: run.journal, clades: run.clades, cladeHist: ch,
    genomes,
    best: run.best ? { gen: run.best.gen, fitness: run.best.fitness, dist: run.best.dist, g: store.f32ToB64(run.best.g) } : null,
    lastRecordGait: run.lastRecordGait, flags: run.flags,
    challenge: run.challenge ? { ...(isRace(run.challenge) ? { kind: 'race' } : {}), id: run.challenge.id, goal: run.challenge.goal, seed: run.challenge.seed, best: packRec(run.challenge.best), first: packRec(run.challenge.first) } : null,
    ...(run.seed != null ? { seed: run.seed } : {}), ...(run.fromName ? { fromName: run.fromName, nm: run.nm } : {}),
  };
}

function deserialize(d) {
  const run = newRun(d.blueprint, d.name, { ...DEFAULT_SETTINGS, ...d.settings });
  Object.assign(run, { id: d.id, created: d.created, envChanges: d.envChanges || [], journal: d.journal || [], clades: d.clades || {}, cladeHist: d.cladeHist || [], lastRecordGait: d.lastRecordGait, flags: { ...run.flags, ...(d.flags || {}) },
    seed: d.seed ?? null, fromName: d.fromName || null, nm: d.nm || null });
  const base = d.genBase || 0;
  // 各世代の環境を復元
  const envAt = g => { let env = null; for (const c of run.envChanges) if (c.gen <= g) env = c.env; return env || envOfSettings(run.settings); };
  const n = d.H ? d.H.best.length : 0;
  for (let i = 0; i < n; i++) {
    run.history.push({ gen: base + i, best: d.H.best[i], median: d.H.median[i], p10: d.H.p10[i], p90: d.H.p90[i], bestEver: d.H.bestEver[i], clade: d.H.clade[i], env: envAt(base + i) });
  }
  for (const gm of d.genomes || []) {
    const e = run.history[gm.gen - base];
    if (e) { e.g = store.b64ToF32(gm.g); e.pg = gm.pg ? store.b64ToF32(gm.pg) : null; e.dist = gm.dist; if (gm.env) e.env = gm.env; }
  }
  if (d.best) run.best = { gen: d.best.gen, fitness: d.best.fitness, dist: d.best.dist, g: store.b64ToF32(d.best.g) };
  if (d.challenge) run.challenge = { ...(isRace(d.challenge) ? { kind: 'race' } : {}), id: d.challenge.id, goal: d.challenge.goal, seed: d.challenge.seed, best: unpackRec(d.challenge.best), first: unpackRec(d.challenge.first) };
  return run;
}

/** 設定 → 環境 */
function envOfSettings(s) {
  return { terrain: s.terrain, objective: s.objective, gravity: s.gravity, friction: s.friction, evalSeconds: s.evalSeconds };
}

function saveCurrent(silent) {
  if (!lab.run || !lab.run.history.length) return;
  const d = serialize(lab.run);
  const ok = store.saveRun(d, metaOf(d));
  lab.lastSaveGen = d.gen;
  if (!silent) toast(ok ? tr('💾 保存しました', '💾 Saved') : tr('保存できませんでした (容量不足)', "Couldn't save (storage is full)"));
}

function resumeRun(id) {
  const d = store.loadRun(id);
  if (!d) return toast(tr('読み込めませんでした', "Couldn't load it"));
  if (d.fromName) return openName({ saved: d }); // 名前の生き物は名前の画面で (同じ見た目・同じ数字)
  startLab(deserialize(d), true);
}

// ════════════════════════════════════════════════════════════
//  進化ラボ
// ════════════════════════════════════════════════════════════
const lab = {
  run: null, worker: null, mode: 'watch', lastRunMode: 'watch', view: 'live',
  shown: null, pinned: null, rate: 0, lastSaveGen: 0,
  dirty: { stats: true, timeline: true, clades: true, journal: true },
  tab: 'timeline',
};

const theater = new Theater($('#theater'), {
  onFinish: () => onReplayFinish(),
  onTapBody: hit => {
    if (!hit) { brainView.select(null); return; }
    const L = lab.run.layout.sizes.length;
    if (hit.muscle != null) brainView.select(L - 1, hit.muscle);
    else if (hit.node != null) brainView.select(0, lab.run.layout.outputs.length + hit.node);
  },
});
const brainView = new BrainView($('#brain'), { onSelect: n => onNeuronSelect(n) });
const timeline = new TimelineChart($('#timeline'), { onPick: g => pinGen(g) });
const gait = new GaitChart($('#gait'));
const cladeChart = new CladeChart($('#clades'), {
  onPick: id => {
    const c = lab.run.clades[id]; if (!c) return;
    const count = lab.run.cladeHist.length ? (lab.run.cladeHist[lab.run.cladeHist.length - 1].c[id] || 0) : 0;
    toast(tr(`系統 ${c.label} — 第${c.born}世代に誕生${c.parent != null && lab.run.clades[c.parent] ? ` (${lab.run.clades[c.parent].label} から分岐)` : ''} · 現在 ${count}体`, `Lineage ${c.label} — born in gen ${c.born}${c.parent != null && lab.run.clades[c.parent] ? ` (branched from ${lab.run.clades[c.parent].label})` : ''} · ${count} alive now`), 3500);
  },
});

function startLab(run, resumed = false) {
  if (lab.worker) lab.worker.terminate();
  run.layout = brainLayout(run.blueprint, run.settings);
  lab.run = run; lab.shown = null; lab.pinned = null; lab.view = 'live';
  lab.lastSaveGen = run.history.length ? run.history[run.history.length - 1].gen : 0;
  run.genTimes = [];
  theater.setRun(run.blueprint, run.layout);
  theater.main = null;
  brainView.setRun(run.layout);
  timeline.run = run; cladeChart.run = run;
  timeline.selected = null;
  onNeuronSelect(null);
  $('#lab-name').textContent = run.name;
  $$('#view-mode button').forEach(b => b.classList.toggle('active', b.dataset.view === 'live'));
  renderEnvPane();
  Object.keys(lab.dirty).forEach(k => { lab.dirty[k] = true; });

  if (!resumed) addJournal(0, '🥚', [`「${run.name}」誕生。ランダムな脳で進化が始まる`, `"${run.name}" is born. Evolution starts from a random brain`], true, 'start');

  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  lab.worker = w;
  w.onmessage = ev => {
    if (ev.data.type === 'gen') onGen(ev.data.s);
    else if (ev.data.type === 'replay') $('#evo-state').textContent = tr(`続きから: 同じ種で第${ev.data.done}/${ev.data.total}世代までやり直し中…`, `Resuming: replaying gen ${ev.data.done}/${ev.data.total} from the seed…`);
    else if (ev.data.type === 'ready' && lab.run && lab.run.challenge) setMode(lab.mode);
    else if (ev.data.type === 'mode' && ev.data.mode === 'pause' && lab.onPaused) { const f = lab.onPaused; lab.onPaused = null; f(); }
  };
  w.onerror = e => { console.error(e); toast(tr('進化エンジンでエラーが発生しました', 'The evolution engine hit an error')); };
  const last = run.history[run.history.length - 1];
  const lastWithG = [...run.history].reverse().find(e => e.g);
  const opts = { seed: (Math.random() * 2 ** 31) | 0 };
  if (run.challenge) {
    opts.seed = run.challenge.seed;
    opts.challenge = run.challenge.goal * 100;
    if (resumed && last) opts.replay = last.gen + 1;
  } else if (run.seed != null) {
    // 名前の生き物: 決まった種でやり直してから続ける (名前の画面・ほかの端末と同じ進化のまま)
    opts.seed = run.seed;
    if (resumed && last) opts.replay = last.gen + 1;
  } else if (resumed && last) {
    opts.startGen = last.gen + 1;
    opts.seedGenome = lastWithG ? lastWithG.g : run.best?.g;
    opts.bestEver = run.best ? run.best.fitness : null;
    const ids = Object.keys(run.clades).map(Number);
    opts.cladeSeq = ids.length ? Math.max(...ids) + 1 : 0;
    const c = run.clades[last.clade];
    if (c) opts.clade = c;
    addJournal(last.gen + 1, '⏯', ['保存した続きから進化を再開', 'Resumed evolution from the saved point'], false, 'resume');
  }
  w.postMessage({ type: 'init', blueprint: run.blueprint, settings: run.settings, opts });
  document.body.classList.toggle('ch-run', !!run.challenge);
  if (run.challenge && !resumed) lab.mode = 'fast'; // 挑戦は結果が早く見たい (観察にも切り替えられる)
  updateChBar();
  setMode(lab.mode);
  show('lab');
  if (resumed && lastWithG) playGen(lastWithG);
  updateStats();
}

function setMode(mode) {
  lab.mode = mode;
  if (mode !== 'pause') lab.lastRunMode = mode;
  $$('#evo-mode button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  lab.worker && lab.worker.postMessage({ type: 'mode', mode });
  $('#evo-state').textContent = { pause: tr('一時停止中', 'Paused'), watch: tr('観察モード: 1世代ずつ再生と同期', 'Watch mode: one generation per replay'), fast: tr('高速モード: 裏で全力で進化中', 'Fast mode: evolving at full speed in the background') }[mode];
}

function onGen(s) {
  const run = lab.run;
  const now = performance.now();
  run.genTimes.push(now); if (run.genTimes.length > 30) run.genTimes.shift();
  const prevBest = run.history.length ? run.history[run.history.length - 1].bestEver : null;
  const e = {
    gen: s.gen, best: s.best, median: s.median, p10: s.p10, p90: s.p90, bestEver: s.bestEver,
    clade: s.champ.clade, g: s.champ.genome, pg: s.champ.parentGenome, top: s.top, env: s.env,
    dist: s.champ.distance, born: s.champ.born, gait: s.champ.gait,
  };
  run.history.push(e);
  if (s.clades) for (const c of s.clades) run.clades[c.id] = c;
  run.cladeHist.push({ g: s.gen, c: s.cladeCounts });
  if (run.cladeHist.length > 1600) run.cladeHist = run.cladeHist.filter((_, i) => i % 2 === 0 || i > 800);
  prune(run);

  // ── 環境の切り替わり (Worker 側で実際に適用された世代で検出) ──
  const envKey = JSON.stringify(s.env);
  const prevEntry = run.history[run.history.length - 2];
  if (prevEntry && JSON.stringify(prevEntry.env) !== envKey) {
    run.best = null;
    run.envChanges.push({ gen: s.gen, env: s.env });
    const env = s.env;
    const T = TERRAINS[env.terrain], O = OBJECTIVES[env.objective];
    const dJa = `${T.icon}${T.name} / ${O.name} / 重力${env.gravity.toFixed(1)}G / 摩擦${env.friction.toFixed(2)} / ${env.evalSeconds}秒`;
    const dEn = `${T.icon}${T.name} / ${O.name} / gravity ${env.gravity.toFixed(1)}G / friction ${env.friction.toFixed(2)} / ${env.evalSeconds} s`;
    addJournal(s.gen, '🌍', [`環境が変わった: ${dJa}。ここから新たな適応が始まる`, `The world changed: ${dEn}. A new adaptation begins`], true, 'env');
  }

  // ── 記録と物語 ──
  const obj = s.env.objective;
  const isNewBest = !run.best || s.best > run.best.fitness;
  if (isNewBest) {
    const old = run.best;
    run.best = { gen: s.gen, fitness: s.best, dist: s.champ.distance, g: s.champ.genome };
    if (old && s.record) {
      const gain = s.best - old.fitness;
      if (gain > Math.max(30, Math.abs(old.fitness) * 0.25)) addJournal(s.gen, '🚀', [`大躍進！ 記録が ${formatFitness(old.fitness, obj)} → ${formatFitness(s.best, obj)} に`, `Big leap! Record ${formatFitness(old.fitness, obj)} → ${formatFitness(s.best, obj)}`], true, 'leap');
      if (run.lastRecordGait && s.gen - run.flags.lastGaitGen > 10 && gaitDistance(s.champ.gait, run.lastRecordGait) > 0.22) {
        addJournal(s.gen, '🎼', ['新しい動き方を発見！ 筋肉の使い方のパターンががらりと変わった', 'A new way to move! The muscle pattern changed completely'], true, 'gait');
        run.flags.lastGaitGen = s.gen;
      }
    }
    run.lastRecordGait = s.champ.gait;
    run.flags.stall = false;
    checkMilestones(s.gen, s.best, obj);
  }
  if (s.newClade) addJournal(s.gen, '🌿', [`新系統「${s.newClade.label}」誕生 — 記録を大きく塗り替えた個体が祖となる`, `New lineage "${s.newClade.label}" — founded by a big record-breaker`], false, 'clade');
  const total = Object.values(s.cladeCounts).reduce((a, b) => a + b, 0);
  for (const [id, n] of Object.entries(s.cladeCounts)) {
    if (n / total >= 0.8 && !run.flags.sweeps[id] && s.gen > 0 && run.clades[id] && run.clades[id].born > 0) {
      run.flags.sweeps[id] = true;
      addJournal(s.gen, '👑', [`系統「${run.clades[id].label}」が集団の${Math.round(n / total * 100)}%を占めた (${s.gen - run.clades[id].born}世代で制覇)`, `Lineage "${run.clades[id].label}" now makes up ${Math.round(n / total * 100)}% of the population (took ${s.gen - run.clades[id].born} gens)`], false, 'sweep');
    }
  }
  if (s.boost > 1.01 && !run.flags.stall) {
    run.flags.stall = true;
    addJournal(s.gen, '😴', [`${s.stall}世代のあいだ記録が停滞。変異を強めて打開を図る`, `No new record for ${s.stall} gens. Turning up mutation to break out`], false, 'stall');
  }

  if (run.challenge && s.ch) trackChallenge(run, s);

  Object.keys(lab.dirty).forEach(k => { lab.dirty[k] = true; });
  // 最新表示なら、何も再生していなければすぐ再生
  if (lab.view === 'live' && (!theater.main || lab.waiting)) { lab.waiting = false; playGen(e); }
  if (s.gen - lab.lastSaveGen >= 25) saveCurrent(true);
}

// ─── 挑戦: 毎世代のチャンピオンの旗までのタイム ───
function trackChallenge(run, s) {
  const c = run.challenge, r = { gen: s.gen, cross: s.ch.cross, dist: s.ch.dist, g: s.champ.genome };
  if (s.gen > RULES.maxGen) { // 記録に数えるのはここまで (進化はそのまま続けて見られる)
    if (!c.capped) {
      c.capped = true;
      addJournal(s.gen, '🔒', isRace(c) ? [`レーサーの記録は第${RULES.maxGen}世代までで確定 (ここからの進化は記録に入らない)`, `Racer record is final at gen ${RULES.maxGen} (evolution from here doesn't count)`]
        : [`挑戦の記録は第${RULES.maxGen}世代までで確定 (ここからの進化は記録に入らない)`, `Challenge record is final at gen ${RULES.maxGen} (evolution from here doesn't count)`], true, 'cap');
      updateChBar();
    }
    return;
  }
  if (s.ch.broken) return;
  if (r.cross != null && !c.first) {
    c.first = r;
    addJournal(s.gen, '🏁', [`${genLabel(s.gen)}ではじめて ${c.goal} m の旗に届いた (${r.cross.toFixed(2)} 秒)`, `First to reach the ${c.goal} m flag in gen ${s.gen} (${r.cross.toFixed(2)} s)`], true, 'flag');
  }
  if (!c.best || fasterThan(r, c.best)) {
    const target = lab.chTarget;
    const beatNow = r.cross != null && target && r.cross < target.cross && !(c.best && c.best.cross != null && c.best.cross < target.cross);
    c.best = r;
    if (beatNow) addJournal(s.gen, '⚡', isRace(c) ? [`${ctxName(c)} の勝者より速い！ ${r.cross.toFixed(2)} 秒 (勝者は ${target.cross.toFixed(2)} 秒)`, `Faster than the ${ctxName(c)} winner! ${r.cross.toFixed(2)} s (winner: ${target.cross.toFixed(2)} s)`]
      : [`#${c.id} より速い！ ${r.cross.toFixed(2)} 秒 (動画は ${target.cross.toFixed(2)} 秒)`, `Faster than #${c.id}! ${r.cross.toFixed(2)} s (video: ${target.cross.toFixed(2)} s)`], true, 'beat');
  }
  updateChBar();
}
/** ラボの上の「挑戦のバー」: 目標と自分の記録・勝負・送る */
function updateChBar() {
  const bar = $('#ch-bar'), run = lab.run;
  const c = run && run.challenge;
  bar.classList.toggle('hidden', !c);
  if (!c) return;
  const t = lab.chTarget, tk = `${c.kind || 'ch'}:${c.id}`;
  if (!t || t.key !== tk) {
    lab.chTarget = { key: tk, id: c.id, cross: null };
    if (isRace(c)) loadRaceIndex().then(list => { const m = list.find(x => x.id === c.id); if (m && m.winner && lab.run === run) { lab.chTarget = { key: tk, id: c.id, cross: m.winner.cross, next: m.next }; updateChBar(); } }).catch(() => {});
    else loadIndex().then(list => { const m = list.find(x => x.id === c.id); if (m && lab.run === run) { lab.chTarget = { key: tk, id: c.id, cross: m.record.cross, gen: m.record.gen }; updateChBar(); } }).catch(() => {});
  }
  const T = lab.chTarget;
  const fmt = r => (r.cross != null ? `${r.cross.toFixed(2)} s` : `${(Math.max(0, r.dist) / 100).toFixed(1)} m`);
  bar.innerHTML = '';
  if (isRace(c)) { // Race Day のレーサー: 勝者のタイムが目標。勝負 = 顔ぶれと並べて走る / エントリー = 次の Race Day へ
    const nx = T.next ? +T.next : +c.id + 1;
    bar.append(
      el('div', { class: 'chb-text' },
        el('b', {}, `🏁 ${ctxName(c)}`, el('span', { class: 'dim' }, T.cross != null ? tr(` · ${c.goal} m・勝者は ${T.cross.toFixed(2)} 秒`, ` · ${c.goal} m · winner ${T.cross.toFixed(2)} s`) : ` · ${c.goal} m`)),
        el('small', {}, (c.best ? `⚡ ${fmt(c.best)} (${genLabel(c.best.gen)})` : tr('進化中…', 'Evolving…'))
          + (c.capped ? tr(` · 🔒 第${RULES.maxGen}世代で確定`, ` · 🔒 final at gen ${RULES.maxGen}`) : ''))),
      el('div', { class: 'chb-btns' },
        el('button', { class: 'btn ghost small', onclick: () => goChallenge({}) }, tr('🏆 レース', '🏆 Race page')),
        el('button', { class: 'btn ghost small', disabled: !c.best, onclick: () => goChallenge({ race: run.id }) }, tr('🏁 勝負', '🏁 Race')),
        el('button', { class: 'btn gold small', disabled: !(c.best && c.best.cross != null), onclick: () => goChallenge({ enter: run.id }) }, tr(`📥 #${nx} に出る`, `📥 Enter #${nx}`))));
    return;
  }
  bar.append(
    el('div', { class: 'chb-text' },
      el('b', {}, tr(`🏁 #${c.id} に挑戦`, `🏁 Beat #${c.id}`), el('span', { class: 'dim' }, T.cross != null ? tr(` · ${c.goal} m を ${T.cross.toFixed(2)} 秒より速く`, ` · ${c.goal} m faster than ${T.cross.toFixed(2)} s`) : ` · ${c.goal} m`)),
      el('small', {}, (c.best ? `⚡ ${fmt(c.best)} (${genLabel(c.best.gen)})${c.first ? tr(` · 🧬 はじめて旗: ${genLabel(c.first.gen)}`, ` · 🧬 first flag: gen ${c.first.gen}`) : ''}` : tr('進化中…', 'Evolving…'))
        + (c.capped ? tr(` · 🔒 第${RULES.maxGen}世代で確定`, ` · 🔒 final at gen ${RULES.maxGen}`) : ''))),
    el('div', { class: 'chb-btns' },
      el('button', { class: 'btn ghost small', onclick: () => goChallenge({}) }, tr('🏆 順位', '🏆 Board')),
      el('button', { class: 'btn ghost small', disabled: !c.best, onclick: () => goChallenge({ race: run.id }) }, tr('🏁 勝負', '🏁 Race')),
      el('button', { class: 'btn gold small', disabled: !c.best, onclick: () => goChallenge({ send: run.id }) }, tr('📤 送る', '📤 Send'))));
}
/** ラボから挑戦の画面へ (進化は一時停止して、戻ったら再開) */
async function goChallenge(opts) {
  const run = lab.run;
  lab.resumeMode = lab.mode === 'pause' ? lab.lastRunMode : lab.mode;
  // 止めてから、計算中だった世代の結果まで受け取って保存する (勝負・送信は保存した記録を使うので、バーの表示とずれない)
  await pauseLab();
  if (lab.run !== run) return;
  saveCurrent(true);
  if (isRace(run.challenge)) { raceUI.open(run.challenge.id, { ...opts, fromLab: run.id }); show('race'); return; }
  chUI.open(run.challenge.id, { ...opts, fromLab: run.id });
  show('challenge');
}
/** 進化を一時停止し、Worker が止まったと返すまで待つ (返事がなくても 1.5 秒で進む) */
function pauseLab() {
  setMode('pause');
  if (!lab.worker) return Promise.resolve();
  return new Promise(resolve => {
    const t = setTimeout(() => { lab.onPaused = null; resolve(); }, 1500);
    lab.onPaused = () => { clearTimeout(t); resolve(); };
  });
}

function checkMilestones(gen, best, obj) {
  const run = lab.run, f = run.flags;
  const th = obj === 'jump' ? [10, 20, 30, 50, 75, 100, 150, 200, 300] : [0.5, 1, 2, 3, 5, 10, 15, 20, 30, 50, 75, 100].map(v => v * 100);
  const unit = v => obj === 'jump' ? `${v}cm` : obj === 'efficiency' ? `${v / 100}pt` : `${v / 100}m`;
  for (const t of th) {
    const key = `${obj}:${t}`;
    if (best >= t && !f.milestones.includes(key)) {
      f.milestones.push(key);
      if (t === th[0] && obj !== 'jump') addJournal(gen, '👣', [`はじめて意味のある前進 (${unit(t)})`, `First real progress (${unit(t)})`], true, 'first');
      else addJournal(gen, '🏁', [`${unit(t)} の壁を突破`, `Broke the ${unit(t)} barrier`], true, 'milestone');
    }
  }
}

function prune(run) {
  const H = run.history, n = H.length;
  const keepJ = new Set(run.journal.map(j => j.gen));
  const i = n - 301;
  if (i >= 0) { const e = H[i]; if (e.g && !(e.gen % 10 === 0 || keepJ.has(e.gen) || (run.best && run.best.gen === e.gen))) { e.g = null; e.pg = null; } e.gait = null; }
  const k = n - 25; if (k >= 0) H[k].top = null;
}

// 物語は日本語と英語の両方を保存しておく (あとで言語を切り替えても読める)
function addJournal(gen, icon, text, major, type) {
  const [ja, en] = Array.isArray(text) ? text : [text, text];
  const j = { gen, icon, text: ja, en, major, type, t: Date.now() };
  lab.run.journal.push(j);
  lab.dirty.journal = true;
  if (screen === 'lab' && type !== 'start' && type !== 'resume') flashEvent(icon, journalText(j));
}
const journalText = j => (isEn && j.en ? j.en : j.text);

function flashEvent(icon, text) {
  const box = $('#event-feed');
  const item = el('div', { class: 'event-pop' }, el('span', { class: 'ev-icon' }, icon), el('span', {}, text));
  box.prepend(item);
  while (box.children.length > 3) box.lastChild.remove();
  setTimeout(() => item.classList.add('out'), 4200);
  setTimeout(() => item.remove(), 5000);
}

// ─── 再生 ───
function entryAt(gen) { const H = lab.run.history; if (!H.length) return null; return H[gen - H[0].gen] || null; }
function nearestWithGenome(gen) {
  const H = lab.run.history; if (!H.length) return null;
  let bestE = null, bd = Infinity;
  for (const e of H) if (e.g) { const d = Math.abs(e.gen - gen); if (d < bd) { bd = d; bestE = e; } }
  return bestE;
}

function recordFlag(env) {
  const b = lab.run.best;
  if (!b || env.objective === 'jump' || b.dist == null || b.dist < 30) return null;
  return { x: b.dist, label: tr(`最高記録 ${(b.dist / 100).toFixed(2)}m (第${b.gen}世代)`, `Best ${(b.dist / 100).toFixed(2)}m (gen ${b.gen})`) };
}

function playGen(e) {
  if (!e || !e.g) return;
  lab.shown = e;
  const run = lab.run;
  const ghosts = (e.top || []).map(t => ({ genome: t.genome, hue: run.clades[t.clade] ? run.clades[t.clade].hue : 200 }));
  theater.play({ kind: 'single', gen: e.gen, genome: e.g, env: e.env, ghosts, record: recordFlag(e.env) });
  brainView.setGenomes(e.g, e.pg);
  if (lab.mode === 'watch' && lab.view === 'live') lab.worker.postMessage({ type: 'grant' });
  updateCaption();
  updateBrainNote();
  $('#th-result').classList.remove('show');
}

function playParade() {
  const run = lab.run, H = run.history;
  const cands = H.filter(e => e.g);
  if (cands.length < 2) { toast(tr('パレードにはもう少し世代が必要です', 'A parade needs a few more generations')); setView('live'); return; }
  // 節目: 最初、物語に残った世代、最新 から最大5つ
  const js = new Set(run.journal.filter(j => j.major).map(j => j.gen));
  let picks = [cands[0]];
  const mids = cands.filter(e => js.has(e.gen) && e !== cands[0] && e !== cands[cands.length - 1]);
  const want = 3;
  for (let k = 1; k <= want && mids.length; k++) picks.push(mids[Math.floor(k * mids.length / (want + 1))]);
  if (mids.length < want) {
    for (let k = 1; k <= want - mids.length; k++) picks.push(cands[Math.floor(k * cands.length / (want - mids.length + 1))]);
  }
  picks.push(cands[cands.length - 1]);
  picks = [...new Map(picks.map(p => [p.gen, p])).values()].sort((a, b) => a.gen - b.gen);
  const env = picks[picks.length - 1].env;
  theater.play({
    kind: 'lanes', map: true,
    lanes: picks.map(p => ({
      gen: p.gen, genome: p.g, env, label: genLabel(p.gen), hue: run.clades[p.clade] ? run.clades[p.clade].hue : 200,
    })),
  });
  lab.shown = picks[picks.length - 1];
  brainView.setGenomes(lab.shown.g, lab.shown.pg);
  updateCaption();
  updateBrainNote();
}

function onReplayFinish() {
  const run = lab.run, H = run.history;
  if (lab.view === 'live') {
    const latest = H[H.length - 1];
    if (latest && lab.shown && latest.gen !== lab.shown.gen) playGen(latest);
    else if (lab.mode === 'watch') { lab.waiting = true; showResult(true); }
    else playGen(lab.shown);
  } else if (lab.view === 'pinned') playGen(lab.shown);
  else playParade();
}

function showResult(waiting) {
  const box = $('#th-result');
  box.innerHTML = waiting ? tr('次の世代を計算中…', 'Computing the next generation…') : '';
  box.classList.toggle('show', !!waiting);
}

function pinGen(gen) {
  const e = nearestWithGenome(gen);
  if (!e) return;
  setView('pinned', false);
  lab.pinned = e.gen;
  timeline.selected = e.gen;
  lab.dirty.timeline = true;
  playGen(e);
}

function setView(v, play = true) {
  lab.view = v;
  $$('#view-mode button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  if (v !== 'pinned') { timeline.selected = null; lab.dirty.timeline = true; }
  if (!play) return;
  const H = lab.run.history;
  if (v === 'live' && H.length) playGen(H[H.length - 1]);
  if (v === 'pinned') pinGen(lab.pinned ?? (lab.shown ? lab.shown.gen : 0));
  if (v === 'parade') playParade();
}

function updateCaption() {
  const e = lab.shown, run = lab.run;
  if (!e) return;
  let title;
  if (lab.view === 'parade') title = tr('進化のパレード — 節目の世代が同時に走る', 'Evolution parade — milestone generations run together');
  else title = tr(`第${e.gen}世代のチャンピオン${lab.view === 'pinned' ? ' (選択中)' : ''}`, `Gen ${e.gen} champion${lab.view === 'pinned' ? ' (picked)' : ''}`);
  $('#th-title').textContent = title;
  const c = run.clades[e.clade];
  const chip = $('#th-chip');
  if (c && lab.view !== 'parade') {
    chip.textContent = tr(`系統 ${c.label}`, `Lineage ${c.label}`);
    chip.style.setProperty('--h', c.hue);
    chip.classList.remove('hidden');
  } else chip.classList.add('hidden');
  const age = e.born != null && lab.view !== 'parade' ? (e.born === e.gen ? tr('今世代に誕生', 'Born this generation') : tr(`第${e.born}世代生まれ・${e.gen - e.born}世代生存`, `Born in gen ${e.born} · survived ${e.gen - e.born} gens`)) : '';
  $('#th-sub').textContent = age;
  updateLatestBtn();
}

function updateLatestBtn() {
  const H = lab.run.history, btn = $('#th-latest');
  const latest = H[H.length - 1];
  const behind = latest && lab.shown && latest.gen - lab.shown.gen;
  btn.classList.toggle('hidden', !(behind > 0) || lab.view === 'parade');
  if (behind > 0) btn.textContent = lab.view === 'live' ? tr(`⏭ 最新の第${latest.gen}世代を見る`, `⏭ Watch the latest, gen ${latest.gen}`) : tr(`⏭ 最新 (第${latest.gen}世代) に戻る`, `⏭ Back to the latest (gen ${latest.gen})`);
}

function updateBrainNote() {
  const e = lab.shown; if (!e) return;
  const L = lab.run.layout;
  let syn = 0; for (let l = 1; l < L.sizes.length; l++) syn += L.sizes[l - 1] * L.sizes[l];
  $('#brain-sub').textContent = tr(`ニューロン ${L.sizes.reduce((a, b) => a + b, 0)} · シナプス ${syn} · リズム ${rhythmHz(e.g).toFixed(2)}Hz`, `${L.sizes.reduce((a, b) => a + b, 0)} neurons · ${syn} synapses · rhythm ${rhythmHz(e.g).toFixed(2)}Hz`);
  const note = $('#brain-note');
  if (brainView.mode === 'mutation') {
    const st = brainView.mutationStats();
    note.innerHTML = st ? (st.n ? tr(`<b style="color:#ff5fd2">親から ${st.n} 箇所</b>の遺伝子が変化 (変異+交叉, 平均 ±${st.mean.toFixed(2)})。<span style="color:#ff5fd2">ピンク</span>=強まった / <span style="color:#b47bff">紫</span>=弱まった`, `<b style="color:#ff5fd2">${st.n} genes changed</b> from the parent (mutation + crossover, avg ±${st.mean.toFixed(2)}). <span style="color:#ff5fd2">Pink</span> = stronger / <span style="color:#b47bff">purple</span> = weaker`) : tr('親と遺伝子は同一 (交叉のみ)', 'Same genes as the parent (crossover only)'))
      : tr('この個体は前世代から<b>そのまま生き残った</b>エリートです。変異はありません。', 'This one is an elite that <b>survived unchanged</b> from the previous generation. No mutation.');
  } else if (brainView.mode === 'weights') {
    note.innerHTML = tr('進化で獲得した結合の強さ。<span class="pos">橙</span>=興奮性 / <span class="neg">青</span>=抑制性。太いほど強い結合', 'Connection strengths found by evolution. <span class="pos">Orange</span> = excitatory / <span class="neg">blue</span> = inhibitory. Thicker = stronger');
  } else {
    note.innerHTML = tr('いま流れている信号 (重み×活性)。光の粒は強い信号。ニューロンや体の筋肉を<b>タップ</b>すると対応関係が見えます', 'Signals flowing right now (weight × activation). Bright dots are strong signals. <b>Tap</b> a neuron or a muscle on the body to see what connects to what');
  }
}

// ─── ニューロン カード ───
function onNeuronSelect(n) {
  const card = $('#neuron-card');
  theater.highlight = n ? brainView.bodyTargets(n) : null;
  if (!n || !lab.shown) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const d = brainView.describe(n, theater.main ? theater.main.brain.acts : null);
  $('#nc-title').textContent = d.title;
  $('#nc-title').style.color = d.color || '';
  $('#nc-desc').textContent = d.desc;
  const links = [];
  const fmtL = arr => arr.map(x => `<span class="${x.w >= 0 ? 'pos' : 'neg'}">${x.name} ${x.w >= 0 ? '+' : ''}${x.w.toFixed(2)}</span>`).join(' ');
  if (d.links.in.length) links.push(`<div><small>${tr('主な入力', 'Main inputs')}</small> ${fmtL(d.links.in)}</div>`);
  if (d.links.out.length) links.push(`<div><small>${tr('主な出力先', 'Main outputs')}</small> ${fmtL(d.links.out)}</div>`);
  $('#nc-links').innerHTML = links.join('');
  updateKnockUI();
}

function updateKnockUI() {
  const n = brainView.sel;
  const btn = $('#nc-knock');
  if (n) {
    const k = theater.knock[n.l][n.i];
    btn.textContent = k ? tr('✚ 復活させる', '✚ Revive') : tr('🔪 ノックアウト', '🔪 Knock out');
    btn.classList.toggle('active', !!k);
  }
  const cnt = theater.knockCount();
  const badge = $('#knock-badge');
  badge.classList.toggle('hidden', cnt === 0);
  $('span', badge).textContent = tr(`🔪 手術中: ${cnt}個停止`, `🔪 Surgery: ${cnt} off`);
}

function drawSpark() {
  const n = brainView.sel; if (!n || !theater.actHist) return;
  const cv = $('#nc-spark');
  const { ctx, w, h } = fitCanvas(cv, { px: 2 });
  ctx.fillStyle = PAL.ink; ctx.fillRect(0, 0, w, h);
  const row = theater.actHist[n.l][n.i], HIST = row.length, cnt = theater.filled, head = theater.head;
  ctx.strokeStyle = PAL.n3; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  const isTouch = n.l === 0 && lab.run.layout.inputs[n.i].group === 'touch';
  ctx.strokeStyle = n.l === lab.run.layout.sizes.length - 1 ? muscleColor(n.i, 2) : PAL.g2; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let k = 0; k < cnt; k++) {
    const v = row[(head - cnt + k + HIST) % HIST];
    const x = (HIST - cnt + k) / HIST * w, y = isTouch ? h - 3 - v * (h - 6) : h / 2 - clamp(v, -1, 1) * (h / 2 - 2);
    if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.stroke();
  const cur = theater.main ? theater.main.brain.acts[n.l][n.i] : 0;
  $('#nc-val').textContent = cur.toFixed(2);
}

// ─── 環境パネル ───
let envTimer = null;
function renderEnvPane() {
  const run = lab.run, s = run.settings, pane = $('#env-pane');
  pane.innerHTML = '';
  if (isRace(run.challenge)) {
    pane.append(el('p', { class: 'pane-note' }, tr(
      `🏁 ${ctxName(run.challenge)} のレーサーなので、環境と進化の設定は動画と同じに固定しています (平地・重力 ${s.gravity.toFixed(1)}G・摩擦 ${s.friction.toFixed(2)}・${s.evalSeconds}秒・${s.population}体・脳 ${run.layout.sizes.join('→')}・変異 ${Math.round(s.mutationRate * 100)}% / ${s.mutationSize})。体と進化の種から同じ進化をやり直して、記録を確かめられます。記録に数えるのは第${RULES.maxGen}世代までです。`,
      `🏁 This is a racer for ${ctxName(run.challenge)}, so the world and the evolution settings are fixed to match the videos (flat · gravity ${s.gravity.toFixed(1)}G · friction ${s.friction.toFixed(2)} · ${s.evalSeconds} s · ${s.population} per generation · brain ${run.layout.sizes.join('→')} · mutation ${Math.round(s.mutationRate * 100)}% / ${s.mutationSize}). Anyone can redo the same evolution from your body and seed to check your record. Records count up to gen ${RULES.maxGen}.`)));
    return;
  }
  if (run.challenge) {
    pane.append(el('p', { class: 'pane-note' }, tr(
      `🏁 #${run.challenge.id} の挑戦なので、環境と進化の設定は動画と同じに固定しています (${TERRAINS[s.terrain] ? TERRAINS[s.terrain].name : s.terrain}・重力 ${s.gravity.toFixed(1)}G・摩擦 ${s.friction.toFixed(2)}・${s.evalSeconds}秒・${s.population}体・脳 ${run.layout.sizes.join('→')}・変異 ${Math.round(s.mutationRate * 100)}% / ${s.mutationSize})。条件を変えずに進化させるので、体と進化の種から同じ進化をやり直して記録を確かめられます。記録に数えるのは第${RULES.maxGen}世代までです。`,
      `🏁 This is a challenge for #${run.challenge.id}, so the world and the evolution settings are fixed to match the video (${(TERRAINS[s.terrain] ? TERRAINS[s.terrain].name : s.terrain).toLowerCase()} · gravity ${s.gravity.toFixed(1)}G · friction ${s.friction.toFixed(2)} · ${s.evalSeconds} s · ${s.population} per generation · brain ${run.layout.sizes.join('→')} · mutation ${Math.round(s.mutationRate * 100)}% / ${s.mutationSize}). Because nothing changes mid-run, anyone can redo the same evolution from your body and seed to check your record. Records count up to gen ${RULES.maxGen}.`)));
    return;
  }
  pane.append(el('p', { class: 'pane-note' }, tr('環境を変えると、次の世代から新しい条件で評価されます。生物がどう「適応」していくか観察してみよう。', 'Change the world and the next generations are tested under the new conditions. Watch how the creature adapts.')));
  pane.append(choiceRow(tr('地形', 'Terrain'), TERRAINS, s.terrain, v => changeEnv({ terrain: v })));
  pane.append(choiceRow(tr('目標', 'Goal'), OBJECTIVES, s.objective, v => changeEnv({ objective: v })));
  pane.append(sliderRow(tr('重力', 'Gravity'), s.gravity, 0.2, 2, 0.1, v => `${v.toFixed(1)}G`, v => changeEnv({ gravity: v }, true)));
  pane.append(sliderRow(tr('地面の摩擦', 'Ground friction'), s.friction, 0.3, 1, 0.05, v => v.toFixed(2), v => changeEnv({ friction: v }, true)));
  pane.append(sliderRow(tr('評価時間', 'Trial time'), s.evalSeconds, 5, 30, 1, v => tr(`${v}秒`, `${v} s`), v => changeEnv({ evalSeconds: v }, true)));
  appendMutationRows(pane, run);
}

function appendMutationRows(pane, run) {
  const s = run.settings;
  pane.append(el('h4', {}, tr('変異 (即時反映・記録には影響なし)', 'Mutation (applies now, records unaffected)')));
  pane.append(sliderRow(tr('変異の確率', 'Mutation rate'), s.mutationRate, 0.01, 0.3, 0.01, v => `${Math.round(v * 100)}%`, v => { s.mutationRate = v; lab.worker.postMessage({ type: 'env', env: { mutationRate: v } }); }));
  pane.append(sliderRow(tr('変異の大きさ', 'Mutation size'), s.mutationSize, 0.05, 1, 0.05, v => v.toFixed(2), v => { s.mutationSize = v; lab.worker.postMessage({ type: 'env', env: { mutationSize: v } }); }));
  pane.append(el('p', { class: 'pane-note dim' }, tr(`個体数 ${s.population}体 / 脳 ${run.layout.sizes.join('→')} (これらは新しい実験で変更できます)`, `Population ${s.population} / brain ${run.layout.sizes.join('→')} (change these in a new experiment)`)));
}

function changeEnv(patch, debounce) {
  const run = lab.run;
  Object.assign(run.settings, patch);
  const apply = () => lab.worker.postMessage({ type: 'env', env: envOfSettings(run.settings) });
  clearTimeout(envTimer);
  if (debounce) envTimer = setTimeout(apply, 500); else apply();
}

function renderJournal() {
  const ol = $('#journal');
  ol.innerHTML = '';
  const items = [...lab.run.journal].reverse();
  for (const j of items) {
    ol.append(el('li', { class: j.major ? 'major' : '', onclick: () => pinGen(j.gen), title: tr('タップでこの世代を再生', 'Tap to replay this generation') },
      el('span', { class: 'j-icon' }, j.icon),
      el('span', { class: 'j-gen' }, genLabel(j.gen)),
      el('span', { class: 'j-text' }, journalText(j))));
  }
}

function updateStats() {
  const run = lab.run, H = run.history;
  const last = H[H.length - 1];
  $('#st-gen').textContent = last ? last.gen : 0;
  $('#st-best').textContent = run.best ? formatFitness(run.best.fitness, run.settings.objective) : '—';
  const T = run.genTimes;
  const rate = T.length > 1 && performance.now() - T[T.length - 1] < 5000 ? (T.length - 1) / ((T[T.length - 1] - T[0]) / 60000) : 0;
  $('#st-rate').textContent = rate > 0 ? Math.round(rate) : '—';
  $('#lab-sub').textContent = `${TERRAINS[run.settings.terrain].icon} ${TERRAINS[run.settings.terrain].name} · ${OBJECTIVES[run.settings.objective].name}`;
}

function initLabUI() {
  $$('#evo-mode button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $$('#view-mode button').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('#play-speed button').forEach(b => b.addEventListener('click', () => {
    theater.speed = +b.dataset.speed;
    $$('#play-speed button').forEach(x => x.classList.toggle('active', x === b));
  }));
  $('#th-latest').addEventListener('click', () => setView('live'));
  $('#btn-ghosts').addEventListener('click', e => { theater.showGhosts = !theater.showGhosts; e.currentTarget.classList.toggle('active', theater.showGhosts); });
  $('#btn-replay').addEventListener('click', () => { if (lab.view === 'parade') playParade(); else if (lab.shown) playGen(lab.shown); });
  $$('#brain-mode button').forEach(b => b.addEventListener('click', () => {
    brainView.mode = b.dataset.bm;
    $$('#brain-mode button').forEach(x => x.classList.toggle('active', x === b));
    updateBrainNote();
  }));
  $('#brain-expand').addEventListener('click', () => { document.body.classList.toggle('brain-full'); brainView.lastSize = ''; });
  $('#nc-close').addEventListener('click', () => brainView.select(null));
  $('#nc-knock').addEventListener('click', () => {
    const n = brainView.sel; if (!n) return;
    theater.knock[n.l][n.i] ^= 1;
    updateKnockUI();
    flashEvent('🔪', theater.knock[n.l][n.i] ? tr('ニューロンを停止。動きはどう変わる？', 'Neuron switched off. How does the movement change?') : tr('ニューロンを復活させた', 'Neuron revived'));
  });
  $('#knock-badge button').addEventListener('click', () => { theater.knock.forEach(k => k.fill(0)); updateKnockUI(); });
  $$('.tabs button').forEach(b => b.addEventListener('click', () => {
    lab.tab = b.dataset.tab;
    $$('.tabs button').forEach(x => x.classList.toggle('active', x === b));
    $$('.pane').forEach(p => p.classList.toggle('active', p.dataset.pane === lab.tab));
    Object.keys(lab.dirty).forEach(k => { lab.dirty[k] = true; });
  }));
  $('#lab-home').addEventListener('click', () => { closeLabWorker(); show('home'); });
  $('#lab-save').addEventListener('click', () => saveCurrent(false));
  $('#lab-menu').addEventListener('click', e => {
    const m = $('#lab-menu-pop');
    m.classList.toggle('hidden');
    e.stopPropagation();
  });
  document.addEventListener('click', () => $('#lab-menu-pop').classList.add('hidden'));
  $('#m-export').addEventListener('click', () => { saveCurrent(true); exportRun(lab.run.id); });
  $('#m-edit').addEventListener('click', () => { const r = lab.run; openBuilder(r.blueprint, r.name + tr('・改', ' II'), r.settings, r.challenge ? chCtx(r.challenge.id, r.challenge.goal, r.settings, r.challenge.kind) : null); });
  $('#m-help').addEventListener('click', showHelp);
  $('#m-rename').addEventListener('click', async () => {
    const v = await askText(tr('新しい名前', 'New name'), { value: lab.run.name, placeholder: tr('16文字まで', 'Up to 16 characters') });
    if (v && lab.run) { lab.run.name = v; $('#lab-name').textContent = lab.run.name; saveCurrent(true); }
  });
  window.addEventListener('pagehide', () => { if (screen === 'lab' || lab.worker) saveCurrent(true); if (screen === 'name') nameUI.save(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && screen === 'name') nameUI.save(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && (screen === 'lab' || lab.worker)) saveCurrent(true); });
  window.addEventListener('keydown', e => {
    if (screen !== 'lab' || e.target.tagName === 'INPUT') return;
    if (e.key === ' ') { e.preventDefault(); setMode(lab.mode === 'pause' ? lab.lastRunMode : 'pause'); }
    if (e.key === 'Escape') { brainView.select(null); document.body.classList.remove('brain-full'); }
  });
}

// ════════════════════════════════════════════════════════════
//  メインループ
// ════════════════════════════════════════════════════════════
let lastT = performance.now(), slowT = 0;
const frameErrors = new Set();
/** 描画の例外は記録して続ける (同じものは1回だけ表示)。以前は1回の例外でアプリ全体の描画ループが止まり、
 *  勝負の画面が START で固まる・そのあと開いた編集画面に体が描かれない、が起きた */
function guarded(name, fn) {
  try { fn(); } catch (e) {
    const key = `${name}: ${e && e.message}`;
    if (!frameErrors.has(key)) { frameErrors.add(key); console.error(`[softevo] ${key}`, e); }
  }
}
function frame(t) {
  requestAnimationFrame(frame); // 先に次のフレームを予約する (この先で何が起きてもループは止まらない)
  const dt = Math.min(0.1, Math.max(0, (t - lastT) / 1000)); lastT = t;
  if (screen === 'home') guarded('home', () => nameUI.frameDemo(dt));
  if (screen === 'build') guarded('build', () => builder.render());
  if (screen === 'arena') guarded('arena', () => arena.frame(dt, t));
  if (screen === 'challenge') guarded('challenge', () => chUI.frame(dt));
  if (screen === 'race') guarded('race', () => raceUI.frame(dt));
  if (screen === 'name') guarded('name', () => nameUI.frame(dt));
  if (screen === 'lab' && lab.run) guarded('lab', () => labFrame(dt, t));
}
function labFrame(dt, t) {
  theater.update(dt);
  theater.render();
  brainView.render(theater.main ? theater.main.brain.acts : null, theater.knock, t / 1000);
  $('#th-bar').style.width = `${theater.progress() * 100}%`;
  if (brainView.sel) drawSpark();
  if (lab.tab === 'gait') gait.render(theater);
  slowT += dt;
  if (slowT > 0.25) {
    slowT = 0;
    updateStats();
    updateLatestBtn();
    if (lab.tab === 'timeline' && (lab.dirty.timeline || timeline.hoverX != null)) { timeline.render(); lab.dirty.timeline = false; }
    if (lab.tab === 'clades' && lab.dirty.clades) { lab.run.champClade = lab.shown ? lab.shown.clade : null; cladeChart.render(); lab.dirty.clades = false; }
    if (lab.tab === 'journal' && lab.dirty.journal) { renderJournal(); lab.dirty.journal = false; }
  }
}

function showHelp() {
  infoDialog(tr('SoftEvo の遊び方', 'How to play Softevo'), tr(`
    <ol class="help">
      <li><b>🧬 名前を打つ</b> — ホームで名前を打つと、その名前から体が生まれ、その場で進化して歩き出します。同じ名前なら、だれの端末でも同じ生き物。生まれた生き物はマイ生物に入ります。</li>
      <li><b>体を自分で設計する</b> (名前を打って「✏ 体を自分で設計する」) — ノード(●)を置き、<span class="bone">骨</span>(硬い棒)と<span class="muscle">筋肉</span>(伸び縮みする)でつなぐ。左右対称モードで簡単に。<b>🎲 おまかせ</b>なら押すたびにちがう体をつくってくれます。</li>
      <li><b>進化スタート</b> — 裏側で何十体もの個体が同時に試され、良い脳を持つ個体の子孫が残っていきます。</li>
      <li><b>劇場で観察</b> — 各世代のチャンピオンを完全に再現して再生。うっすら見えるのは同世代のライバル(ゴースト)。</li>
      <li><b>脳を読む</b> — 左が感覚、右が筋肉。ニューロンや体の筋肉をタップすると、どこがつながっているか光ります。<b>🔪ノックアウト</b>で脳の一部を止める「手術」実験も。</li>
      <li><b>変異モード</b> — 親から子へ、どのシナプスが変わったかがピンクで見えます。</li>
      <li><b>推移グラフ</b>をタップすると、その世代の個体を呼び出せます。<b>パレード</b>では節目の世代が並んで走り、進化の歩みがひと目でわかります。</li>
      <li><b>歩容図</b>では筋肉の収縮と足の接地のリズムが「楽譜」のように見えます。</li>
      <li><b>環境</b>を途中で変えると、生物が新しい世界に適応していく過程を観察できます。</li>
      <li><b>🏃 かけっこ</b> — 育てた生物 (好きな世代) や道場の師範を最大6体並べて走らせます。過去の自分とも競えます。「共通の地形」か、それぞれが進化した「故郷」で。</li>
      <li><b>🌐 オンライン</b> — 生物を公開すると、だれでも一緒に走れます。記録は見る人の端末で走らせ直して測るので、ごまかしようがありません。</li>
    </ol>
    <p class="dim">進化は自動保存されます (25世代ごと・画面を離れた時)。ホームから書き出したファイルは、他の端末で読み込めます。言語は ⚙ 設定 で切り替えられます。</p>`, `
    <ol class="help">
      <li><b>🧬 Type a name</b> — on the home screen, type a name: a body grows from it and evolution teaches it to walk, right there. Same name, same creature on anyone's phone. Your creature lands in My creatures.</li>
      <li><b>Or design the body yourself</b> (type a name, then “✏ Design the body yourself”) — place nodes (●) and connect them with <span class="bone">bones</span> (stiff rods) and <span class="muscle">muscles</span> (they stretch and contract). Mirror mode makes it easy. <b>🎲 Random</b> gives you a new body every tap.</li>
      <li><b>Start evolving</b> — dozens of individuals are tested at once in the background, and the ones with better brains leave offspring.</li>
      <li><b>Watch in the theater</b> — each generation's champion is replayed exactly. The faint shapes are its rivals from the same generation (ghosts).</li>
      <li><b>Read the brain</b> — senses on the left, muscles on the right. Tap a neuron or a muscle on the body to light up what connects to it. Try <b>🔪 Knock out</b> to switch part of the brain off — brain surgery!</li>
      <li><b>Mutation mode</b> — shows in pink which synapses changed from parent to child.</li>
      <li>Tap the <b>progress chart</b> to call up any generation. The <b>parade</b> runs milestone generations side by side, so you can see the whole journey at a glance.</li>
      <li>The <b>gait chart</b> shows the rhythm of muscle contractions and foot contacts like a music score.</li>
      <li>Change the <b>world</b> mid-run and watch the creature adapt to its new environment.</li>
      <li><b>🏃 Race</b> — line up to 6 creatures: your own (any generation) or the dojo masters. You can even race your past selves. Run on a shared terrain or each on its own home turf.</li>
      <li><b>🌐 Online</b> — publish a creature and anyone can race it. Records are re-run on each viewer's device, so nobody can cheat.</li>
    </ol>
    <p class="dim">Evolution saves automatically (every 25 generations and when you leave). Files exported from the home screen can be imported on other devices. Switch the language in ⚙ Settings.</p>`));
}

// 設定: いまは言語だけ (切り替えると読み込み直す)
function showSettings() {
  const back = el('div', { class: 'modal-back' });
  const close = () => back.remove();
  const seg = el('div', { class: 'seg' });
  for (const [k, label] of [['en', 'English'], ['ja', '日本語']]) {
    seg.append(el('button', { class: k === LANG ? 'active' : '', onclick: () => { if (k !== LANG) setLang(k); } }, label));
  }
  const box = el('div', { class: 'modal' },
    el('h3', {}, tr('⚙ 設定', '⚙ Settings')),
    el('div', { class: 'choice-row' }, el('span', {}, tr('言語 / Language', 'Language / 言語')), seg),
    el('p', { class: 'dim' }, tr('切り替えると画面を読み込み直します。', 'The app reloads to switch.')),
    el('div', { class: 'modal-actions' }, el('button', { class: 'btn ghost', onclick: close }, tr('とじる', 'Close'))));
  back.append(box);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  document.body.append(back);
}

// ════════════════════════════════════════════════════════════
//  起動
// ════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════
//  かけっこ
// ════════════════════════════════════════════════════════════
const arena = new Arena({ onHome: () => show('home') });

// ════════════════════════════════════════════════════════════
//  オンライン
// ════════════════════════════════════════════════════════════
const lobby = new Lobby({
  onHome: () => show('home'),
  onRace: f => { arena.setup({ racer: f }); show('arena'); },
  myCreatures: () => arena.candidates().filter(c => c.kind === 'run'),
  fighterOf: (c, si) => arena.fighter(c, si),
  onData: d => { arena.online = d.creatures; },
});

// ════════════════════════════════════════════════════════════
//  🏁 挑戦 (Beat #NNN)
// ════════════════════════════════════════════════════════════
/** 進化を止めて保存する (ラボの外で一時停止しているものも) */
function closeLabWorker() {
  if (lab.worker) { if (lab.run) saveCurrent(true); lab.worker.terminate(); lab.worker = null; }
}
const chUI = new ChallengeUI({
  home: () => { closeLabWorker(); show('home'); },
  remix: ch => openBuilder(ch.blueprint, tr(`#${ch.id} の改造`, `#${ch.id} remix`), ch.settings, chCtx(ch.id, ch.goal, ch.settings)),
  design: ch => openBuilder(null, '', ch.settings, chCtx(ch.id, ch.goal, ch.settings)),
  random: ch => {
    openBuilder(randomBody(), store.randomName(), ch.settings, chCtx(ch.id, ch.goal, ch.settings));
    setHint(tr('🎲 おまかせの体です。「🎲 おまかせ」で別の体に', '🎲 A random body. Tap "🎲 Random" for another one'), false, 5000);
  },
  resume: id => {
    if (lab.worker && lab.run && lab.run.id === id) { show('lab'); setMode(lab.resumeMode || 'fast'); return; }
    closeLabWorker(); resumeRun(id);
  },
  backToLab: () => { if (lab.worker && lab.run) { show('lab'); setMode(lab.resumeMode || 'fast'); } else show('home'); },
});
function openChallenge(q, opts = {}) { closeLabWorker(); chUI.open(q, opts); show('challenge'); }

// ════════════════════════════════════════════════════════════
//  🏁 Race Day (?race=RRR)
// ════════════════════════════════════════════════════════════
const raceCtx = race => chCtx(race.id, race.distance, { ...race.settings, terrain: 'flat' }, 'race');
const raceUI = new RaceUI({
  home: () => { closeLabWorker(); show('home'); },
  remix: (race, r) => openBuilder(r.blueprint, tr(`${r.tag} の改造`, `${r.tag} remix`), race.settings, raceCtx(race)),
  design: race => openBuilder(null, '', race.settings, raceCtx(race)),
  random: race => {
    openBuilder(randomBody(), store.randomName(), race.settings, raceCtx(race));
    setHint(tr('🎲 おまかせの体です。「🎲 おまかせ」で別の体に', '🎲 A random body. Tap "🎲 Random" for another one'), false, 5000);
  },
  resume: id => {
    if (lab.worker && lab.run && lab.run.id === id) { show('lab'); setMode(lab.resumeMode || 'fast'); return; }
    closeLabWorker(); resumeRun(id);
  },
  backToLab: () => { if (lab.worker && lab.run) { show('lab'); setMode(lab.resumeMode || 'fast'); } else show('home'); },
});
function openRace(q, opts = {}) { closeLabWorker(); raceUI.open(q, opts); show('race'); }

// ════════════════════════════════════════════════════════════
//  🧬 名前の生き物 (?name=… / softevo.app の入口)
// ════════════════════════════════════════════════════════════
const nameUI = new NameUI({
  home: (o = {}) => goHome(o),
  openName: o => openName(o),
  openChallenge: id => openChallenge(id),
  openRace: id => openRace(id),
  edit: (bp, name) => openBuilder(bp, name),
  save: d => store.saveRun(d, metaOf(d)),
});
/** ホームへ (o: { focus: 名前の欄へ, err: 名前のことわり, prefill: 名前の欄に入れる文字 }) */
function goHome(o = {}) {
  show('home');
  const inp = $('#home-name-input');
  if (o.prefill != null) inp.value = o.prefill;
  $('#home-name-err').textContent = o.err || '';
  window.scrollTo({ top: 0 });
  if (o.focus || o.err) setTimeout(() => { inp.focus(); inp.select(); }, 60);
}
/** ホームの入口: 名前を打って「生まれさせる」か「自分で設計する」 */
function homeGrow() {
  const v = nameUI.validate($('#home-name-input').value);
  if (v.err) { $('#home-name-err').textContent = v.err; return; }
  openName({ name: v.name });
}
function homeDesign() {
  const name = normName($('#home-name-input').value);
  if (!name) { $('#home-name-err').textContent = tr('まず名前を打ってね (🎲 でランダムな名前)。その名前の体を自分で設計します', 'Type a name first (or 🎲). Then you design the body for it'); $('#home-name-input').focus(); return; }
  openBuilder(null, name);
}
function openName(opts = {}) { closeLabWorker(); show('name'); nameUI.open(opts); }
/** ホームの「Race Day」: 公開済みのレースを新しい順に */
async function renderHomeRaces() {
  const box = $('#rc-list');
  let list;
  try { list = await loadRaceIndex(); } catch { $('#home-race').classList.add('hidden'); return; }
  const open = list.filter(r => raceIsOpen(r)).sort((a, b) => b.id.localeCompare(a.id));
  $('#home-race').classList.toggle('hidden', !open.length);
  box.innerHTML = '';
  for (const r of open) box.append(raceCard(r, () => openRace(r.id)));
}

// キャンバスの文字 (DotGothic16) は字ごとに分かれて届くので、使う字を先に読み込んでおく
const CANVAS_LATIN = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz{|}~—←↑→−⌐▁▶◠⚙⛰➡⤒·×';
const CANVAS_CHARS = '—←↑→−⌐▁▶◠⚙⛰➡⤒、。「」〜あいかがきくぐけげこさしじすせそただっつてでとどなにのはびへべぼまみむやよらりるれろわをんアイエクグシスズタダットドニネノバビプヘムャュラリロンー一上下世丘並中了代以件伝伸位体作個値傾入全内出列前力動勢化収合同周品図固地大央姿子完容層平度徴必感成振接描新明更最有期本条横歩段決源点特省祖秒移第筋系終組統続縮置肉脳裏要覚触計記設試走足距跡跳躍軌転速進運遺部録長間陵階隠離面骨高（）＋0123456789mcptSTARTm.-+%';

function init() {
  initTrack(); // ?src= を読んで、来た人を数える (URL からは外す: 人に送ったリンクに印が残らないように)
  applyStaticText();
  document.documentElement.classList.remove('i18n-wait');
  if (document.fonts && document.fonts.load) document.fonts.load('16px "DotGothic16"', isEn ? CANVAS_LATIN : CANVAS_CHARS).catch(() => {});
  initBuilderUI();
  initLabUI();
  $('#btn-arena').addEventListener('click', () => show('arena'));
  $('#btn-online').addEventListener('click', () => show('online'));
  $('#home-dice').addEventListener('click', () => { const i = $('#home-name-input'); i.value = store.randomName(); $('#home-name-err').textContent = ''; });
  $('#home-design').addEventListener('click', homeDesign);
  $('#home-name-input').addEventListener('input', () => { $('#home-name-err').textContent = ''; });
  $('#btn-import').addEventListener('click', importRun);
  $('#home-name').addEventListener('submit', e => { e.preventDefault(); homeGrow(); });
  $('#btn-help').addEventListener('click', showHelp);
  $('#btn-settings').addEventListener('click', showSettings);
  // ?go=today: 動画に出す短い URL (softevo.app・ig./yt./… のサブドメイン) の転送先 → ホーム。
  //   いちばん上に今日の動画への帯 (Race Day の日はそのレース、ほかの日は最新の回)、その下が「名前を打つ」入口
  // ?name=JAKE: その名前の生き物がすぐ生まれる (シェアのリンク。マイ生物にあればその続き)
  const P = new URLSearchParams(location.search), q = P.get('challenge'), rq = P.get('race'), go = P.get('go'), nm = P.get('name');
  if (rq != null) openRace(rq || 'latest');
  else if (q != null) openChallenge(q || 'latest');
  else if (nm != null) openName({ name: nm });
  else {
    if (go != null) { try { const u = new URL(location.href); u.searchParams.delete('go'); history.replaceState(null, '', u.pathname + u.search); } catch { /* ignore */ } }
    show('home');
  }
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./sw.js').catch(() => {});
}
init();
// デバッグ用
window.__builder = builder; window.__bv = brainView; window.__lab = lab; window.__arena = arena; window.__name = nameUI;
