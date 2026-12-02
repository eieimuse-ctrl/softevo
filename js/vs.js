/* =====================================================================
   SoftEvo — vs.js
   🏁 勝負の画面: どの勝負もここから
     あなた (生き物のページの生き物 / マイ生物から選ぶ / 名前を打つ)
     × だれと (友だちの名前・動画の生き物・Race Day の顔ぶれ・マイ生物・6体まで並べる かけっこ)
   ・名前の相手は「あなたと同じ世代まで」育てる。物理と進化は決定論的なので、同じ名前・同じ世代なら
     だれの端末でも同じ生き物・同じ勝負になる (?vs=OLIVER,EMMA&gen=20 のリンクで、そのまま見られる)
   ・名前どうし・マイ生物どうしは 5 m の旗まで。動画の生き物はその回の旗と世界、Race Day はその距離と世界
   ===================================================================== */
import { DEFAULT_SETTINGS } from './sim.js';
import { Theater } from './theater.js';
import { drawThumb } from './world.js';
import { $, el, toast } from './ui.js';
import * as store from './store.js';
import { track } from './track.js';
import { tr, isEn, genLabel } from './i18n.js';
import { envOf } from './challenge-core.js';
import { loadIndex, isOpen, loadChallenge } from './challenge.js';
import { loadRaceIndex, isOpen as raceIsOpen, loadRace } from './race.js';
import { raceEnv } from './race-core.js';
import { creatureFromName } from './name-core.js';
import { validateName } from './name.js';
import { NAME_SETTINGS, FIRST_GEN, QUICK_FLAG_CM, growName, stopGrowing, raceLanes, raceCard, metricText, fmtM } from './creature.js';

const SHARE_BASE = 'https://eieimuse-ctrl.github.io/softevo/';
const HUE_YOU = 315, HUES = [210, 40, 150, 270, 0, 100];
const QUICK_ENV = { ...envOf(NAME_SETTINGS) };
/** リンクにできる世代の上限 (受け取った人の端末で、2つの名前をその世代まで育てて見せるので) */
export const MAX_VS_GEN = 500;
const VIDEO_RE = /^#(\d{3})$/; // 動画の生き物はリンクで #013 (名前の「013」とまちがえないように)
const VIDEO_CHIPS = 6;
const ordinal = n => `${n}${[, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'}`;
const isNamed = r => r.kind === 'name' || (r.kind === 'run' && r.fromName);
const timeOf = r => (r.cross != null ? tr(`${r.cross.toFixed(2)} 秒`, `${r.cross.toFixed(2)} s`) : fmtM(r.dist));
const dur = s => (s < 60 ? tr(`${Math.ceil(s)}秒`, `${Math.ceil(s)} s`) : tr(`${Math.ceil(s / 60)}分`, `${Math.ceil(s / 60)} min`));

/** 生き物 (マイ生物の保存データ、または生き物のページの run) → レーサー */
export function runRacer(d, you = false) {
  if (!d) return null;
  const named = !!d.fromName, nb = d.nm && d.nm.best;
  const dec = g => (typeof g === 'string' ? store.b64ToF32(g) : g);
  const best = named && nb ? { gen: nb.gen, value: nb.dist, g: dec(nb.g) }
    : d.best && d.best.g ? { gen: d.best.gen, value: d.best.fitness, g: dec(d.best.g) } : null;
  if (!best) return null;
  const gen = d.history ? (d.history.length ? d.history[d.history.length - 1].gen : 0) : (d.gen ?? 0);
  return { kind: 'run', id: d.id, name: d.name, key: named ? d.fromName.key : null, fromName: named, bp: d.blueprint, settings: { ...DEFAULT_SETTINGS, ...d.settings }, g: best.g, best, gen, label: d.name, you };
}
/** 名前のレーサー (第 gen 世代まで育てた、いちばんの脳) */
async function nameRacer(name, gen, onProgress, you = false) {
  const r = await growName(name, gen, onProgress);
  return { kind: 'name', name: r.c.name, key: r.c.key, fromName: true, bp: r.c.bp, settings: { ...NAME_SETTINGS }, g: r.best.g, best: r.best, gen, label: r.c.name, you };
}
/** 動画の生き物 (挑戦のデータ): その回の旗と世界で。公開前の回は出さない */
export async function videoRace(id) {
  const c = (await loadIndex()).find(x => x.id === id);
  if (!c || !isOpen(c)) throw new Error('closed');
  const ch = await loadChallenge(id), S = { ...DEFAULT_SETTINGS, ...ch.settings };
  const name = `#${ch.id}${ch.name ? ` ${ch.name}` : ''}`;
  return { racer: { kind: 'video', id: ch.id, name, bp: ch.blueprint, settings: S, g: ch.genomes[String(ch.record.gen)], gen: ch.record.gen, label: `${name} · ${genLabel(ch.record.gen)}` }, goal: ch.goal * 100, env: { ...envOf(S) } };
}
const sameFinish = (a, b) => (a.cross != null && b.cross != null ? Math.abs(a.cross - b.cross) < 1e-9 : a.cross == null && b.cross == null && Math.abs(a.dist - b.dist) < 1e-6);

