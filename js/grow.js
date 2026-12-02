/* =====================================================================
   SoftEvo — grow.js  名前の生き物を育てる画面 (1本の道のまん中)
   ---------------------------------------------------------------------
   ・開いている間はずっと進化する (Worker)。舞台にはいつも48体の影が走っている
     生まれたばかりは最初の3世代を1世代ずつ全部見せ (観察)、そのあとは全力で進化しながら、
     ときどき最新の世代を影で見せる (そのたびに「全員つき」を2世代だけ頼む: その世代と、だれが子どもを残したか)
   ・第600世代で完成 (ランキングに出せるのは第600世代まで)
   ・進化するほど旗までのタイムが縮み、「いまエントリーすると○位」が上がっていく → 🏁 エントリー
   ===================================================================== */
import { brainLayout, FPS } from './sim.js';
import { envOf, fasterThan } from './challenge-core.js';
import { Stage } from './stage.js';
import { $, el, toast, fitCanvas, PAL } from './ui.js';
import { tr, genLabel, rankLabel } from './i18n.js';
import { WORLD, TOP, raceTitle } from './season.js';
import { rankFor, gapText, timeText } from './board.js';

export const MAX_GEN = 600;
const SLOW_GENS = 3;

export class Grow {
  /**
   * hooks: { race(), board() → { rows } | null, myEntry() → { name, cid, gen, cross, dist } | null,
   *          save(c, state), enter(c, best, form) → Promise, share(c, best), openBoard(), back(),
   *          openBrain() (🧠 脳を見る), edit(c) (設計した体を作りなおす) }
   * c: { name, key, bp, evoSeed, cid, design? }。エントリー中かどうかは cid (体 + 進化の種) で見分ける
   */
  constructor(hooks) {
    this.h = hooks;
    this.stage = new Stage($('#gw-stage'), { onDone: () => this.onStageDone(), onRunEnd: () => { this.say(); this.requestSnap(); } });
    this.c = null; this.w = null;
    $('#gw-pause').addEventListener('click', () => { this.userPaused = !this.userPaused; this.applyMode(); this.renderCtl(); this.say(); });
    $('#gw-pace').addEventListener('click', () => { this.setSlow(!this.slow, true); });
    $('#gw-enter').addEventListener('click', () => this.onEnterTap());
    $('#gw-share').addEventListener('click', () => this.best && this.h.share(this.c, this.best));
    $('#gw-board').addEventListener('click', () => this.h.openBoard());
    $('#gw-back').addEventListener('click', () => this.h.back());
    $('#gw-brain').addEventListener('click', () => { if (this.best) this.h.openBrain(); });
    $('#gw-edit').addEventListener('click', () => this.c && this.h.edit(this.c));
    $('#gw-form').addEventListener('submit', e => { e.preventDefault(); this.doEnter(); });
    document.addEventListener('visibilitychange', () => { if (this.w) { this.applyMode(); if (document.hidden) this.save(); } });
  }
  get active() { return !!this.w; }

