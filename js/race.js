/* =====================================================================
   SoftEvo — race.js
   🏁 Race Day: 動画のレースが、そのままゲームで走る。リンク ?race=001 で、そのレースが走り出す画面が直接開く
   ---------------------------------------------------------------------
   ・レースのデータは静的ファイル races/raceRRR.json (顔ぶれ・距離・脳)。公開時刻 (release) より前はゲームに出さない
   ・プレイヤーはレーサーをつくって (体を改造 / 自分で設計 / おまかせ → 同じ条件で進化) 顔ぶれと勝負する
   ・「次回エントリー」で、次の Race Day の候補になる (races/{次の番号}/entries/{端末のID}。挑戦のランキングとは別)
     次のレースの顔ぶれは、動画づくり (reel/race/make-race.mjs) が接戦になるように選ぶ。選ぶ前に進化をやり直して確かめる
   ===================================================================== */
import { brainLayout, FPS } from './sim.js';
import { Theater } from './theater.js';
import { drawThumb } from './world.js';
import * as online from './online.js';
import * as store from './store.js';
import { $, $$, el, toast, confirmDialog } from './ui.js';
import { track } from './track.js';
import { tr, isEn, genLabel } from './i18n.js';
import { RULES, SNS, SNS_NAME, normUser, userOK, f32ToB64, fasterThan } from './challenge-core.js';
import { RACE_ID_RE, parseRace, raceEnv, raceSettings, measureRacer, byFinish, ordinal, checkRaceEntry, raceEntryPrint } from './race-core.js';
import { attemptRecord } from './challenge.js';

const BASE = new URL('../races/', import.meta.url).href; // index.html の隣の races/