export class VsUI {
  /** hooks: { back(from), openName(name), openChallenge(id), openRace(id), arena(runId), evolve(runId) } */
  constructor(hooks) {
    this.hooks = hooks;
    this.theater = new Theater($('#vs-canvas'), { onFinish: () => this.showResult(), wheel: false });
    this.me = null; this.from = 'home'; this.race = null; this.link = null; this.lastPick = null;
    this.runToken = 0; this.pickToken = 0; this.picking = false; this.moreVids = false; this.rows = null;
    $('#vs-back').addEventListener('click', () => this.hooks.back(this.from));
  }

  // ─── 開く・閉じる ───
  /** o: { me: { run } (生き物のページから), from: 'lab'|'home'|'link', vs: [A, B], gen, pick: { kind: 'video'|'raceday', id, name } (相手が決まっている) } */
  open(o = {}) {
    stopGrowing();
    this.runToken++;
    this.from = o.from || 'home'; this.race = null; this.link = null; this.lastPick = null; this.picking = false; this.moreVids = false; this.pending = null;
    this.hideStage();
    this.me = o.me && o.me.run ? runRacer(o.me.run, true) : null;
    if (!this.me && !o.vs) { // ホームから: いちばん新しいマイ生物 (なければ名前を打つ)
      for (const m of store.listRuns()) { const r = runRacer(store.loadRun(m.id), true); if (r) { this.me = r; break; } }
    }
    if (o.pick && !o.vs) { // ホームの「この生き物と勝負」: あなたがいればすぐ勝負、いなければ名前を打ったら勝負
      const p = o.pick;
      this.lastPick = p.kind === 'raceday' ? () => this.raceDay(p.id) : () => this.raceVideo(p.id);
      this.pending = p.kind === 'raceday' ? tr(`Race Day #${+p.id} の顔ぶれ`, `the Race Day #${+p.id} lineup`) : `#${p.id}${p.name ? ` ${p.name}` : ''}`;
    }
    if (o.vs) this.openLink(o.vs, o.gen);
    else { this.renderMe(); this.renderPick(); this.clearURL(); if (this.pending && this.me) this.lastPick(); }
    $('.vs-body').classList.toggle('vs-linkmode', !!this.link); // 送られた勝負は、まず勝負を見せる
    window.scrollTo({ top: 0 });
  }
  leave() { stopGrowing(); this.runToken++; this.theater.main = null; this.clearURL(); }
  frame(dt) {
    if (!this.theater.main) return;
    try { this.theater.update(dt); this.theater.render(); } catch (e) { console.error('[softevo] vs', e); this.theater.main = null; }
  }
  hideStage() {
    $('#vs-stage-wrap').classList.add('hidden');
    $('#vs-result').classList.add('hidden');
    this.theater.main = null;
    this.wait(null);
  }