  /** c: { name, key, bp, evoSeed }。saved: { gen, best: { gen, cross, dist, g }, hist } (続きから) */
  open(c, saved = null) {
    this.close();
    const race = this.h.race();
    this.c = c; this.race = race; this.flagCm = race.distance * 100;
    this.layout = brainLayout(c.bp, WORLD); this.env = envOf(WORLD);
    this.best = saved && saved.best ? saved.best : null;
    this.gen = saved ? saved.gen : -1;
    this.hist = saved && saved.hist ? saved.hist.slice() : [];
    this.done = this.gen >= MAX_GEN;
    this.userPaused = false; this.slow = !saved; this.userSlow = false;
    this.q = []; this.snapA = null; this.wantSnap = false; this.pending = null; this.ready = false; this.lastShown = null; this.lastSave = this.gen;
    this.lastPush = 0;
    this.stage.setCreature(c.bp, this.layout, this.env, this.flagCm, c.name, { design: c.design });
    this.stage.speed = 2;
    $('#gw-name').textContent = c.design ? `✏ ${c.name}` : c.name;
    $('#gw-edit').classList.toggle('hidden', !c.design);
    $('#gw-form').classList.add('hidden');
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.w = w;
    w.onmessage = ev => { if (this.w === w) this.onMsg(ev.data); };
    w.onerror = e => { console.error(e); toast(tr('進化エンジンでエラーが発生しました', 'The evolution engine hit an error')); };
    const replay = saved ? Math.min(MAX_GEN, saved.gen + 1) : 0;
    w.postMessage({ type: 'init', blueprint: c.bp, settings: WORLD, opts: { seed: c.evoSeed, challenge: this.flagCm, replay, full: false } });
    w.postMessage({ type: 'until', gen: MAX_GEN });
    if (!saved) { this.stage.bornT = 0; this.bornStart = performance.now(); }
    else {
      this.stage.bornT = null;
      this.stage.banner = tr(`続きから… (同じ名前・同じ進化を第${saved.gen}世代までやり直し中)`, `Resuming… (replaying the same evolution to gen ${saved.gen})`);
      if (this.best) this.stage.showIdle(this.best.g, tr(`いちばん (${genLabel(this.best.gen)})`, `Best (gen ${this.best.gen})`));
    }
    this.renderAll();
  }
  /** エントリー中の生き物なら、速くなった記録を自動でランキングへ (40秒に1回まで・閉じるときも) */
  autoPush(force = false) {
    const E = this.h.myEntry(), b = this.best;
    if (!E || !b || E.cid !== this.c.cid || b.gen === E.gen || !fasterThan(b, E)) return;
    if (!force && performance.now() - this.lastPush < 40e3) return;
    this.lastPush = performance.now();
    this.h.enter(this.c, b, {}, true).then(() => this.renderEntry()).catch(e => console.warn('[softevo] auto update', e));
  }
  close() {
    if (!this.w) return;
    this.autoPush(true);
    this.save();
    this.w.terminate(); this.w = null;
  }
  save() { if (this.c && this.gen >= 0) { this.h.save(this.c, { gen: this.gen, best: this.best, hist: this.hist }); this.lastSave = this.gen; } }

  // ─── Worker ───
  post(m) { if (this.w) this.w.postMessage(m); }
  onMsg(m) {
    if (m.type === 'replay') { this.stage.banner = tr(`続きから… 第${m.done} / ${m.total}世代`, `Resuming… gen ${m.done} / ${m.total}`); return; }
    if (m.type === 'ready') { this.ready = true; this.stage.banner = null; this.applyMode(); return; }
    if (m.type === 'gen') return this.onGen(m.s);
    if (m.type === 'mode' && m.mode === 'pause' && this.gen >= MAX_GEN) { this.done = true; if (this.snapA) { this.stage.play(this.snapA); this.lastShown = this.snapA; this.snapA = null; } this.renderAll(); }
  }
  /** いまの見せ方に合わせて Worker を動かす */
  applyMode() {
    if (!this.w || !this.ready || this.stage.bornT != null) return;
    if (this.userPaused || this.done || document.hidden) { this.post({ type: 'mode', mode: 'pause' }); return; }
    if (this.slow) { this.post({ type: 'full', on: true }); this.post({ type: 'mode', mode: 'watch' }); }
    else { this.post({ type: 'full', on: this.wantSnap }); this.post({ type: 'mode', mode: 'fast' }); if (!this.stage.busy) this.requestSnap(); }
  }
  setSlow(on, user = false) {
    if (user) this.userSlow = on;
    if (this.slow === on) return;
    this.slow = on; this.q = []; this.snapA = null; this.wantSnap = false; this.pending = null;
    this.applyMode(); this.renderCtl(); this.say();
  }
  /** 全力で回しながら、次に見せる世代を頼む (その世代と次の世代の全員) */
  requestSnap() {
    if (this.slow || this.wantSnap || this.pending || this.done || this.userPaused) return;
    this.wantSnap = true; this.snapA = null;
    this.post({ type: 'full', on: true });
  }
  onGen(s) {
    this.gen = s.gen;
    const m = s.ch;
    if (m && Number.isFinite(m.dist) && (!this.best || fasterThan(m, this.best))) this.best = { gen: s.gen, cross: m.cross, dist: m.dist, g: Float32Array.from(s.champ.genome) };
    if (m) this.hist.push([s.gen, m.cross, Math.round(m.dist)]);
    if (this.hist.length > MAX_GEN + 5) this.hist.splice(0, this.hist.length - MAX_GEN - 5);
    if (s.gen - this.lastSave >= 10) this.save();
    this.autoPush();
    if (s.gen >= MAX_GEN) this.done = true;
    if (s.pop) {
      if (this.slow) {
        this.q.push(s);
        const C = this.stage.cur;
        if (C && C.phase !== 'done' && s.gen === C.s.gen + 1) this.stage.setNext(s);
        this.feed();
      } else if (this.wantSnap) {
        if (!this.snapA) { this.snapA = s; if (this.done) { this.offer([this.snapA]); this.snapA = null; this.wantSnap = false; } }
        else { this.offer([this.snapA, s]); this.snapA = null; this.wantSnap = false; this.post({ type: 'full', on: false }); }
      }
    }
    this.renderAll();
  }
  play(s, s2) { this.stage.play(s, s2); this.lastShown = s; this.stage.speed = s.gen < SLOW_GENS ? 2 : 5; this.say(); }
  /** 届いた世代を、舞台が空いたら見せる */
  offer(pair) { if (this.stage.busy) this.pending = pair; else this.play(...pair); }
  /** 1世代ずつ: 見せ終わったら次の世代。見せ始めたら、その次の1世代を頼む */
  feed() {
    if (!this.slow || this.stage.busy) return;
    const s = this.q.shift();
    if (!s) return;
    this.play(s, this.q[0] && this.q[0].gen === s.gen + 1 ? this.q[0] : null);
    if (!this.userPaused && !this.done) this.post({ type: 'grant' });
  }
  onStageDone() {
    if (this.slow && !this.userSlow && this.stage.gen >= SLOW_GENS - 1) { this.setSlow(false); }
    if (this.slow) { if (this.q.length) this.feed(); else if (this.userPaused || this.done) this.replayLast(); return; }
    if (this.pending) { const p = this.pending; this.pending = null; this.play(...p); return; }
    if (this.userPaused || this.done || document.hidden) { this.replayLast(); return; }
    this.requestSnap();
  }
  /** 止まっているとき・完成したとき: 最後に見せた世代をもう一度 (影はいつも見えるように) */
  replayLast() { if (this.lastShown) this.stage.play(this.lastShown); }