// ─── レースのファイル ───
let indexP = null;
/** レースの一覧 (公開前のものも入っている。表示するかは isOpen で) */
export function loadRaceIndex(force = false) {
  if (!indexP || force) {
    indexP = fetch(BASE + 'index.json', { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(d => (d.list || []).filter(c => c && RACE_ID_RE.test(c.id)))
      .catch(e => { indexP = null; throw e; });
  }
  return indexP;
}
const files = new Map();
export function loadRace(id) {
  if (!files.has(id)) {
    files.set(id, fetch(`${BASE}race${id}.json`, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(parseRace)
      .catch(e => { files.delete(id); throw e; }));
  }
  return files.get(id);
}
export const isOpen = (r, now = Date.now()) => Date.parse(r.release) <= now;
const jstDay = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
/** ?race= の値 → レースの番号。'1' '001' 'latest' */
export function resolveRaceId(q, list) {
  if (q === 'latest' || q === 'today' || q === '' || q === true) {
    const open = list.filter(r => isOpen(r)).sort((a, b) => b.id.localeCompare(a.id));
    return open.length ? open[0].id : null;
  }
  const n = parseInt(String(q), 10);
  return Number.isFinite(n) && n > 0 && n < 1000 ? String(n).padStart(3, '0') : null;
}
/** 今日 (日本時間) 公開されたレース (softevo.app の ?go=today は、あればこれを開く)。なければ null */
export async function todayRace(now = Date.now()) {
  try {
    const list = await loadRaceIndex();
    const t = list.filter(r => isOpen(r, now) && jstDay(Date.parse(r.release)) === jstDay(now)).sort((a, b) => b.id.localeCompare(a.id));
    return t.length ? t[0].id : null;
  } catch { return null; }
}
/** このレースのマイ生物 (レーサー) */
export function racersOf(id) { return store.listRuns().filter(m => m.race === id); }

// ─── 表示の部品 ───
const fmtT = s => `${s.toFixed(2)} s`;
const fmtM = cm => `${(Math.max(0, cm) / 100).toFixed(1)} m`;
const fmtRec = r => (r.cross != null ? fmtT(r.cross) : tr(`ゴールできず ${fmtM(r.dist)}`, `${fmtM(r.dist)} · DNF`));
const whenJST = iso => `${new Date(iso).toLocaleString(isEn ? 'en-US' : 'ja-JP', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' })} JST`;
const nose = u => { let m = -Infinity; for (let i = 0; i < u.n; i++) m = Math.max(m, u.x[i]); return m - u.nose0; };
const numOf = id => +id; // '001' → 1
const titleOf = r => `Race Day #${numOf(r.id)}`;
const nameOf = r => (isEn ? r.name : r.nameJa || r.name);
const place = n => (isEn ? ordinal(n) : `${n}位`);
const YOU_HUE = 315; // 自分のレーン (ピンク。顔ぶれの色とかぶらない)

const HANDLE = 'softevo9/ch-handle'; // 名前と SNS は挑戦と共通 (前に入れたものを出す)
const REG = 'softevo9/race-reg';     // 最後に送ったエントリー (レースごと): { [次の番号]: { runId, gen, fp, at } }
const jget = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 容量不足でも遊べる */ } };

export class RaceUI {
  /**
   * hooks: { home(), remix(race, racer), design(race), random(race), resume(runId), backToLab() }
   */
  constructor(hooks) {
    this.hooks = hooks;
    this.race = null; this.meta = null; this.res = null;
    this.entries = null; this.entryState = 'loading'; this.loadSeq = 0;
    this.view = null; this.result = null;
    this.theater = new Theater($('#rc-canvas'), { onFinish: () => this.onFinish(), wheel: false });
    $('#rc-home').addEventListener('click', () => hooks.home());
    $('#rc-refresh').addEventListener('click', () => this.loadEntries());
    $('#rc-back-lab').addEventListener('click', () => hooks.backToLab());
  }

  // ─── 開く ───
  async open(q, opts = {}) {
    this.opts = opts;
    this.race = null; this.res = null; this.result = null; this.entries = null; this.entryState = 'loading';
    $('#rc-title').textContent = '🏁 Race Day';
    $('#rc-sub').textContent = '';
    $('#rc-back-lab').classList.toggle('hidden', !opts.fromLab);
    $('#rc-banner').classList.add('hidden');
    $('#rc-info').innerHTML = `<p class="empty">${tr('読み込み中…', 'Loading…')}</p>`;
    $('#rc-entries').innerHTML = '';
    $('#rc-controls').innerHTML = '';
    let list;
    try { list = await loadRaceIndex(); } catch (e) { return this.renderMissing(null, [], tr('レースの一覧を読み込めませんでした。電波の良いところで開き直してください。', "Couldn't load the races. Try again with a better connection.")); }
    const id = resolveRaceId(q, list), meta = list.find(r => r.id === id);
    if (!meta) return this.renderMissing(id, list);
    if (!isOpen(meta)) return this.renderMissing(id, list, null, meta);
    let race;
    try { race = await loadRace(id); } catch (e) { return this.renderMissing(id, list, tr('このレースを読み込めませんでした。', "Couldn't load this race.")); }
    this.race = race; this.meta = meta;
    this.setURL(id);
    // 顔ぶれをこの端末で走らせて測る (動画と同じ数字になる)
    this.res = race.racers.map(r => ({ r, ...measureRacer(race, r.blueprint, r.settings, r.genome) }));
    $('#rc-title').textContent = `🏁 ${titleOf(race)}`;
    $('#rc-sub').textContent = tr(`${race.distance} m・平地・12秒・${race.racers.length}体`, `${race.distance} m · flat · 12 s · ${race.racers.length} racers`);
    this.renderControls();
    this.renderInfo();
    this.playLineup();
    this.loadEntries();
    if (opts.race) this.raceWith(opts.race);
    if (opts.enter) this.entryDialog(opts.enter);
  }
  setURL(id) {
    try {
      const u = new URL(location.href);
      u.searchParams.set('race', id);
      u.searchParams.delete('go'); u.searchParams.delete('challenge');
      history.replaceState(null, '', u.pathname + u.search);
    } catch { /* ignore */ }
  }
  clearURL() {
    try {
      const u = new URL(location.href);
      if (!u.searchParams.has('race')) return;
      u.searchParams.delete('race');
      history.replaceState(null, '', u.pathname + (u.search || ''));
    } catch { /* ignore */ }
  }
  enter() { /* open が描く */ }
  leave() { this.theater.main = null; this.clearURL(); }
  frame(dt) {
    if (!this.race || !this.theater.main) return;
    try {
      this.theater.update(dt);
      this.theater.render();
    } catch (e) {
      console.error('[softevo] race playback', e);
      this.theater.main = null; this.view = null;
      const b = $('#rc-banner');
      b.innerHTML = '';
      b.append(el('b', {}, tr('⚠ 再生できませんでした', "⚠ Couldn't play this")), el('small', {}, String(e && e.message || e)),
        el('div', { class: 'ch-banner-btns' }, el('button', { class: 'btn ghost small', onclick: () => this.playLineup() }, tr('✕ とじる', '✕ Close'))));
      b.classList.remove('hidden');
    }
  }
  renderMissing(id, list, msg, meta) {
    this.race = null; this.theater.main = null;
    this.theater.render();
    const info = $('#rc-info');
    info.innerHTML = '';
    if (meta) info.append(el('div', { class: 'ch-soon' },
      el('h3', {}, tr(`⏳ ${titleOf(meta)} はまだ公開前です`, `⏳ ${titleOf(meta)} isn't out yet`)),
      el('p', {}, tr(`${whenJST(meta.release)} に、動画と一緒に公開されます。`, `It opens with the video at ${whenJST(meta.release)}.`))));
    else info.append(el('div', { class: 'ch-soon' }, el('h3', {}, msg || tr(`Race Day ${id ? `#${numOf(id)} ` : ''}が見つかりません`, `Race Day ${id ? `#${numOf(id)} ` : ''}not found`))));
    const open = list.filter(r => isOpen(r)).sort((a, b) => b.id.localeCompare(a.id));
    if (open.length) {
      info.append(el('p', { class: 'dim' }, tr('いま走れるレース:', 'Races you can run now:')));
      const grid = el('div', { class: 'ch-grid' });
      for (const r of open) grid.append(raceCard(r, () => this.open(r.id, {})));
      info.append(grid);
    }
  }

  // ─── 走らせる ───
  renderControls() {
    const box = $('#rc-controls');
    box.innerHTML = '';
    box.append(
      el('button', { class: 'btn ghost small', onclick: () => this.playLineup() }, tr('▶ 動画のレース', '▶ The video race')),
      el('button', { class: 'tool small', title: tr('最初から再生', 'Replay from the start'), onclick: () => this.replay() }, '↺'));
  }
  lane(bp, settings, g, label, hue) {
    const race = this.race, env = raceEnv(race), L = brainLayout(bp, { ...settings, terrain: 'flat' }), D = race.distance * 100;
    const r = measureRacer(race, bp, settings, g);
    return { lane: { bp, layout: L, genome: g, env, label, hue, tint: hue, flagCm: D, flagLabel: `${race.distance} m`, score: u => (r.cross != null && u.t / FPS >= r.cross ? `🏁 ${fmtT(r.cross)}` : fmtM(nose(u))) }, r }; // 時間は上の「残り」に
  }
  /** 動画のレース (顔ぶれだけ) */
  playLineup() {
    const race = this.race;
    if (!race) return;
    const lanes = race.racers.map(r => this.lane(r.blueprint, r.settings, r.genome, `${r.tag} ${nameOf(r)}`, r.hue).lane);
    this.view = { kind: 'lineup' };
    this.result = null;
    $('#rc-banner').classList.add('hidden');
    this.theater.setRun(lanes[0].bp, lanes[0].layout); // 主役 (脳の記録・カメラの基準) はレーン0
    this.theater.play({ kind: 'lanes', lanes, map: true, main: 0 });
  }
  /** 自分のレーサー (なければいちばん速いもの) を顔ぶれと並べて勝負 */
  raceWith(runId) {
    const race = this.race;
    if (!race) return;
    const mine = this.mineFor(runId);
    if (!mine) { toast(tr('まずレーサーをつくって進化させよう', 'Build and evolve a racer first')); return; }
    const A = this.lane(mine.bp, raceSettings(race), mine.rec.g, `${tr('あなた', 'You')} · ${genLabel(mine.rec.gen)}`, YOU_HUE);
    const lanes = [A.lane], all = [{ you: true, ...A.r }];
    for (const r of race.racers) { const B = this.lane(r.blueprint, r.settings, r.genome, `${r.tag} ${nameOf(r)}`, r.hue); lanes.push(B.lane); all.push({ r, ...B.r }); }
    this.view = { kind: 'race', runId: mine.id };
    this.result = { all: all.slice().sort(byFinish), you: all[0] };
    $('#rc-banner').classList.add('hidden');
    this.theater.setRun(lanes[0].bp, lanes[0].layout);
    this.theater.play({ kind: 'lanes', lanes, map: true, main: 0 });
    track('r'); // どのリンクから来た人が Race Day で勝負したか (匿名)
    $('#rc-stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  mineFor(id) {
    let metas = racersOf(this.race.id);
    if (id) metas = metas.filter(m => m.id === id);
    let best = null;
    for (const m of metas) {
      const d = store.loadRun(m.id), rec = attemptRecord(d, 'best');
      if (rec && (!best || fasterThan(rec, best.rec))) best = { id: m.id, bp: d.blueprint, rec, seed: d.challenge.seed, name: d.name };
    }
    return best;
  }
  replay() {
    if (!this.view) return;
    if (this.view.kind === 'race') this.raceWith(this.view.runId);
    else this.playLineup();
  }
  onFinish() {
    const v = this.view;
    if (!v) return;
    this.showResult(v.kind === 'race' ? this.result : null);
  }
  showResult(res) {
    const b = $('#rc-banner');
    let head, sub;
    if (!res) { // 動画のレース
      const all = this.res.slice().sort(byFinish), w = all[0], s = all[1];
      head = tr(`🏆 ${w.r.tag} ${nameOf(w.r)} の勝ち`, `🏆 ${w.r.tag} ${nameOf(w.r)} wins`);
      sub = `${fmtRec(w)}${s && s.cross != null && w.cross != null ? tr(` · 2位と ${(s.cross - w.cross).toFixed(2)} 秒差`, ` · by ${(s.cross - w.cross).toFixed(2)} s`) : ''}`;
    } else {
      const n = res.all.length, p = res.all.indexOf(res.you) + 1, w = res.all[0];
      if (res.you.cross == null) {
        head = tr(`ゴールできず (12秒で ${fmtM(res.you.dist)})`, `Didn't finish: ${fmtM(res.you.dist)} in 12 s`);
        sub = tr(`勝者 ${w.r.tag} は ${fmtRec(w)}`, `The winner ${w.r.tag} took ${fmtRec(w)}`);
      } else if (p === 1) {
        const s = res.all[1];
        head = tr(`🏁 1位！ ${fmtT(res.you.cross)}`, `🏁 You win! ${fmtT(res.you.cross)}`);
        sub = s && s.cross != null ? tr(`2位 ${s.r.tag} に ${(s.cross - res.you.cross).toFixed(2)} 秒差`, `${(s.cross - res.you.cross).toFixed(2)} s ahead of ${s.r.tag}`) : '';
      } else {
        head = tr(`${n}体中 ${p}位 · ${fmtT(res.you.cross)}`, `You finished ${place(p)} of ${n} · ${fmtT(res.you.cross)}`);
        sub = tr(`1位 ${w.r.tag} ${fmtRec(w)} (あと ${(res.you.cross - w.cross).toFixed(2)} 秒)`, `Winner ${w.r.tag} ${fmtRec(w)} (${(res.you.cross - w.cross).toFixed(2)} s faster)`);
      }
    }
    b.innerHTML = '';
    const btns = el('div', { class: 'ch-banner-btns' },
      el('button', { class: 'btn ghost small', onclick: () => this.replay() }, tr('↺ もう一度', '↺ Again')),
      res && res.you.cross != null ? el('button', { class: 'btn gold small', onclick: () => this.entryDialog(this.view.runId) }, tr(`📥 #${numOf(this.race.next)} にエントリー`, `📥 Enter #${numOf(this.race.next)}`)) : null,
      el('button', { class: 'btn ghost small', onclick: () => b.classList.add('hidden') }, tr('✕ とじる', '✕ Close')));
    b.append(el('b', {}, head), el('small', {}, sub), btns);
    b.classList.remove('hidden');
  }

  // ─── 情報と操作 ───
  renderInfo() {
    const race = this.race, info = $('#rc-info');
    info.innerHTML = '';
    const all = this.res.slice().sort(byFinish);
    // 結果 (この端末で走らせ直した数字)
    const box = el('div', { class: 'ch-record rc-result' },
      el('span', { class: 'ch-rec-main' }, tr(`🎬 動画のレース: ${race.distance} m を ${race.racers.length}体で`, `🎬 The video race: ${race.racers.length} racers, ${race.distance} m`)),
      el('small', {}, tr('物理は動画と同じなので、ここで走るのは動画とまったく同じレースです。', "Same physics as the video, so this is exactly the race from the video.")));
    const rows = el('div', { class: 'rc-lineup' });
    all.forEach((x, j) => {
      const cv = el('canvas', { class: 'rc-thumb' });
      rows.append(el('div', { class: `rc-row${j === 0 ? ' win' : ''}` },
        el('span', { class: 'rc-place' }, place(j + 1)),
        el('i', { class: 'rc-chip', style: `background:hsl(${x.r.hue} 80% 60%)` }),
        cv,
        el('span', { class: 'rc-name' }, el('b', {}, `${x.r.tag} ${nameOf(x.r)}`), el('small', {}, genLabel(x.r.gen))),
        el('span', { class: 'rc-time' }, fmtRec(x))));
      requestAnimationFrame(() => drawThumb(cv, x.r.blueprint));
    });
    box.append(rows);
    const win = all[0].r;
    const acts = el('div', { class: 'ch-actions' },
      el('button', { class: 'btn primary', onclick: () => this.hooks.design(race) }, tr('✏ レーサーを設計する', '✏ Build your racer')),
      el('button', { class: 'btn ghost', onclick: () => this.hooks.remix(race, win) }, tr(`🔧 ${win.tag} を改造`, `🔧 Remix ${win.tag}`)),
      el('button', { class: 'btn ghost', onclick: () => this.hooks.random(race) }, tr('🎲 おまかせ', '🎲 Random body')),
      el('button', { class: 'btn gold ch-quick', onclick: () => this.hooks.quickRace({ kind: 'raceday', id: race.id }) }, tr('🏁 まずは顔ぶれと勝負してみる (あなたの名前・マイ生物で)', '🏁 Just race the lineup (your name or a creature)')));
    const rules = el('p', { class: 'ch-rules dim' }, tr(
      `決まり: ${race.distance} m・12秒・平地・進化の設定は動画と同じ (48体)。体は 2m×2m の中に。記録は第${RULES.maxGen}世代まで。レーサーが育ったら顔ぶれと勝負して、次の Race Day #${numOf(race.next)} にエントリーできます。`,
      `Rules: ${race.distance} m · 12 s · flat ground · same evolution settings as the videos (48 per generation). Body must fit in 2 m × 2 m. Records count up to gen ${RULES.maxGen}. Race the lineup with your racer, then enter Race Day #${numOf(race.next)}.`));
    info.append(box, acts, rules);
    // 自分のレーサー
    const mine = racersOf(race.id);
    if (mine.length) {
      const reg = jget(REG, {})[race.next] || null;
      const wrap = el('div', { class: 'ch-mine' }, el('h4', {}, tr('あなたのレーサー', 'Your racers')));
      for (const m of mine) {
        const fast = m.chBest && m.chBest.cross != null && all[0].cross != null && m.chBest.cross < all[0].cross;
        const sent = reg && reg.runId === m.id && m.chBest && m.chBest.gen === reg.gen;
        wrap.append(el('div', { class: 'ch-att' },
          el('div', { class: 'ch-att-main' },
            el('b', {}, m.name),
            el('small', { class: fast ? 'ch-beat' : '' }, m.chBest ? `⚡ ${fmtRec(m.chBest)} (${genLabel(m.chBest.gen)})${fast ? tr(' · 勝者より速い', ' · faster than the winner') : ''}` : tr('進化中…', 'Evolving…')),
            sent ? el('small', { class: 'ch-reg' }, tr(`📥 Race Day #${numOf(race.next)} にエントリー中`, `📥 Entered in Race Day #${numOf(race.next)}`)) : null),
          el('div', { class: 'ch-att-btns' },
            el('button', { class: 'btn ghost small', onclick: () => this.hooks.resume(m.id) }, tr('▶ 進化', '▶ Evolve')),
            m.chBest ? el('button', { class: 'btn ghost small', onclick: () => this.raceWith(m.id) }, tr('🏁 勝負', '🏁 Race')) : null,
            m.chBest && m.chBest.cross != null ? el('button', { class: 'btn gold small', onclick: () => this.entryDialog(m.id) }, tr('📥 エントリー', '📥 Enter')) : null)));
      }
      info.append(wrap);
    }
  }

  // ─── 次回エントリーの一覧 ───
  async loadEntries() {
    const race = this.race;
    if (!race) return;
    const seq = ++this.loadSeq;
    this.entryState = 'loading'; this.renderEntries();
    let list = null;
    try { list = await online.fetchRaceEntries(race.next, raceSettings(race)); } catch (e) { if (seq === this.loadSeq) { this.entryState = 'error'; this.entryErr = e.message; this.renderEntries(); } return; }
    if (seq !== this.loadSeq || this.race !== race) return;
    // 1つの端末から1件 (鍵 = 端末のID)。この端末で走らせて、このレースの距離でのタイムをつける
    this.entries = list.filter(e => !e.ownerId || e.id === e.ownerId).map(e => ({ ...e, m: measureRacer(race, e.bp, raceSettings(race), e.best.g) }))
      .sort((a, b) => byFinish(a.m, b.m));
    this.entryState = 'ok';
    this.renderEntries();
  }
  renderEntries() {
    const race = this.race, box = $('#rc-entries');
    box.innerHTML = '';
    if (!race) return;
    const head = el('div', { class: 'panel-head' }, el('h3', {}, tr(`📥 Race Day #${numOf(race.next)} のエントリー`, `📥 Race Day #${numOf(race.next)} entries`)));
    const note = el('p', { class: 'ch-rule' }, tr(
      `次の Race Day の顔ぶれは、これまでのチャンピオンとこのエントリーから、接戦になる組み合わせをシミュレーションで選びます。選ばれたレーサーは、名前 (入れた場合) と一緒に動画に出ます。タイムは、このレース (${race.distance} m) で走らせたものです。`,
      `The next Race Day lineup is picked by simulation from past champions and these entries, aiming for a close finish. Picked racers appear in the video with their name (if given). Times are on this race's ${race.distance} m track.`));
    const list = el('div', { class: 'ch-board' });
    if (this.entryState === 'loading') list.append(el('p', { class: 'empty' }, tr('読み込み中…', 'Loading…')));
    else if (this.entryState === 'error') list.append(el('p', { class: 'empty' }, tr(`読み込めませんでした (${this.entryErr || ''})`, `Couldn't load (${this.entryErr || ''})`)));
    else if (!this.entries.length) list.append(el('p', { class: 'empty' }, tr('まだエントリーはありません。最初の1体になろう。', 'No entries yet. Be the first.')));
    else {
      const me = online.myEntryKey();
      this.entries.forEach((e, j) => {
        const cv = el('canvas', { class: 'ch-thumb' }), mine = e.id === me;
        const who = e.user ? `@${e.user}${e.sns ? ` · ${SNS_NAME[e.sns]}` : ''}` : tr('名無し', 'anonymous');
        list.append(el('div', { class: `ch-row${mine ? ' mine' : ''}` },
          el('span', { class: 'ch-rank' }, String(j + 1)), cv,
          el('div', { class: 'ch-row-main' }, el('b', {}, fmtRec(e.m)), el('small', {}, genLabel(e.best.gen))),
          el('div', { class: 'ch-row-who' }, el('span', {}, who), mine ? el('small', {}, tr('あなた', 'you')) : null),
          el('div', { class: 'ch-row-btns' }, mine ? el('button', { class: 'btn ghost small ch-del', onclick: () => this.deleteMine() }, tr('🗑 取り消す', '🗑 Withdraw')) : null)));
        requestAnimationFrame(() => drawThumb(cv, e.bp));
      });
    }
    box.append(el('section', { class: 'panel ch-board-panel' }, head, note, list));
  }

  // ─── エントリーする ───
  // 1つの端末から1件 (鍵 = 端末のID に PUT)。送り直すと置き換え、中身が変わっていなければ書き込まない
  entryDialog(runId) {
    const race = this.race;
    if (!race) return;
    const mine = this.mineFor(runId);
    if (!mine || mine.rec.cross == null) return toast(tr('ゴールできるレーサーだけエントリーできます。進化させよう', 'Only racers that finish can enter. Keep evolving'));
    const next = race.next, key = online.myEntryKey();
    const prev = jget(HANDLE, { sns: '', user: '' });
    const reg = jget(REG, {})[next] || null;
    const back = el('div', { class: 'modal-back' });
    let closed = false;
    const close = () => { closed = true; back.remove(); };
    const sns = el('select', { class: 'on-input' }, el('option', { value: '' }, tr('— なし —', '— none —')), ...SNS.map(k => el('option', { value: k }, SNS_NAME[k])));
    sns.value = SNS.includes(prev.sns) ? prev.sns : '';
    const user = el('input', { class: 'on-input', maxlength: 40, placeholder: tr('ユーザー名 (任意)', 'username (optional)'), autocapitalize: 'none', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false' });
    user.value = typeof prev.user === 'string' ? prev.user : '';
    const bodyOf = () => ({ race: next, bp: mine.bp, seed: mine.seed, best: { gen: mine.rec.gen, g: f32ToB64(mine.rec.g) }, sns: SNS.includes(sns.value) ? sns.value : '', user: normUser(user.value) });
    let srv = 'checking', cur = null, sending = false;
    const err = el('p', { class: 'ch-send-err' }), status = el('p', { class: 'ch-send-status' });
    const ok = el('button', { class: 'btn primary', disabled: true }, tr('エントリー', 'Enter'));
    const judge = () => {
      const b = bodyOf();
      if (!userOK(b.user)) return { block: tr('名前に使えない文字があります。使えるのは文字・数字と . _ - だけです (空白や記号は使えません)。', "The name has characters that can't be used. Use letters, numbers and . _ - only (no spaces or symbols).") };
      const e = key && checkRaceEntry(next, key, online.entryBody(b), raceSettings(race));
      if (!e) return { block: tr('このレーサーはエントリーできません (体か脳が大きすぎます)。', "This racer can't enter (the body or brain is too large).") };
      const fp = raceEntryPrint(e);
      const curFp = srv === 'has' ? raceEntryPrint(cur) : srv === 'unknown' && reg ? reg.fp : null;
      return { fp, same: curFp === fp };
    };
    const update = () => {
      const j = judge();
      err.textContent = j.block || '';
      ok.disabled = sending || srv === 'checking' || !!j.block || !!j.same;
      ok.textContent = sending ? tr('送信中…', 'Sending…') : srv === 'has' && !j.same ? tr('置き換える', 'Replace') : tr('エントリー', 'Enter');
      status.innerHTML = '';
      if (srv === 'checking') status.append(tr('いまのエントリーを確かめています…', 'Checking your current entry…'));
      else if (j.same) status.append(el('b', {}, tr('✓ この内容でエントリー済みです (変更がないので送りません)', '✓ Already entered exactly like this (nothing to send)')));
      else if (srv === 'has') status.append(tr(`いまのエントリー: ${genLabel(cur.best.gen)}${cur.user ? ` · @${cur.user}` : ''} → この内容に置き換わります`, `Current entry: gen ${cur.best.gen}${cur.user ? ` · @${cur.user}` : ''} → it will be replaced`));
      else if (srv === 'unknown') status.append(tr('いまのエントリーを確かめられませんでした (オフライン？)。', "Couldn't check your current entry (offline?)."));
    };
    user.addEventListener('input', update);
    sns.addEventListener('change', update);
    ok.addEventListener('click', async () => {
      const j = judge();
      if (sending || closed || srv === 'checking' || j.block || j.same) return;
      sending = true; update();
      const b = bodyOf();
      try {
        await online.putRaceEntry(next, b);
        track('n'); // どのリンクから来た人がエントリーしたか (匿名)
        jset(HANDLE, { sns: b.sns, user: b.user });
        const all = jget(REG, {}); all[next] = { runId: mine.id, gen: mine.rec.gen, fp: j.fp, at: Date.now() }; jset(REG, all);
        toast(srv === 'has' ? tr('📥 エントリーを置き換えました', '📥 Your entry was replaced') : tr(`📥 Race Day #${numOf(next)} にエントリーしました`, `📥 Entered in Race Day #${numOf(next)}`));
        close(); this.loadEntries();
      } catch (e) { toast(e.message); sending = false; update(); }
    });
    back.append(el('div', { class: 'modal' },
      el('h3', {}, tr(`📥 Race Day #${numOf(next)} にエントリー`, `📥 Enter Race Day #${numOf(next)}`)),
      el('p', {}, tr(`レーサー: ${mine.name} · ${genLabel(mine.rec.gen)} · このレース (${race.distance} m) で ${fmtT(mine.rec.cross)}`, `Racer: ${mine.name} · gen ${mine.rec.gen} · ${fmtT(mine.rec.cross)} on this ${race.distance} m race`)),
      el('label', { class: 'on-field' }, el('span', {}, 'SNS'), sns),
      el('label', { class: 'on-field' }, el('span', {}, tr('名前', 'Name')), user),
      err, status,
      el('p', { class: 'dim ch-send-note' }, tr(
        'エントリーは1つの端末から1体だけです。送り直すと前のエントリーと置き換わります。一覧の「🗑 取り消す」で取り消せます。次のレースの顔ぶれは接戦になるようにシミュレーションで選ぶので、必ず出られるとは限りません。',
        "One racer per device. Sending again replaces your entry, and 🗑 Withdraw removes it. The next lineup is picked by simulation for a close race, so entering doesn't guarantee a spot.")),
      el('p', { class: 'dim ch-send-note' }, tr(
        '公開されるもの: SNS とユーザー名 (入れた場合)・体・進化の種・この世代の脳。動画に出す前に、体と種から進化をやり直して同じ脳になるか確かめます。ログインはありません。',
        "What becomes public: the SNS and username (if you enter them), your body, the evolution seed and this generation's brain. Before a racer goes into a video, its evolution is re-run from the body and seed to check it. There's no login.")),
      el('div', { class: 'modal-actions' }, el('button', { class: 'btn ghost', onclick: close }, tr('やめる', 'Cancel')), ok)));
    back.addEventListener('pointerdown', e => { if (e.target === back) close(); });
    document.body.append(back);
    update();
    online.fetchMyRaceEntry(next, raceSettings(race)).then(e => {
      if (closed) return;
      cur = e; srv = e ? 'has' : 'none';
      update();
    }).catch(() => { if (!closed) { srv = 'unknown'; update(); } });
  }
  async deleteMine() {
    const race = this.race;
    if (!race) return;
    const yes = await confirmDialog(
      tr(`🗑 Race Day #${numOf(race.next)} のエントリーを取り消す`, `🗑 Withdraw from Race Day #${numOf(race.next)}`),
      tr('エントリーを取り消します。この端末のレーサーは残るので、あとでエントリーし直せます。', 'This withdraws your entry. Your racer stays on this device, so you can enter again later.'),
      tr('取り消す', 'Withdraw'), true);
    if (!yes || this.race !== race) return;
    try {
      await online.deleteRaceEntry(race.next, online.myEntryKey());
      const all = jget(REG, {}); delete all[race.next]; jset(REG, all);
      toast(tr('🗑 エントリーを取り消しました', '🗑 Entry withdrawn'));
    } catch (e) { toast(e.message); }
    if (this.race === race) this.loadEntries();
  }
}

/** レースのカード (ホームと一覧) */
export function raceCard(r, onOpen) {
  const isNew = Date.now() - Date.parse(r.release) < 36 * 3600 * 1000;
  const chips = el('span', { class: 'rc-card-chips' }, ...(r.racers || []).map(x => el('i', { class: 'rc-chip', style: `background:hsl(${x.hue} 80% 60%)` })));
  const w = r.winner;
  return el('button', { class: 'ch-card rc-card', onclick: onOpen },
    el('span', { class: 'rc-card-head' }, '🏁'),
    el('span', { class: 'ch-card-tag' }, `Race Day #${numOf(r.id)}`, isNew ? el('i', { class: 'ch-new' }, 'NEW') : null),
    el('span', { class: 'ch-card-goal' }, tr(`${r.distance} m・${(r.racers || []).length}体`, `${r.distance} m · ${(r.racers || []).length} racers`)),
    chips,
    el('span', { class: 'ch-card-sub' }, w ? tr(`勝者 ${w.tag} ${fmtT(w.cross)}`, `winner ${w.tag} ${fmtT(w.cross)}`) : ''));
}