  // ─── あなた ───
  renderMe() {
    const box = $('#vs-me'), L = this.link;
    box.innerHTML = '';
    if (this.me) {
      const cv = el('canvas', { class: 'vs-thumb' }), m = this.me;
      box.append(el('div', { class: 'vs-me-card' }, cv,
        el('div', { class: 'vs-me-info' },
          el('small', { class: 'dim' }, tr('あなた', 'You')),
          el('b', {}, m.name, el('span', { class: 'run-mark' }, m.fromName ? '🧬' : '✏')),
          el('small', { class: 'vs-me-meta' }, ...(m.kind === 'name' ? [tr('名前から', 'from the name'), tr(`${genLabel(m.gen)}まで育てて走る`, `grown to gen ${m.gen}`)] : [genLabel(m.gen), `${tr('いちばん', 'best')} ${metricText(m, m.best.value)}`]).flatMap((t, i) => (i ? [' ', el('span', {}, t)] : [el('span', {}, t)])))),
        el('button', { class: 'btn ghost small', type: 'button', onclick: () => { this.picking = !this.picking; this.renderMe(); } }, this.picking ? tr('とじる', 'Close') : tr('変える', 'Change'))));
      requestAnimationFrame(() => drawThumb(cv, m.bp));
    } else {
      // 送られた勝負: 見終えるまでは、どちらが勝つか書かない
      const t = L && L.target && L.shown ? L.target.name : null;
      box.append(el('div', { class: 'vs-me-card vs-me-empty' },
        el('div', { class: 'vs-me-info' },
          el('b', {}, L ? (t ? tr(`🧬 あなたの名前で ${t} に挑戦`, `🧬 Take on ${t} with your name`) : tr('🧬 あなたの名前なら？', '🧬 What about your name?'))
            : this.pending ? tr(`🧬 名前を打つと、その生き物が ${this.pending} と勝負`, `🧬 Type your name — its creature races ${this.pending}`) : tr('🧬 まず、あなたの名前を打ってね', '🧬 First, type your name')),
          el('small', {}, L ? tr(`名前を打つと、その名前から生まれた生き物が同じ${genLabel(L.gen)}まで育って勝負します`, `Type your name: the creature born from it grows to the same gen ${L.gen} and races`)
            : this.pending ? tr(`名前から体が生まれ、${genLabel(FIRST_GEN)}まで進化して走ります (数秒)`, `A body grows from your name and evolves to gen ${FIRST_GEN} first (a few seconds)`) : tr('その名前から生まれた生き物が、あなたの代わりに走ります', 'The creature born from your name races for you')))));
      this.picking = true;
    }
    if (this.picking) box.append(this.mePicker());
  }
  /** あなたを変える: マイ生物から / 名前で。勝負の途中なら、同じ相手ともう一度 */
  mePicker() {
    const wrap = el('div', { class: 'vs-picker' });
    const pickMe = r => { this.me = r; this.picking = false; this.pending = null; this.renderMe(); this.renderPick(); if (this.lastPick) this.lastPick(); };
    const mine = store.listRuns().filter(m => !this.me || m.id !== this.me.id);
    if (mine.length) {
      wrap.append(el('small', { class: 'dim' }, tr('マイ生物から', 'From My creatures')));
      const chips = el('div', { class: 'vs-chips' });
      for (const m of mine.slice(0, 12)) chips.append(el('button', { class: 'chip-btn', type: 'button', onclick: () => { const r = runRacer(store.loadRun(m.id), true); if (!r) return toast(tr('まだ育っていません', "It hasn't evolved yet")); pickMe(r); } }, `${m.name} ${m.nameKey ? '🧬' : '✏'}`));
      wrap.append(chips);
    }
    const btn = this.link && !this.me ? tr('▶ 挑戦', '▶ Take them on') : this.pending && !this.me ? tr('▶ 勝負', '▶ Race') : this.lastPick ? tr('▶ これで勝負', '▶ Race with it') : tr('これにする', 'Use it');
    wrap.append(this.nameForm('vs-me-name', this.me || mine.length ? tr('名前で', 'Or a name') : tr('あなたの名前', 'Your name'), btn, v => {
      const gen = this.link ? this.link.gen : FIRST_GEN; // 打った名前は、生まれたとき (第20世代) で。リンクから来た人はリンクの世代で
      pickMe({ kind: 'name', name: v.c.name, key: v.c.key, fromName: true, bp: v.c.bp, settings: { ...NAME_SETTINGS }, gen, label: v.c.name, you: true });
    }));
    return wrap;
  }
  /** 名前の欄 (確かめる・🎲・ボタン) */
  nameForm(id, label, btn, onOk) {
    const inp = el('input', { id, class: 'on-input nm-input', type: 'text', maxlength: 20, autocapitalize: 'words', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', placeholder: tr('名前', 'a name'), 'aria-label': label || tr('友だちの名前', "A friend's name") });
    const err = el('p', { class: 'nm-err' });
    const go = () => { const v = validateName(inp.value); if (v.err) { err.textContent = v.err; return; } err.textContent = ''; inp.blur(); onOk(v); };
    inp.addEventListener('input', () => { err.textContent = ''; });
    const form = el('form', { class: 'nm-form vs-form', autocomplete: 'off', onsubmit: e => { e.preventDefault(); go(); } },
      inp,
      el('button', { class: 'btn ghost dice-btn', type: 'button', title: tr('ランダムな名前', 'Random name'), 'aria-label': tr('ランダムな名前', 'Random name'), onclick: () => { inp.value = store.randomName(); err.textContent = ''; } }, '🎲'),
      el('button', { class: 'btn primary', type: 'submit' }, btn));
    return el('div', { class: 'vs-name' }, label ? el('small', { class: 'dim' }, label) : null, form, err);
  }
  focusMe() { const i = $('#vs-me-name'); if (i) i.focus(); $('#vs-me').scrollIntoView({ behavior: 'smooth', block: 'center' }); }

  // ─── だれと勝負？ ───
  async renderPick() {
    const box = $('#vs-pick'), token = ++this.pickToken;
    box.innerHTML = '';
    const G = this.me ? this.me.gen : this.link ? this.link.gen : FIRST_GEN;
    const sec = (cls, title, note, ...body) => el('section', { class: `vs-sec ${cls}` }, el('h4', {}, title), note ? el('small', { class: 'dim' }, note) : null, ...body);
    box.append(el('h3', { class: 'vs-h' }, tr('だれと勝負？', 'Race against…')));
    box.append(sec('vs-sec-friend', tr('👥 友だちの名前', "👥 A friend's name"), tr(`同じ${genLabel(G)}まで育てて、5 m の旗まで。同じ名前と世代なら、だれの端末でも同じ勝負`, `grown to the same gen ${G}, to a 5 m flag. Same names and gens give the same race on any phone`),
      this.nameForm('vs-friend', null, tr('▶ 勝負', '▶ Race'), v => this.raceName(v.c.name))));
    const vids = el('div', { class: 'vs-chips' }), day = el('div', { class: 'vs-day' });
    box.append(sec('vs-sec-video', tr('🎬 動画の生き物', '🎬 Creatures from the videos'), tr('その回の旗と世界で。動画と同じ記録の脳', "on that episode's flag and world, with the brain from the video"), vids));
    box.append(day);
    const others = store.listRuns().filter(m => !this.me || m.id !== this.me.id);
    if (others.length) {
      const mine = el('div', { class: 'vs-chips' });
      for (const m of others.slice(0, 12)) mine.append(el('button', { class: 'chip-btn', type: 'button', onclick: () => this.raceMine(m.id) }, `${m.name} ${m.nameKey ? '🧬' : '✏'}`));
      box.append(sec('vs-sec-mine', tr('🧬 マイ生物', '🧬 My creatures'), tr('それぞれのいちばんの脳で、5 m の旗まで', 'each with its best brain, to a 5 m flag'), mine));
    }
    box.append(el('button', { class: 'btn ghost vs-arena', type: 'button', onclick: () => this.hooks.arena(this.me && this.me.kind === 'run' ? this.me.id : null) }, tr('🏃 6体まで並べる・地形を変える (かけっこ)', '🏃 Line up to 6 · change the terrain (Race)')));
    // 動画の生き物・Race Day (届いたら)
    try {
      const list = (await loadIndex()).filter(c => isOpen(c)).sort((a, b) => b.ep - a.ep);
      if (token !== this.pickToken) return;
      this.fillVids(vids, list);
    } catch { if (token === this.pickToken) vids.append(el('small', { class: 'dim' }, tr('読み込めませんでした', "Couldn't load them"))); }
    try {
      const races = (await loadRaceIndex()).filter(r => raceIsOpen(r)).sort((a, b) => b.id.localeCompare(a.id));
      if (token !== this.pickToken || !races.length) return;
      const r = races[0], n = (r.racers || []).length;
      day.append(sec('vs-sec-day', tr(`🏁 Race Day #${+r.id} の顔ぶれ`, `🏁 The Race Day #${+r.id} lineup`), tr(`${r.distance} m・${n}体と同時に (動画のレースと同じ)`, `${r.distance} m with all ${n} at once (the same race as the video)`),
        el('button', { class: 'btn gold small', type: 'button', onclick: () => this.raceDay(r.id) }, tr('▶ 顔ぶれと勝負', '▶ Race the lineup'))));
    } catch { /* なくてもよい */ }
  }
  fillVids(box, list) {
    box.innerHTML = '';
    if (!list.length) { box.append(el('small', { class: 'dim' }, tr('まだありません', 'None yet'))); return; }
    const shown = this.moreVids ? list : list.slice(0, VIDEO_CHIPS);
    for (const c of shown) box.append(el('button', { class: `chip-btn${c === list[0] ? ' dice' : ''}`, type: 'button', title: (isEn ? c.sub : c.subJa || c.sub) || '', onclick: () => this.raceVideo(c.id) }, `#${c.id}${c.name ? ` ${c.name}` : ''}`));
    if (list.length > shown.length) box.append(el('button', { class: 'chip-btn vs-more', type: 'button', onclick: () => { this.moreVids = true; this.fillVids(box, list); } }, tr(`…ほか${list.length - shown.length}回`, `…${list.length - shown.length} more`)));
  }

  // ─── 勝負する ───
  needMe() {
    if (this.me) return false;
    toast(tr('まず「あなた」を決めてね (名前を打つか、マイ生物から)', 'Pick "You" first (type a name or choose a creature)'));
    this.focusMe();
    return true;
  }
  /** あなた (名前なら、その世代まで育てる) */
  meRacer() {
    const m = this.me;
    return m.kind === 'name' ? this.grow([{ name: m.name, gen: m.gen, you: true }]).then(a => a[0]) : Promise.resolve(m);
  }
  /** 名前をいっしょに育てる (待つあいだは、生まれた体と進み具合) */
  grow(list) {
    this.waitRows(list);
    return Promise.all(list.map((it, i) => nameRacer(it.name, it.gen, (d, t) => this.waitTick(i, d, t), !!it.you).then(r => { this.waitTick(i, it.gen, it.gen); return r; })));
  }
  raceName(name) {
    if (this.needMe()) return;
    this.lastPick = () => this.raceName(name);
    const me = this.me, N = me.gen;
    this.run(async () => {
      const list = [...(me.kind === 'name' ? [{ name: me.name, gen: N, you: true }] : []), { name, gen: N }];
      const g = await this.grow(list), them = g[g.length - 1];
      return { racers: [me.kind === 'name' ? g[0] : me, them], goal: QUICK_FLAG_CM, env: QUICK_ENV, ctx: { kind: 'name', name: them.name } };
    });
  }
  raceVideo(id) {
    if (this.needMe()) return;
    this.lastPick = () => this.raceVideo(id);
    this.run(async () => {
      const [me, v] = await Promise.all([this.meRacer(), videoRace(id)]);
      return { racers: [me, v.racer], goal: v.goal, env: v.env, ctx: { kind: 'video', id: v.racer.id } };
    });
  }
  raceDay(id) {
    if (this.needMe()) return;
    this.lastPick = () => this.raceDay(id);
    this.run(async () => {
      const [me, race] = await Promise.all([this.meRacer(), loadRace(id)]);
      const them = race.racers.map(r => { const nm = `${r.tag} ${isEn ? r.name : r.nameJa || r.name}`; return { kind: 'raceday', name: nm, bp: r.blueprint, settings: r.settings, g: r.genome, label: nm, hue: r.hue }; });
      return { racers: [me, ...them], goal: race.distance * 100, env: raceEnv(race), ctx: { kind: 'raceday', id: race.id } };
    });
  }
  raceMine(id) {
    if (this.needMe()) return;
    const them = runRacer(store.loadRun(id));
    if (!them) { toast(tr('まだ育っていません', "It hasn't evolved yet")); return; }
    this.lastPick = () => this.raceMine(id);
    this.run(async () => ({ racers: [await this.meRacer(), them], goal: QUICK_FLAG_CM, env: QUICK_ENV, ctx: { kind: 'mine', id } }));
  }
  /** 勝負のリンク (?vs=A,B&gen=N): 送った人の勝負を、そのまま見せる。見終えたら「あなたの名前で挑戦」 */
  openLink(tokens, gen) {
    const [a, b] = tokens;
    this.link = { a, b, gen, target: null, shown: false };
    this.me = null;
    this.renderMe(); this.renderPick();
    this.run(async () => {
      const vid = VIDEO_RE.test(b) ? b.match(VIDEO_RE)[1] : null;
      if (vid) {
        const [[A], v] = await Promise.all([this.grow([{ name: a, gen }]), videoRace(vid)]);
        return { racers: [{ ...A, hue: HUE_YOU }, v.racer], goal: v.goal, env: v.env, ctx: { kind: 'video', id: v.racer.id, link: true },
          onRace: () => { this.link.target = { name: v.racer.name }; this.lastPick = () => this.raceVideo(v.racer.id); } };
      }
      const [A, B] = await this.grow([{ name: a, gen }, { name: b, gen }]);
      return { racers: [{ ...A, hue: HUE_YOU }, B], goal: QUICK_FLAG_CM, env: QUICK_ENV, ctx: { kind: 'name', name: B.name, link: true },
        onRace: R => { const w = R.all[0].name; this.link.target = { name: w }; this.lastPick = () => this.raceName(w); } };
    });
  }
  /** build → { racers, goal, env, ctx, onRace? }。新しい勝負を始めたら、前の準備はやめる */
  async run(build) {
    stopGrowing();
    const token = ++this.runToken;
    this.race = null;
    $('#vs-stage-wrap').classList.remove('hidden');
    $('#vs-result').classList.add('hidden');
    $('#vs-head').textContent = '';
    this.theater.main = null;
    const cv = $('#vs-canvas'); cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); // 前の勝負の絵を残さない
    this.wait(tr('準備中…', 'Getting ready…'));
    requestAnimationFrame(() => $('#vs-stage-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' }));
    let spec;
    try { spec = await build(); } catch (e) {
      if (token !== this.runToken) return;
      this.wait(null);
      if (e && e.message === 'stopped') return;
      if (e && e.message === 'closed') { toast(tr('その回は、まだ公開前です', "That episode isn't out yet")); return; }
      console.error(e); toast(tr('読み込めませんでした', "Couldn't load it"));
      return;
    }
    if (token !== this.runToken) return;
    if (this.me && this.picking) { this.picking = false; this.renderMe(); } // 相手を選んだので「あなたを変える」はたたむ
    const racers = spec.racers.map((r, i) => ({ ...r, hue: r.hue ?? (r.you ? HUE_YOU : HUES[(i - 1 + HUES.length) % HUES.length]) }));
    const R = raceLanes(racers, spec.goal, spec.env);
    this.race = { ...R, ctx: spec.ctx, racers };
    if (spec.onRace) spec.onRace(this.race);
    this.wait(null);
    $('#vs-head').textContent = this.headLine();
    this.play();
    track('r'); // どのリンクから来た人が勝負したか (匿名)
    this.setURL();
  }
  play() {
    const R = this.race, main = Math.max(0, R.racers.findIndex(r => r.you));
    $('#vs-result').classList.add('hidden');
    this.theater.setRun(R.lanes[main].bp, R.lanes[main].layout);
    this.theater.play({ kind: 'lanes', lanes: R.lanes, map: true, main });
  }
  headLine() {
    const R = this.race, rs = R.racers, c = R.ctx, D = tr(`${R.D / 100} m の旗まで`, `to a ${R.D / 100} m flag`);
    if (c.kind === 'raceday') return `${rs[0].name} vs ${tr(`Race Day #${+c.id} の顔ぶれ (${rs.length - 1}体)`, `the Race Day #${+c.id} lineup (${rs.length - 1})`)} · ${D}`;
    const same = rs.length === 2 && rs.every(r => r.kind === 'name' || r.kind === 'run') && rs[0].gen === rs[1].gen;
    return `${rs.map(r => r.name).join(' vs ')}${same ? tr(` · どちらも${genLabel(rs[0].gen)}`, ` · both gen ${rs[0].gen}`) : ''} · ${D}`;
  }
  wait(msg) {
    const w = $('#vs-wait');
    w.innerHTML = '';
    this.rows = null;
    if (msg) w.append(el('b', {}, msg));
    w.classList.toggle('hidden', !msg);
  }
  waitRows(list) {
    const w = $('#vs-wait');
    w.innerHTML = '';
    w.classList.remove('hidden');
    w.append(el('b', {}, list.length > 1 ? tr('名前から生まれた体を、同じ世代まで進化させています', 'Evolving the bodies born from the names to the same generation') : tr('名前から生まれた体を進化させています', 'Evolving the body born from the name')));
    this.rows = list.map(it => {
      const c = creatureFromName(it.name), cv = el('canvas', { class: 'vs-wthumb' }), bar = el('i'), num = el('small', {}, `0 / ${it.gen}`);
      w.append(el('div', { class: 'vs-wrow' }, cv, el('span', { class: 'vs-wname' }, c ? c.name : it.name), el('span', { class: 'vs-wbar' }, bar), num));
      if (c) requestAnimationFrame(() => drawThumb(cv, c.bp, { pad: 6 }));
      return { bar, num, t0: performance.now() };
    });
  }
  waitTick(i, d, t) {
    const r = this.rows && this.rows[i];
    if (!r) return;
    r.bar.style.width = `${Math.min(100, (100 * d) / Math.max(1, t))}%`;
    const sec = (performance.now() - r.t0) / 1000, left = d > 2 && d < t ? (sec / d) * (t - d) : 0;
    r.num.textContent = `${Math.min(d, t)} / ${t}${left > 8 ? tr(` · あと約${dur(left)}`, ` · ~${dur(left)} left`) : ''}`;
  }