  frame(dt) {
    if (!this.c) return;
    if (this.stage.bornT != null) {
      this.stage.bornT = (performance.now() - this.bornStart) / 2400;
      if (this.stage.bornT >= 1.15) { this.stage.bornT = null; this.say(); this.applyMode(); }
    }
    this.stage.update(dt);
    this.stage.render(dt);
  }

  // ─── 画面 ───
  renderAll() { this.renderInfo(); this.renderCtl(); this.renderEntry(); this.renderChart(); this.say(); $('#gw-brain').disabled = !this.best; }
  renderInfo() {
    const g = Math.max(0, this.gen);
    $('#gw-gen').textContent = this.done ? tr(`${genLabel(MAX_GEN)} · 完成！`, `Gen ${MAX_GEN} · complete!`) : this.gen < 0 ? tr('生まれたところ', 'Just born') : tr(`進化: ${genLabel(g)} / ${MAX_GEN}`, `Evolving: gen ${g} / ${MAX_GEN}`);
    $('#gw-bar').style.width = `${Math.min(100, (g / MAX_GEN) * 100).toFixed(1)}%`;
    const b = this.best;
    $('#gw-best').innerHTML = '';
    if (b) $('#gw-best').append(
      el('span', {}, tr(`${this.race.distance} m の旗まで`, `To the ${this.race.distance} m flag`)),
      el('b', {}, b.cross != null ? tr(`${b.cross.toFixed(2)} 秒`, `${b.cross.toFixed(2)} s`) : tr(`届かず ${(b.dist / 100).toFixed(1)} m`, `short: ${(b.dist / 100).toFixed(1)} m`)),
      el('small', {}, tr(`${genLabel(b.gen)}のいちばん`, `best of gen ${b.gen}`)));
    else $('#gw-best').append(el('span', {}, this.stage.bornT != null ? tr('まだ記録なし', 'No time yet') : tr('まだ記録なし (最初の12秒を走っています)', 'No time yet (running the first 12 seconds)')));
  }
  renderCtl() {
    $('#gw-pause').textContent = this.done ? tr('✓ 完成', '✓ Complete') : this.userPaused ? tr('▶ 進化を続ける', '▶ Keep evolving') : tr('⏸ 止める', '⏸ Pause');
    $('#gw-pause').disabled = this.done;
    $('#gw-pace').textContent = this.slow ? tr('⚡ どんどん進化', '⚡ Evolve fast') : tr('🐢 1世代ずつ見る', '🐢 One gen at a time');
    $('#gw-pace').classList.toggle('hidden', this.done);
  }
  /** 一言 (いまの場面に合わせて) */
  say() {
    const box = $('#gw-say'), C = this.stage.cur;
    let t;
    if (this.stage.bornT != null) t = this.c.design ? tr('あなたの設計した体ができていきます。脳はまだでたらめで、ちっとも歩けません', 'Your design comes to life. Its brain is random — it can\'t walk yet') : tr('名前から体ができていきます。脳はまだでたらめで、ちっとも歩けません', 'A body grows from the name. Its brain is random — it can\'t walk yet');
    else if (!this.ready && this.stage.banner) t = tr('前に育てたところまで、同じ進化をやり直しています', 'Replaying the same evolution up to where you left off');
    else if (this.done) t = this.c.design ? tr(`${genLabel(MAX_GEN)}で完成！ もっと上をねらうなら、✏ で体を作りなおしてみよう`, `Complete at gen ${MAX_GEN}! To climb higher, rework the body with ✏`) : tr(`${genLabel(MAX_GEN)}で完成！ もっと上をねらうなら、ほかの名前でも試してみよう (名前ごとに体が変わる)`, `Complete at gen ${MAX_GEN}! To climb higher, try another name (every name grows a different body)`);
    else if (this.userPaused) t = tr('止まっています。影は最後の世代のくり返し', 'Paused. The shadows replay the last generation');
    else if (C && C.phase !== 'run') t = tr(`選ばれる: 遠くまで進んだ体ほど子どもを多く残す (白く光る)。金色の${C.s.elites || 3}体はそのまま次へ。赤い影は消える`, `Selection: the farther a body got, the more children it leaves (white). The ${C.s.elites || 3} gold ones go on unchanged. Red ones are gone`);
    else if (C && C.s.gen === 0) t = tr('同じ体が48体。ちがうのは脳だけ (まだでたらめ)。12秒でどこまで進める？', '48 copies of the same body. Only the brains differ — all random. How far can each get in 12 s?');
    else if (C && this.slow) t = tr(`${genLabel(C.s.gen)}: よく進んだ体の脳を少しずつ変えた子どもたち。金色は前の世代の上位`, `Gen ${C.s.gen}: children of the best runners, each brain slightly changed. Gold = last gen's best`);
    else t = tr(`どんどん進化中。影は${genLabel(Math.max(0, this.stage.gen))}の48体。進化するほど速くなる → 順位が上がる`, `Evolving fast. The shadows are gen ${Math.max(0, this.stage.gen)}'s 48 tries. The more it evolves, the faster it gets → the higher it ranks`);
    if (t !== this.lastSay) { box.textContent = t; this.lastSay = t; }
  }
  /** ランキングでの位置と、エントリーのボタン */
  renderEntry() {
    const b = this.best, B = this.h.board(), E = this.h.myEntry(), race = this.race;
    const btn = $('#gw-enter'), rk = $('#gw-rank'), gap = $('#gw-gap'), note = $('#gw-note');
    gap.textContent = ''; note.textContent = '';
    $('#gw-share').disabled = !b;
    if (!b) { rk.textContent = tr('最初の12秒が終わると、順位が出ます', 'Your rank shows after the first 12 seconds'); btn.textContent = tr('🏁 エントリー (1世代走ってから)', '🏁 Enter (after one generation)'); btn.disabled = true; btn.className = 'btn gold big'; return; }
    btn.disabled = false;
    const rows = B ? B.rows : null;
    const entered = E && E.cid === this.c.cid;
    if (rows) {
      const r = rankFor(rows, b), total = rows.filter(x => !x.mine).length + 1, inTop = r <= TOP;
      rk.innerHTML = '';
      rk.append(entered && E.gen === b.gen ? tr(`${raceTitle(race)} で `, `${raceTitle(race)}: `) : tr('いまエントリーすると ', 'Enter now and you\'re '), el('b', {}, rankLabel(r)), tr(` / ${total}体`, ` of ${total}`), el('span', { class: inTop ? 'in' : 'out' }, inTop ? tr(' 動画に出られる！', ' — in the video!') : tr(` (動画は上位${TOP}体)`, ` (top ${TOP} make the video)`)));
      gap.textContent = gapText(rows, b) || '';
    } else rk.textContent = tr('ランキングを読み込んでいます…', 'Loading the ranking…');
    if (!entered) {
      btn.textContent = tr(`🏁 ${raceTitle(race)} にエントリー`, `🏁 Enter ${raceTitle(race)}`); btn.className = 'btn gold big';
      const en = E && E.name ? (E.design ? `✏ ${E.name}` : E.name) : '';
      if (E) note.textContent = tr(`いまは ${en || 'ほかの生き物'} でエントリー中。エントリーできるのは1人1体なので、この生き物に入れ替わります`, `You're entered with ${en || 'another creature'}. One creature per player — this one will replace it`);
    } else if (b.gen !== E.gen && fasterThan(b, E)) {
      btn.textContent = tr(`🔁 記録を更新 (${timeText(E)} → ${timeText(b)})`, `🔁 Update your time (${timeText(E)} → ${timeText(b)})`); btn.className = 'btn gold big';
    } else {
      btn.textContent = tr('✓ エントリー中 · ランキングを見る', '✓ Entered · see the ranking'); btn.className = 'btn ghost big';
    }
  }
  onEnterTap() {
    const E = this.h.myEntry(), b = this.best;
    if (!b) return;
    if (E && E.cid === this.c.cid && !(b.gen !== E.gen && fasterThan(b, E))) { this.h.openBoard(); return; }
    // はじめてのときだけ、動画に出たときの名前 (SNS) を聞く (なくてもよい)
    if (!this.h.asked()) { $('#gw-form').classList.remove('hidden'); $('#gw-user').focus(); return; }
    this.doEnter();
  }
  async doEnter() {
    const btn = $('#gw-enter');
    btn.disabled = true; btn.textContent = tr('送っています…', 'Sending…');
    try {
      const open = !$('#gw-form').classList.contains('hidden');
      await this.h.enter(this.c, this.best, open ? { user: $('#gw-user').value, sns: $('#gw-sns').value } : {});
      $('#gw-form').classList.add('hidden');
    } catch (e) {
      toast(e && e.message ? e.message : tr('送れませんでした', 'Couldn\'t send it'));
    }
    btn.disabled = false;
    this.renderEntry();
  }
  /** 世代ごとのいちばん (12秒で進んだ距離) */
  renderChart() {
    const { ctx, w, h } = fitCanvas($('#gw-chart'), { px: 2 });
    ctx.fillStyle = PAL.ink; ctx.fillRect(0, 0, w, h);
    const H = this.hist;
    if (H.length < 2) return;
    const g0 = H[0][0], g1 = Math.max(g0 + 1, H[H.length - 1][0]);
    let best = -Infinity; const env = H.map(([g, , d]) => [g, (best = Math.max(best, d))]);
    const vmax = Math.max(100, best), X = g => 8 + (w - 16) * ((g - g0) / (g1 - g0)), Y = v => h - 8 - (h - 22) * (Math.max(0, v) / vmax);
    // 旗の線
    if (this.flagCm < vmax * 1.2) { ctx.fillStyle = PAL.g1; for (let x = 8; x < w - 8; x += 4) ctx.fillRect(x, Math.round(Y(this.flagCm)), 2, 1); }
    ctx.strokeStyle = PAL.n5; ctx.lineWidth = 1; ctx.beginPath();
    H.forEach(([g, , d], i) => (i ? ctx.lineTo(X(g), Y(d)) : ctx.moveTo(X(g), Y(d)))); ctx.stroke();
    ctx.strokeStyle = PAL.g2; ctx.lineWidth = 2; ctx.beginPath();
    env.forEach(([g, d], i) => (i ? ctx.lineTo(X(g), Y(d)) : ctx.moveTo(X(g), Y(d)))); ctx.stroke();
    ctx.font = '10px system-ui'; ctx.textAlign = 'left'; ctx.fillStyle = PAL.n6;
    ctx.fillText(tr('世代ごとのいちばん (12秒で進んだ距離)', 'Best per generation (distance in 12 s)'), 8, 11);
    ctx.textAlign = 'right'; ctx.fillStyle = PAL.g2; ctx.fillText(`${(best / 100).toFixed(1)} m`, w - 8, 11);
  }
}
export { FPS };