  // ─── 結果 ───
  showResult() {
    const R = this.race, box = $('#vs-result');
    if (!R) return;
    const [w, second] = R.all, you = R.you, tie = !!second && sameFinish(w, second), n = R.all.length, secs = R.env.evalSeconds;
    let head;
    if (tie) head = tr('🤝 引き分け！', '🤝 A dead heat!');
    else if (you && w === you) head = tr(`🏁 ${you.name} の勝ち！`, `🏁 ${you.name} wins!`);
    else if (you && n > 2) head = tr(`${you.name} は ${R.all.indexOf(you) + 1}位 (${n}体中)`, `${you.name} placed ${ordinal(R.all.indexOf(you) + 1)} of ${n}`);
    else head = you ? tr(`${w.name} の勝ち`, `${w.name} wins`) : tr(`🏁 ${w.name} の勝ち！`, `🏁 ${w.name} wins!`);
    let sub = w.cross != null ? tr(`${n > 2 ? `1位 ${w.name} · ` : ''}${R.D / 100} m の旗まで ${w.cross.toFixed(2)} 秒`, `${n > 2 ? `1st ${w.name} · ` : ''}${R.D / 100} m flag in ${w.cross.toFixed(2)} s`)
      : tr(`だれも旗に届かず。${secs}秒で ${fmtM(w.dist)} がいちばん`, `Nobody reached the flag. ${fmtM(w.dist)} in ${secs} s was the farthest`);
    if (!tie && n === 2 && w.cross != null && second.cross != null) sub += tr(` · ${(second.cross - w.cross).toFixed(2)} 秒差`, ` · by ${(second.cross - w.cross).toFixed(2)} s`);
    const same = tie && w.key && second.key && w.key === second.key;
    const fin = r => (r.broken ? tr('こわれた', 'broke') : r.cross != null ? timeOf(r) : tr(`ゴールできず (${secs}秒で ${fmtM(r.dist)})`, `didn't finish (${fmtM(r.dist)} in ${secs} s)`));
    const parts = [el('b', { class: 'nm-head' }, head), el('small', {}, sub)];
    if (same) parts.push(el('small', { class: 'vs-same' }, tr('同じ名前は同じ生き物。だから、まったく同時にゴールします', 'Same name, same creature — so they finish at exactly the same moment')));
    parts.push(el('ol', { class: 'vs-rank' }, ...R.all.map(r => el('li', { class: r.you ? 'you' : '' }, el('span', {}, r.name), el('span', {}, fin(r))))));
    if (this.canEvolve()) parts.push(el('small', { class: 'vs-hint' }, tr(`💡 ${you.name} はまだ${genLabel(this.me.gen)}。もっと進化させてから、もう一度勝負してみよう`, `💡 ${you.name} is only at gen ${this.me.gen}. Evolve it more, then race again`)));
    else if (this.lostAsName()) parts.push(el('small', { class: 'vs-hint' }, tr(`💡 ${you.name} は生まれたばかり (${genLabel(this.me.gen)})。マイ生物に入れて、もっと進化させてから、もう一度勝負してみよう`, `💡 ${you.name} was just born (gen ${this.me.gen}). Keep it, evolve it more, then race again`)));
    const ctx = this.ctxButton(), long = ctx && ctx.textContent.length > 15;
    parts.push(el('div', { class: `cp-actions vs-actions${ctx ? '' : ' solo'}${long ? ' stack' : ''}` },
      el('button', { class: 'btn primary', type: 'button', onclick: () => this.share() }, tr('📤 この勝負をシェア', '📤 Share this race')),
      el('button', { class: 'btn ghost', type: 'button', onclick: () => this.play() }, tr('↺ もう一度', '↺ Again')),
      ctx));
    box.innerHTML = '';
    box.append(...parts);
    box.classList.remove('hidden');
    if (this.link && !this.link.shown && R.ctx.link) { this.link.shown = true; if (!this.me) this.renderMe(); } // 見終えたので「あなたの名前で ○○ に挑戦」
  }
  /** 負けた相手が決まった生き物 (動画・Race Day・マイ生物) なら、あなたをもっと進化させれば勝てるかも */
  canEvolve() {
    const R = this.race, me = this.me;
    return !!(R && me && me.kind === 'run' && R.you && R.all[0] !== R.you && !sameFinish(R.all[0], R.you) && R.ctx.kind !== 'name');
  }
  /** 打った名前 (生まれたばかり) で、決まった生き物に負けた */
  lostAsName() {
    const R = this.race, me = this.me;
    return !!(R && me && me.kind === 'name' && !this.link && R.you && R.all[0] !== R.you && !sameFinish(R.all[0], R.you) && R.ctx.kind !== 'name');
  }
  /** 勝負のあとの、つぎの一手 */
  ctxButton() {
    const c = this.race.ctx, me = this.me;
    if (c.link && !me) return el('button', { class: 'btn gold', type: 'button', onclick: () => this.focusMe() }, tr('🧬 あなたの名前で挑戦', '🧬 Try your name'));
    if (me && me.kind === 'name') return el('button', { class: 'btn gold', type: 'button', onclick: () => this.hooks.openName(me.name) }, tr(`🧬 ${me.name} を育てる (マイ生物に)`, `🧬 Keep & grow ${me.name}`));
    if (this.canEvolve()) return el('button', { class: 'btn gold', type: 'button', onclick: () => this.hooks.evolve(me.id) }, tr(`▶ ${me.name} をもっと育てる`, `▶ Evolve ${me.name} more`));
    if (c.kind === 'video') return el('button', { class: 'btn gold', type: 'button', onclick: () => this.hooks.openChallenge(c.id) }, tr(`🏆 #${c.id} の順位・挑戦へ`, `🏆 #${c.id} board & challenge`));
    if (c.kind === 'raceday') return el('button', { class: 'btn gold', type: 'button', onclick: () => this.hooks.openRace(c.id) }, tr('📥 Race Day の画面へ', '📥 Go to Race Day'));
    if (c.kind === 'name') return el('button', { class: 'btn gold', type: 'button', onclick: () => this.hooks.openName(c.name) }, tr(`🧬 ${c.name} を育てる`, `🧬 Grow ${c.name}`));
    return null;
  }
  /** だれの端末でも同じになる勝負か (名前どうし・名前と動画の生き物) → リンク */
  linkFor() {
    const R = this.race;
    if (!R || R.racers.length !== 2) return null;
    const [a, b] = R.racers;
    if (!isNamed(a) || a.gen > MAX_VS_GEN) return null;
    if (b.kind === 'video') return { vs: [a.name, `#${b.id}`], gen: a.gen };
    return isNamed(b) && a.gen === b.gen ? { vs: [a.name, b.name], gen: a.gen } : null;
  }
  linkQuery(l) { return `vs=${l.vs.map(encodeURIComponent).join(',')}&gen=${l.gen}`; }
  setURL() {
    try {
      const u = new URL(location.href), l = this.linkFor();
      ['name', 'go', 'vs', 'gen'].forEach(k => u.searchParams.delete(k));
      const q = [u.searchParams.toString(), l ? this.linkQuery(l) : ''].filter(Boolean).join('&');
      history.replaceState(null, '', u.pathname + (q ? `?${q}` : ''));
    } catch { /* ignore */ }
  }
  clearURL() {
    try {
      const u = new URL(location.href);
      if (!u.searchParams.has('vs') && !u.searchParams.has('gen')) return;
      u.searchParams.delete('vs'); u.searchParams.delete('gen');
      const q = u.searchParams.toString();
      history.replaceState(null, '', u.pathname + (q ? `?${q}` : ''));
    } catch { /* ignore */ }
  }
  /** 📤 勝負の画像と文 (名前どうし・名前と動画の生き物なら、同じ勝負が見られるリンクつき) */
  async share() {
    const R = this.race;
    if (!R) return;
    const l = this.linkFor(), [w, second] = R.all, tie = !!second && sameFinish(w, second), c = R.ctx, n = R.all.length;
    const url = `${SHARE_BASE}?${l ? `${this.linkQuery(l)}&` : ''}src=share`;
    const both = l && l.vs[1][0] !== '#' ? tr(`どちらも${genLabel(l.gen)}まで進化`, `both evolved ${l.gen} generations`) : '';
    let title, head, foot, text;
    let sub = [w.cross != null ? tr(`${R.D / 100} m の旗まで ${w.cross.toFixed(2)} 秒`, `${R.D / 100} m in ${w.cross.toFixed(2)} s`) : tr(`${R.env.evalSeconds}秒で ${fmtM(w.dist)}`, `${fmtM(w.dist)} in ${R.env.evalSeconds} s`), both].filter(Boolean).join(' · ');
    if (c.kind === 'raceday') {
      const me = R.racers[0], place = Math.max(0, R.all.findIndex(r => r.you)) + 1;
      title = `${me.name}  vs  Race Day #${+c.id}`;
      head = place === 1 ? tr(`${me.name} の勝ち！`, `${me.name} wins!`) : tr(`${me.name} は ${place}位`, `${me.name} placed ${ordinal(place)}`);
      sub = tr(`${n}体で ${R.D / 100} m · 1位 ${w.name} ${timeOf(w)}`, `${n} racers · ${R.D / 100} m · 1st ${w.name} ${timeOf(w)}`);
      foot = tr('あなたの名前なら何位？', 'Where would YOUR name place?');
      text = tr(`Race Day #${+c.id} の顔ぶれと ${me.name} で勝負: ${place}位 🏁 あなたの名前なら何位？`, `I raced ${me.name} against the Race Day #${+c.id} lineup: ${ordinal(place)} place 🏁 Where would your name place?`);
    } else if (tie) {
      head = tr('引き分け！', 'A dead heat!');
      foot = tr('あなたの名前なら勝てる？', 'Can YOUR name win?');
      text = tr(`${R.all.map(r => r.name).join(' と ')} で勝負: 引き分け 🤝${both ? ` (${both})` : ''} あなたの名前なら？`, `${R.all.map(r => r.name).join(' vs ')}: a dead heat 🤝${both ? ` (${both})` : ''}. What about your name?`);
    } else if (c.kind === 'video') {
      const a = R.racers[0], v = R.racers[1], won = w.kind !== 'video';
      head = tr(`${w.name} の勝ち！`, `${w.name} wins!`);
      foot = tr(`あなたの名前は ${v.name} に勝てる？`, `Can YOUR name beat ${v.name}?`);
      text = won ? tr(`${a.name} が 動画の ${v.name} に勝った 🏁 あなたの名前でも勝てる？`, `${a.name} beat ${v.name} from the video 🏁 Can your name beat it too?`)
        : tr(`${a.name} で 動画の ${v.name} に挑戦したけど、負け 🏁 あなたの名前なら勝てる？`, `${a.name} took on ${v.name} from the video — and lost 🏁 Can your name beat it?`);
    } else {
      head = tr(`${w.name} の勝ち！`, `${w.name} wins!`);
      foot = tr(`あなたの名前は ${w.name} に勝てる？`, `Can YOUR name beat ${w.name}?`);
      text = tr(`${w.name} が ${second.name} に勝った 🏁${both ? ` (${both})` : ''} あなたの名前は ${w.name} に勝てる？`, `${w.name} beat ${second.name} 🏁${both ? ` (${both})` : ''}. Can your name beat ${w.name}?`);
    }
    let file = null;
    try { file = await raceCard({ race: R, title, head, sub, foot }); } catch (e) { console.error(e); }
    const copy = async () => { await navigator.clipboard.writeText(`${text} ${url}`); toast(tr('📋 リンクつきの文をコピーしました', '📋 Copied the text with the link')); };
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], text: `${text} ${url}` });
      else if (navigator.share) await navigator.share({ text, url });
      else { await copy(); if (file) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); } }
      track('h'); // シェア (匿名)
    } catch (e) { if (e && e.name !== 'AbortError') { try { await copy(); } catch { toast(url); } } }
  }
}

/** ?vs=A,B&gen=N を確かめる → { vs: [A, B], gen } か null (A は名前、B は名前か #NNN の動画の生き物) */
export function parseVsLink(vs, gen) {
  const parts = String(vs || '').split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length !== 2) return null;
  const a = validateName(parts[0]);
  if (a.err) return null;
  let b;
  if (VIDEO_RE.test(parts[1])) b = parts[1];
  else { const v = validateName(parts[1]); if (v.err) return null; b = v.name; }
  const g = parseInt(gen, 10);
  return { vs: [a.name, b], gen: Number.isFinite(g) ? Math.max(0, Math.min(MAX_VS_GEN, g)) : FIRST_GEN };
}
