/* =====================================================================
   SoftEvo — journey.js
   1本の道: ① 生まれる → ② 進化 (48体の影) → ③ 脳と筋肉 → ④ 今日のライバルと勝負
            負けたら ② にもどって、もっと進化。勝ったらシェア
   ---------------------------------------------------------------------
   ・進化の計算は生き物のページと同じ Worker (app.js の lab)。ここは「見せ方」だけ
   ・② は観察モード: 1世代ずつ、その世代の全員 (影) を同時に走らせて見せる。見せ終わるまで次の世代は計算しない
     (見せている間に次の1世代だけ先に計算しておく)。「⏩ 早送り」は全力で回して、終わったら影にもどる
   ・③ は、いちばんの脳を持つ1体を等速 (またはスロー) で走らせ、脳の図と同時に光らせる
   ===================================================================== */
import { Creature, FPS, groundY } from './sim.js';
import { Camera, drawWorld } from './world.js';
import { $, $$, el, fitCanvas, toast } from './ui.js';
import { hiCanvas, drawBody, tag, rgba, mColor, roundRect } from './smooth.js';
import { EvoStage } from './evostage.js';
import { BrainDiagram } from './brainsmooth.js';
import { tr, isEn, genLabel } from './i18n.js';
import { raceLanes, raceCard, nose, fmtM, metricText, FIRST_GEN } from './creature.js';
import { runRacer, videoRace } from './vs.js';
import { loadIndex, isOpen } from './challenge.js';
import { track } from './track.js';

const SHARE_BASE = 'https://eieimuse-ctrl.github.io/softevo/';
const STEPS = ['born', 'evolve', 'brain', 'race'];
const BORN_SECONDS = 2.6;
const envOfSettings = s => ({ terrain: s.terrain, objective: s.objective, gravity: s.gravity, friction: s.friction, evalSeconds: s.evalSeconds });

export class JourneyUI {
  /**
   * hooks: { watch() 観察モードで進化 (全員つき), pause(), grant(), fast(untilGen), best() いまのいちばん { gen, value, g },
   *          birthDone() 第20世代 (はじめて), goHome(), openLab(), openVs(o), save() }
   */
  constructor(hooks) {
    this.h = hooks;
    this.stage = new EvoStage($('#jn-evolve .st-bg'), $('#jn-evolve .st-fg'), { onRunEnd: g => this.onRunEnd(g), onSelectEnd: () => this.onSelectEnd() });
    this.brain = new BrainDiagram($('#jn-brain-cv'), { onSelect: (sel, user) => this.onBrainSelect(sel, user) });
    this.bcam = new Camera();
    this.step = null; this.run = null; this.q = []; this.speed = 3; this.skipTo = null;
    this.rival = null; this.race = null; this.time = 0;
    $$('#jn-steps button').forEach(b => b.addEventListener('click', () => this.go(b.dataset.step, true)));
    $('#jn-next').addEventListener('click', () => this.next());
    $$('#jn-speed button').forEach(b => b.addEventListener('click', () => this.setSpeed(+b.dataset.speed)));
    $('#jn-skip').addEventListener('click', () => this.skip());
    $('#jn-play').addEventListener('click', () => this.togglePlay());
    $('#jn-home').addEventListener('click', () => this.h.goHome());
    $('#jn-lab').addEventListener('click', () => this.h.openLab());
    $('#jn-edit').addEventListener('click', () => this.h.edit());
    $('#jn-slow').addEventListener('click', () => { this.slow = !this.slow; $('#jn-slow').classList.toggle('active', this.slow); });
    $('#jn-brain .st-fg').addEventListener('pointerup', e => this.tapBody(e));
  }

  // ─── 開く・閉じる ───
  /** o: { birth: 生まれるところから, step } */
  open(run, o = {}) {
    this.run = run; this.layout = run.layout; this.env = envOfSettings(run.settings);
    this.q = []; this.skipTo = null; this.race = null; this.bc = null; this.playing = false; this.lastSay = null;
    this.newborn = !!o.birth; this.bornSaved = !o.birth; this.bornT = 0; this.bornDone = !o.birth;
    this.seen = { brain: false, race: false };
    this.stage.setRun({ bp: run.blueprint, layout: run.layout, env: this.env });
    this.stage.speed = o.birth ? 2 : this.speed;
    this.brain.setRun(run.layout);
    this.paused = !o.birth;
    this.stage.showIdle(o.birth ? null : this.best());
    $('#jn-name').textContent = run.name;
    $('#jn-mark').textContent = run.fromName ? '🧬' : '✏';
    this.loadRival();
    this.step = null;
    this.go(o.birth ? 'born' : (o.step || 'evolve'));
    if (o.birth) { this.h.watch(); this.say(tr('名前から体ができていきます。脳はまだでたらめで、ちっとも歩けません。ここから進化が歩き方を教えます', "A body grows from the name. Its brain is still random and it can't walk at all — evolution will teach it")); }
    else this.say(tr(`前回は${genLabel(Math.max(0, this.curGen()))}まで。「▶ 進化を続ける」で、また48体の影で見られます`, `Last time it reached gen ${Math.max(0, this.curGen())}. Tap "▶ Keep evolving" to watch all 48 shadows again`));
    const obj = run.fromName ? 'distance' : run.settings.objective;
    $('#jn-rule').textContent = obj === 'jump' ? tr('🎯 選ばれる基準: 12秒のうちに、どれだけ高く跳べたか', '🎯 What gets chosen: how high it jumps within 12 s')
      : obj === 'efficiency' ? tr('🎯 選ばれる基準: 少ない力で、どれだけ遠くまで進めたか', '🎯 What gets chosen: how far it gets with little effort')
      : tr('🎯 選ばれる基準: 12秒で、どれだけ遠くまで進めたか', '🎯 What gets chosen: how far it gets in 12 seconds');
    this.renderStats(); this.renderSpeed(); this.renderPlay();
    window.scrollTo(0, 0); // ホームのマイ生物 (下のほう) から来ても、上から
  }
  leave() { this.h.pause(); this.playing = false; this.skipTo = null; this.paused = true; this.renderPlay(); }
  /** 研究室・勝負の画面から戻ってきた: 止まったまま、いまの段を描き直す */
  backFromLab() {
    this.paused = true; this.q = []; this.stage.cur = null; this.stage.banner = null;
    this.stage.showIdle(this.best());
    if (this.step === 'brain') this.enterBrain();
    this.say(tr('止まっています。「▶ 進化を続ける」で、また48体の影で見られます', 'Paused. Tap "▶ Keep evolving" to watch all 48 shadows again'));
    this.renderStats(); this.renderPlay(); this.renderNext();
    window.scrollTo(0, 0);
  }
  active() { return !!this.run; }

  /** 今日のライバル: 公開中の最新の動画の生き物 */
  async loadRival() {
    try {
      const list = (await loadIndex()).filter(c => isOpen(c)).sort((a, b) => b.ep - a.ep);
      if (!list.length) return;
      const v = await videoRace(list[0].id);
      this.rival = v;
      const n = `#${v.racer.id}`;
      $('#jn-step-race').textContent = tr(`${n} と勝負`, `Race ${n}`);
      this.renderNext();
    } catch (e) { console.warn('[softevo] rival', e); }
  }
  best() { return this.h.best(); }

  // ─── すすむ ───
  go(step, user = false) {
    if (!STEPS.includes(step)) return;
    if (step === 'born' && (!this.newborn || this.bornDone)) step = 'evolve';
    if (step === this.step) return;
    if ((step === 'brain' || step === 'race') && !this.best()) { toast(tr('まず進化させよう (第0世代を見てから)', 'Let it evolve first (watch generation 0)')); return; }
    const was = this.step;
    this.step = step;
    $('#jn-evolve').classList.toggle('hidden', !(step === 'born' || step === 'evolve'));
    $('#jn-evolve').classList.toggle('is-born', step === 'born');
    $('#jn-brain').classList.toggle('hidden', step !== 'brain');
    $('#jn-race').classList.toggle('hidden', step !== 'race');
    const idx = STEPS.indexOf(step);
    $$('#jn-steps button').forEach((b, i) => { b.classList.toggle('active', i === idx); b.classList.toggle('done', i < idx || (i === 0 && !this.newborn)); });
    document.body.dataset.jn = step;
    if (step === 'evolve' && was !== 'born' && was) this.resumeEvolve();
    if ((step === 'brain' || step === 'race') && (was === 'evolve' || was === 'born')) this.pauseEvolve();
    if (step === 'brain') this.enterBrain();
    if (step === 'race') this.enterRace();
    this.renderNext();
    if (user) window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  /** 下のいちばん大きなボタン (つぎの一歩) */
  renderNext() {
    const b = $('#jn-next'), g = this.curGen(), rv = this.rival ? `#${this.rival.racer.id}` : tr('ライバル', 'the rival');
    let label = null, cls = 'btn primary';
    if (this.step === 'evolve') label = g >= FIRST_GEN || !this.newborn ? tr('次へ: ③ 脳と筋肉を見る →', 'Next: ③ see the brain & muscles →') : null;
    else if (this.step === 'brain') label = tr(`次へ: ④ ${rv} と勝負 →`, `Next: ④ race ${rv} →`);
    else if (this.step === 'race' && this.race && this.race.done) {
      if (this.race.won) { label = tr('📤 この勝ちをシェア', '📤 Share this win'); cls = 'btn gold'; }
      else label = tr('② にもどって、もっと進化させる →', 'Back to ②: evolve it more →');
    }
    b.textContent = label || '';
    b.className = cls;
    $('.jn-next').classList.toggle('hidden', !label);
  }
  next() {
    if (this.step === 'evolve') this.go('brain', true);
    else if (this.step === 'brain') this.go('race', true);
    else if (this.step === 'race' && this.race && this.race.done) { if (this.race.won) this.shareRace(); else { this.go('evolve', true); this.resumeEvolve(true); } }
  }
  curGen() { const H = this.run ? this.run.history : []; return H.length ? H[H.length - 1].gen : -1; }

  // ─── ② 進化 ───
  onGen(s) {
    if (!this.run) return;
    if (s.pop && this.skipTo == null) { this.q.push(s); this.feed(); }
    if (this.skipTo != null) { this.stage.banner = tr(`⏩ 早送り中… ${genLabel(s.gen)} / ${this.skipTo}`, `⏩ Fast-forwarding… gen ${s.gen} / ${this.skipTo}`); if (s.gen >= this.skipTo) this.skipDone(); }
    if (this.newborn && !this.bornSaved && s.gen >= FIRST_GEN) { this.bornSaved = true; this.h.birthDone(); }
    this.renderStats();
    if (this.step === 'evolve') this.renderNext();
  }
  /** 見せ終わった世代の次を見せる。見せ始めたら、その次の1世代を Worker に頼む */
  feed() {
    const S = this.stage;
    if (this.step !== 'evolve' && !(this.step === 'born' && this.bornT >= BORN_SECONDS)) return;
    if (!S.cur || S.phase === 'done') {
      const s = this.q.shift();
      if (s) { S.banner = null; S.idle = null; S.play(s); this.playing = true; this.say(); this.h.grant(); }
    }
    if (S.cur && S.phase !== 'done' && !S.next && this.q[0] && this.q[0].gen === S.cur.s.gen + 1) S.setNext(this.q[0]);
  }
  onRunEnd() { this.say(); this.renderStrip(); }
  onSelectEnd() {
    const g = this.stage.gen;
    // 生まれたばかりは、最初の数世代だけゆっくり。そのあとはふつうの速さに
    if (this.newborn && g >= 1 && this.stage.speed < this.speed) this.stage.speed = this.speed;
    if (this.step === 'evolve' && this.paused) return;
    if (!this.q.length) this.stage.banner = tr('次の世代を計算中…', 'Computing the next generation…');
    this.feed();
  }
  pauseEvolve() { this.h.pause(); this.paused = true; this.renderPlay(); }
  resumeEvolve(force = false) {
    if (this.skipTo != null) return;
    this.paused = false;
    this.h.watch();
    this.feed();
    if (force && !this.stage.cur) this.stage.banner = tr('次の世代を計算中…', 'Computing the next generation…');
    this.renderPlay();
  }
  togglePlay() { if (this.paused) this.resumeEvolve(true); else this.pauseEvolve(); }
  renderPlay() { $('#jn-play').textContent = this.paused ? tr('▶ 進化を続ける', '▶ Keep evolving') : tr('⏸ 止める', '⏸ Pause'); }
  setSpeed(v) { this.speed = v; this.stage.speed = v; this.renderSpeed(); }
  renderSpeed() { $$('#jn-speed button').forEach(b => b.classList.toggle('active', +b.dataset.speed === this.stage.speed)); }
  /** ⏩ 早送り: 第20世代まで (それより先なら +20 世代)。全力で回して、終わったら影の見せ方にもどる */
  skip() {
    if (this.skipTo != null) return;
    const g = Math.max(0, this.curGen()), to = g < FIRST_GEN ? FIRST_GEN : g + 20;
    this.skipTo = to; this.q = [];
    this.stage.cur = null; this.stage.banner = tr(`⏩ 早送り中… ${genLabel(g)} / ${to}`, `⏩ Fast-forwarding… gen ${g} / ${to}`);
    this.h.fast(to);
    this.say(tr(`影を見せずに、全力で ${genLabel(to)}まで進めます。そのあと、また48体の影で見せます`, `Running at full speed to gen ${to} without the shadows, then back to all 48 shadows`));
  }
  skipDone() {
    this.skipTo = null;
    if (this.newborn && this.stage.speed < this.speed) this.stage.speed = this.speed;
    this.paused = false;
    this.stage.banner = tr('次の世代を計算中…', 'Computing the next generation…');
    this.h.watch(); // 次の世代から、また全員つき
    this.renderPlay(); this.renderSpeed();
  }

  /** 舞台の下の一言 (いまの場面に合わせて) */
  say(text) {
    const S = this.stage, C = S.cur, box = $('#jn-say');
    if (text) { box.textContent = text; return; }
    if (!C) return;
    const g = C.s.gen, n = C.bodies.length, el0 = C.s.elites || 3;
    let t;
    if (C.phase === 'run') {
      t = g === 0 ? tr(`同じ体が${n}体。ちがうのは脳だけで、どれもでたらめ。12秒でどこまで進めるか？`, `${n} copies of the same body. Only the brains differ — all random so far. How far can each get in 12 s?`)
        : tr(`${genLabel(g)}: 前の世代でよく進んだ体の脳を、少しずつ変えた子どもたち。金色の${el0}体は前の世代のいちばんたち (そのまま残った)`, `Gen ${g}: children of the best runners, each brain slightly changed. The ${el0} gold ones are last generation's best, kept as they were`);
      if (C.s.record && g > 0) t += tr(' — この世代で記録更新！', ' — a new record this generation!');
      else if (C.s.boost > 1.01) t += tr(` — ${C.s.stall}世代、記録が伸びていないので、変化を大きくして抜け出そうとしている`, ` — no new record for ${C.s.stall} gens, so the changes are made bigger to break out`);
    } else {
      t = tr(`選ばれる: いちばん遠くまで行った${el0}体 (金) はそのまま次の世代へ。よく進んだ体ほど子どもをたくさん残す (明るいほど多い)。赤い影は子どもを残せなかった体`, `Selection: the ${el0} that went farthest (gold) move on unchanged. Better runners leave more children (brighter = more). The red shadows leave none`);
    }
    if (t !== this.lastSay) { box.textContent = t; this.lastSay = t; }
  }
  /** 舞台で見せている世代 (Worker は1世代先を計算しているので、数字は見えている世代に合わせる) */
  shownGen() { const C = this.stage.cur; return C && this.skipTo == null ? C.s.gen : null; }
  renderStats() {
    const C = this.stage.cur, sg = this.shownGen();
    const b = (sg != null && this.h.bestAt && this.h.bestAt(sg)) || this.best();
    $('#jn-best').textContent = b ? tr(`いちばん ${metricText(this.run, b.value)}`, `Best ${metricText(this.run, b.value)}`) : tr('まだ記録なし', 'No record yet');
    const g = sg != null ? sg : this.curGen();
    $('#jn-best-sub').textContent = b ? tr(`${genLabel(b.gen)}の脳 · いま${genLabel(Math.max(0, g))}まで進化`, `brain from gen ${b.gen} · evolved to gen ${Math.max(0, g)}`) : '';
    // 40世代以上、いちばんが変わらない: 体の限界かも → 改造をすすめる (研究室の生き物のページと同じ基準)
    const n = this.stuckGens(), box = $('#jn-stuck');
    box.classList.toggle('hidden', !n);
    if (n) box.firstChild.textContent = this.run.fromName
      ? tr(`💡 ${n}世代、記録が伸びていません。この体の限界かも。脚や筋肉を足すか、ほかの名前で試してみよう`, `💡 No new best for ${n} generations — this body may be at its limit. Add a leg or a muscle, or try another name`)
      : tr(`💡 ${n}世代、記録が伸びていません。体を変えてみよう`, `💡 No new best for ${n} generations. Try changing the body`);
    this.renderChart();
    if (C) this.renderStrip();
  }
  /** いちばんが変わっていない世代の数 (40 未満なら 0) */
  stuckGens() {
    const b = this.best(), g = this.curGen(), n = b ? g - b.gen : 0;
    return n >= 40 ? n : 0;
  }
  /** 48体の成績 (左ほど遠く)。選ばれる場面では、残る (金)・子どもを残した (白)・残せなかった (赤) */
  renderStrip() {
    const cv = $('#jn-strip'), C = this.stage.cur;
    const { ctx, w, h } = hiCanvas(cv);
    if (!C) return;
    const pop = C.s.pop, n = pop.length, max = Math.max(1, ...pop.map(p => p.fit)), min = Math.min(0, ...pop.map(p => p.fit));
    const bw = w / n, sel = C.phase !== 'run', kids = C.kids, el0 = C.s.elites || 3, base = h - 4 - (h - 8) * (-min / (max - min || 1));
    pop.forEach((p, i) => {
      const y = h - 4 - (h - 8) * ((p.fit - min) / (max - min || 1));
      let col = '#8197cf';
      if (sel) col = i < el0 ? '#ffd166' : kids ? ((kids.get(p.id) || 0) > 0 ? rgba('#f5f7ff', Math.min(1, 0.35 + 0.15 * kids.get(p.id))) : '#ff5268') : '#c3cff0';
      ctx.fillStyle = col;
      ctx.fillRect(i * bw + 0.5, Math.min(y, base), Math.max(1, bw - 1.2), Math.max(1.5, Math.abs(base - y)));
    });
    $('#jn-strip-cap').textContent = sel ? tr(`${n}体の成績 (左ほど遠く) · 金: 残る · 白: 子どもを残す · 赤: 消える`, `${n} results (farthest on the left) · gold: kept · white: has children · red: gone`) : tr(`${n}体の成績 (左ほど遠く)`, `${n} results (farthest on the left)`);
  }
  /** 世代ごとのいちばん (鼻先の12秒の距離、または目的の数字) */
  renderChart() {
    const cv = $('#jn-chart'), sg = this.shownGen(), H0 = this.run ? this.run.history : [];
    const H = sg != null ? H0.filter(e => e.gen <= sg) : H0;
    const { ctx, w, h } = hiCanvas(cv);
    if (H.length < 2) return;
    const val = e => (e.nd != null ? e.nd : e.best), pts = H.map(e => [e.gen, val(e)]);
    let best = -Infinity; const env = pts.map(([g, v]) => [g, (best = Math.max(best, v))]);
    const g0 = pts[0][0], g1 = pts[pts.length - 1][0], vmax = Math.max(1, ...pts.map(p => p[1])), vmin = Math.min(0, ...pts.map(p => p[1]));
    const X = g => 30 + (w - 40) * ((g - g0) / Math.max(1, g1 - g0)), Y = v => h - 16 - (h - 26) * ((v - vmin) / (vmax - vmin || 1));
    ctx.strokeStyle = 'rgba(129,151,207,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(30, Y(0)); ctx.lineTo(w - 10, Y(0)); ctx.stroke();
    ctx.strokeStyle = 'rgba(195,207,240,0.55)'; ctx.lineWidth = 1.2; ctx.beginPath();
    pts.forEach(([g, v], i) => (i ? ctx.lineTo(X(g), Y(v)) : ctx.moveTo(X(g), Y(v)))); ctx.stroke();
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2.2; ctx.beginPath();
    env.forEach(([g, v], i) => (i ? ctx.lineTo(X(g), Y(v)) : ctx.moveTo(X(g), Y(v)))); ctx.stroke();
    ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = '#8197cf'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(tr('世代ごとのいちばん', 'Best of each generation'), 30, 11);
    ctx.textAlign = 'right'; ctx.fillStyle = '#ffd166'; ctx.fillText(metricText(this.run, best), w - 10, 11);
    ctx.fillStyle = '#8197cf'; ctx.fillText(genLabel(g1), w - 10, h - 3); ctx.textAlign = 'left'; ctx.fillText(genLabel(g0), 30, h - 3);
  }

  // ─── ③ 脳と筋肉 ───
  enterBrain() {
    const b = this.best();
    if (!b) return;
    this.bBest = b; this.bStart = null;
    this.brain.setGenome(b.g);
    this.bc = this.mkBrainBody();
    this.bAcc = 0; this.bcamReady = false;
    if (!this.seen.brain) { this.seen.brain = true; this.tour = { t: 0, j: -1 }; this.brain.select(null); }
    $('#jn-brain-head').textContent = tr(`${this.run.name} のいちばんの脳 (${genLabel(b.gen)}) が、いま体を動かしています`, `${this.run.name}'s best brain (gen ${b.gen}) is moving the body right now`);
    this.renderExplain();
  }
  mkBrainBody() {
    const c = new Creature(this.run.blueprint, this.layout, this.bBest.g, this.env);
    let m = -Infinity; for (let i = 0; i < c.n; i++) m = Math.max(m, c.x[i]);
    c.nose0 = m;
    return c;
  }
  onBrainSelect(sel, user) { if (user) this.tour = null; this.renderExplain(); }
  tapBody(e) {
    if (!this.bc) return;
    const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, cam = this.bcam, w = r.width, h = r.height, c = this.bc;
    let best = null, bd = 18;
    c.muscleEdge.forEach((ed, j) => {
      const ax = cam.sx(c.x[c.ea[ed]], w), ay = cam.sy(c.y[c.ea[ed]], h), bx = cam.sx(c.x[c.eb[ed]], w), by = cam.sy(c.y[c.eb[ed]], h);
      const L2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1, t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L2));
      const d = Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay)));
      if (d < bd) { bd = d; best = j; }
    });
    this.tour = null;
    const cur = this.brain.sel;
    this.brain.select(best == null ? null : cur && cur.kind === 'muscle' && cur.i === best ? null : { kind: 'muscle', i: best }, true);
  }
  renderExplain() {
    const box = $('#jn-explain'), sel = this.brain.sel;
    const acts = this.bc ? this.bc.brain.acts : null;
    const ex = this.brain.explain(sel, acts);
    box.innerHTML = '';
    if (!ex) {
      box.append(el('b', {}, tr('脳は3段', 'The brain has 3 layers')),
        el('p', {}, tr('① 感覚 (いま体がどうなっているか: リズム・地面にふれている点・傾き・筋肉の伸び) → ② 考える細胞 (感覚を組み合わせる) → ③ 筋肉への命令 (縮め − / 伸ばせ +)。', '① Senses (what the body feels now: a rhythm, which points touch the ground, lean, how stretched each muscle is) → ② thinking cells (they combine the senses) → ③ muscle commands (contract − / stretch +).')),
        el('p', {}, tr('線の太さがつながりの強さ。オレンジは「同じ向きに」、青は「逆向きに」。進化で変わるのは、この線の強さだけ。体はずっと同じ。', 'Line thickness is connection strength. Orange pushes the same way, blue the opposite way. Evolution only changes these strengths — the body never changes.')),
        el('p', { class: 'jn-tip' }, tr('👆 筋肉 (体の上の色の線、または右の色の丸) をタップすると、その筋肉を動かしている道すじが光ります', '👆 Tap a muscle (a colored line on the body, or a colored circle on the right) to light up what drives it')));
      return;
    }
    box.append(el('b', { style: `color:${ex.color}` }, ex.title), ...ex.lines.map(t => el('p', {}, t)));
  }
  frameBrain(dt) {
    const c = this.bc;
    if (!c) return;
    // 走らせる (12秒で最初から)
    this.bAcc += dt * FPS * (this.slow ? 0.35 : 1);
    let n = Math.min(Math.floor(this.bAcc), 30); this.bAcc -= Math.floor(this.bAcc);
    while (n-- > 0) { c.step(); if (c.t >= this.env.evalSeconds * FPS || c.broken) { this.bc = this.mkBrainBody(); break; } }
    const cc = this.bc;
    // 自動の案内: 筋肉を順に光らせて説明 (さわったら止まる)
    if (this.tour) {
      this.tour.t += dt;
      const M = this.layout.outputs.length;
      if (this.tour.j < 0 && this.tour.t > 2.5) { this.tour.j = 0; this.tour.t = 0; this.brain.select({ kind: 'muscle', i: 0 }); }
      else if (this.tour.j >= 0 && this.tour.t > 5.5) { this.tour.t = 0; this.tour.j = (this.tour.j + 1) % M; this.brain.select({ kind: 'muscle', i: this.tour.j }); }
    }
    // 舞台 (ドット絵の世界 + なめらかな体)
    const B = fitCanvas($('#jn-brain .st-bg'), { px: 2 }), w = B.w, h = B.h, cam = this.bcam;
    let cx = 0, minX = Infinity, maxX = -Infinity, maxY = 0;
    for (let i = 0; i < cc.n; i++) { cx += cc.x[i]; minX = Math.min(minX, cc.x[i]); maxX = Math.max(maxX, cc.x[i]); maxY = Math.max(maxY, cc.y[i]); }
    cx /= cc.n;
    const z = Math.min((w * 0.45) / Math.max(40, maxX - minX), (h * 0.55) / Math.max(30, maxY), 4);
    if (!this.bcamReady) { cam.zoom = z; cam.x = cx; this.bcamReady = true; } else { cam.zoom += (z - cam.zoom) * Math.min(1, dt * 1.5); cam.x += (cx - cam.x) * Math.min(1, dt * 3); }
    cam.y = groundY(this.env.terrain, cam.x) + (h * 0.3) / cam.zoom;
    drawWorld(B.ctx, cam, w, h, this.env.terrain, { startX: cc.nose0 });
    const F = hiCanvas($('#jn-brain .st-fg')), sel = this.brain.sel;
    const glow = sel && sel.kind === 'input' && this.layout.inputs[sel.i].kind === 'node' ? new Set([this.layout.inputs[sel.i].idx]) : null;
    drawBody(F.ctx, cc, cam, w, h, { sel: sel && sel.kind === 'muscle' ? sel.i : sel && sel.kind === 'input' && this.layout.inputs[sel.i].kind === 'muscle' ? this.layout.inputs[sel.i].idx : null, glowNodes: glow, scale: 1.15 });
    const left = Math.max(0, this.env.evalSeconds - cc.t / FPS);
    tag(F.ctx, `⏱ ${tr(`残り ${left.toFixed(1)} 秒`, `${left.toFixed(1)} s left`)}`, w / 2, 8, { clampW: w, color: left <= 3 ? '#ff5268' : '#f5f7ff' });
    tag(F.ctx, `${fmtM(nose(cc))}`, 8, 8, { align: 'left', color: '#ffd166' });
    // 脳
    this.time += dt;
    this.brain.render(cc.brain.acts, this.time);
    this.wires(cam, w, h, cc);
    this.explT = (this.explT || 0) + dt;
    if (this.explT > 0.25) { this.explT = 0; if (this.brain.sel) this.renderExplain(); }
  }
  /** 脳の出口 (筋肉への命令) から、体の上のその筋肉へ、同じ色の線 */
  wires(cam, w, h, c) {
    const ov = $('#jn-wires'), O = hiCanvas(ov), ctx = O.ctx, orc = ov.getBoundingClientRect();
    const st = $('#jn-brain .st-fg').getBoundingClientRect(), br = $('#jn-brain-cv').getBoundingClientRect();
    const sel = this.brain.sel, L = this.layout.sizes.length;
    ctx.lineCap = 'round';
    c.muscleEdge.forEach((ed, j) => {
      const p = this.brain.outputPos(j);
      if (!p) return;
      const x0 = br.left - orc.left + p.x, y0 = br.top - orc.top + p.y;
      const mx = (c.x[c.ea[ed]] + c.x[c.eb[ed]]) / 2, my = (c.y[c.ea[ed]] + c.y[c.eb[ed]]) / 2;
      const x1 = st.left - orc.left + cam.sx(mx, w), y1 = st.top - orc.top + cam.sy(my, h);
      const on = !sel || (sel.kind === 'muscle' && sel.i === j) || (sel.kind === 'input' && this.layout.inputs[sel.i].kind === 'muscle' && this.layout.inputs[sel.i].idx === j);
      const a = c.brain.acts[L - 1][j];
      ctx.strokeStyle = rgba(mColor(j), sel ? (on ? 0.9 : 0.06) : 0.18 + 0.4 * Math.max(0, -a));
      ctx.lineWidth = on && sel ? 2.4 : 1.4;
      ctx.setLineDash(on && sel ? [] : [4, 5]);
      ctx.beginPath(); ctx.moveTo(x0 + 12, y0);
      if (x1 > x0 + 60) { const m = (x0 + 12 + x1) / 2; ctx.bezierCurveTo(m, y0, m, y1, x1, y1); } // 体が右 (広い画面)
      else { const sx = Math.max(x0 + 26, orc.width - 18); ctx.bezierCurveTo(sx, y0, sx, y1 + 30, x1, y1); } // 体が上 (スマホ)
      ctx.stroke();
    });
    ctx.setLineDash([]);
  }

  // ─── ④ 勝負 (今日のライバル) ───
  async enterRace() {
    if (!this.rival) await this.loadRival();
    const box = $('#jn-race-res');
    box.classList.add('hidden'); box.innerHTML = '';
    if (!this.rival) { $('#jn-race-head').textContent = tr('ライバルを読み込めませんでした', "Couldn't load the rival"); return; }
    const me = runRacer(this.run, true);
    if (!me) return;
    const v = this.rival, R = raceLanes([{ ...me, hue: 315, name: this.run.name }, { ...v.racer, hue: 45 }], v.goal, v.env);
    this.race = { R, cs: R.lanes.map(l => new Creature(l.bp, l.layout, l.genome, l.env)), t: 0, acc: 0, steps: Math.round(v.env.evalSeconds * FPS), done: false, won: false, n0: null, cams: [new Camera(), new Camera()], ready: false };
    this.race.n0 = this.race.cs.map(c => { let m = -Infinity; for (let i = 0; i < c.n; i++) m = Math.max(m, c.x[i]); return m; });
    $('#jn-race-head').textContent = tr(`${this.run.name} (${genLabel(me.gen)}) vs 動画の ${v.racer.name} · ${v.goal / 100} m の旗まで · 12秒`, `${this.run.name} (gen ${me.gen}) vs ${v.racer.name} from the video · to a ${v.goal / 100} m flag · 12 s`);
    this.renderNext();
    track('r');
  }
  frameRace(dt) {
    const Rc = this.race;
    if (!Rc) return;
    if (!Rc.done) {
      Rc.acc += dt * FPS;
      let n = Math.min(Math.floor(Rc.acc), 20); Rc.acc -= Math.floor(Rc.acc);
      while (n-- > 0 && Rc.t < Rc.steps) { for (const c of Rc.cs) if (!c.broken) c.step(); Rc.t++; }
      if (Rc.t >= Rc.steps) { Rc.done = true; Rc.holdT = 0; }
    } else if (!Rc.shown) { Rc.holdT += dt; if (Rc.holdT > 0.8) { Rc.shown = true; this.showRaceResult(); } }
    const B = fitCanvas($('#jn-race .st-bg'), { px: 2 }), w = B.w, h = B.h;
    const F = hiCanvas($('#jn-race .st-fg')), ctx = F.ctx;
    const TOP = 56, laneH = (h - TOP) / 2, D = Rc.R.D;
    // 残り時間の帯 + どこまで来たか (スタート → 旗)
    const left = Math.max(0, (Rc.steps - Rc.t) / FPS);
    B.ctx.fillStyle = '#05060e'; B.ctx.fillRect(0, 0, w, TOP);
    tag(ctx, `⏱ ${left > 0 ? tr(`残り ${left.toFixed(1)} 秒`, `${left.toFixed(1)} s left`) : tr('時間切れ', "Time's up")}`, w / 2, 4, { clampW: w, color: left <= 3 ? '#ff5268' : '#f5f7ff' });
    {
      const x0 = 46, x1 = w - 30, y = 41, X = d => x0 + (x1 - x0) * Math.max(0, Math.min(1.08, d / D));
      ctx.strokeStyle = 'rgba(129,151,207,0.6)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      ctx.font = '10px system-ui, sans-serif'; ctx.fillStyle = '#8197cf'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText('START', x0 - 4, y);
      ctx.fillStyle = '#ffd166'; ctx.fillRect(x1 - 1, y - 8, 2, 12); ctx.beginPath(); ctx.moveTo(x1 + 1, y - 8); ctx.lineTo(x1 + 9, y - 5); ctx.lineTo(x1 + 1, y - 2); ctx.fill();
      Rc.cs.forEach((c, k) => { let m = -Infinity; for (let i = 0; i < c.n; i++) m = Math.max(m, c.x[i]); ctx.fillStyle = k === 0 ? '#ff62d0' : '#ffd166'; ctx.beginPath(); ctx.arc(X(m - Rc.n0[k]), y + (k ? 3 : -3), 5, 0, 7); ctx.fill(); });
    }
    Rc.cs.forEach((c, k) => {
      const cam = Rc.cams[k], y0 = TOP + k * laneH;
      let mx = -Infinity, minX = Infinity, maxY = 0;
      for (let i = 0; i < c.n; i++) { mx = Math.max(mx, c.x[i]); minX = Math.min(minX, c.x[i]); maxY = Math.max(maxY, c.y[i]); }
      const z = Math.min((w * 0.3) / Math.max(40, mx - minX), (laneH * 0.55) / Math.max(30, maxY), 3);
      const tx = Math.max(mx - w * 0.2 / z, Rc.n0[k] - 20);
      if (!Rc.ready) { cam.zoom = z; cam.x = tx; } else { cam.zoom += (z - cam.zoom) * Math.min(1, dt * 2); cam.x += (tx - cam.x) * Math.min(1, dt * 4); }
      cam.y = groundY(c.env.terrain, cam.x) + (laneH * 0.32) / cam.zoom;
      // 背景 (レーンごとに切り抜いて)
      B.ctx.save(); B.ctx.beginPath(); B.ctx.rect(0, y0, w, laneH); B.ctx.clip(); B.ctx.translate(0, y0);
      drawWorld(B.ctx, cam, w, laneH, c.env.terrain, { startX: Rc.n0[k], record: { x: Rc.n0[k] + D, label: `${D / 100} m` } });
      B.ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.rect(0, y0, w, laneH); ctx.clip(); ctx.translate(0, y0);
      drawBody(ctx, c, cam, w, laneH, { tint: k === 0 ? '#ff62d0' : '#ffd166' });
      const r = (k === 0 ? Rc.R.you : Rc.R.all.find(a => a !== Rc.R.you)) || {};
      const crossed = r.cross != null && Rc.t / FPS >= r.cross;
      tag(ctx, `${k === 0 ? tr('あなた', 'You') : tr('動画', 'Video')} · ${k === 0 ? this.run.name : this.rival.racer.name} · ${crossed ? `🏁 ${r.cross.toFixed(2)} s` : fmtM(mx - Rc.n0[k])}`, 8, 6, { align: 'left', color: k === 0 ? '#ff62d0' : '#ffd166' });
      ctx.restore();
      ctx.fillStyle = 'rgba(5,6,14,0.9)'; ctx.fillRect(0, y0 + laneH - 1, w, 2);
    });
    Rc.ready = true;
  }
  showRaceResult() {
    const Rc = this.race, R = Rc.R, box = $('#jn-race-res'), me = R.all.find(a => a.you) || R.all.find(a => a.name === this.run.name), v = this.rival.racer;
    const first = R.all[0], tie = R.all.length > 1 && first.cross != null && R.all[1].cross != null && Math.abs(first.cross - R.all[1].cross) < 1e-9;
    Rc.won = !tie && first === me;
    const fin = r => (r.cross != null ? tr(`${r.cross.toFixed(2)} 秒`, `${r.cross.toFixed(2)} s`) : tr(`ゴールできず (12秒で ${fmtM(r.dist)})`, `didn't finish (${fmtM(r.dist)} in 12 s)`));
    box.innerHTML = '';
    box.classList.remove('hidden');
    const g = this.curGen();
    box.append(
      el('b', { class: 'nm-head' }, tie ? tr('🤝 引き分け！', '🤝 A dead heat!') : Rc.won ? tr(`🎉 ${this.run.name} の勝ち！`, `🎉 ${this.run.name} wins!`) : tr(`${v.name} の勝ち`, `${v.name} wins`)),
      el('ol', { class: 'vs-rank' }, ...R.all.map(r => el('li', { class: r === me ? 'you' : '' }, el('span', {}, r.name), el('span', {}, fin(r))))),
      Rc.won ? el('small', { class: 'vs-hint' }, tr(`動画の生き物に勝った！ ${genLabel(g)}の進化で、${v.name} より速くなった`, `You beat the creature from the video! ${g} generations of evolution made it faster than ${v.name}`))
        : el('small', { class: 'vs-hint' }, tr(`💡 ${this.run.name} はいま${genLabel(g)}。② にもどって進化を続けると、もっと速くなる (かも)。動画の ${v.name} は${genLabel(v.gen)}まで進化しています`, `💡 ${this.run.name} is at gen ${g}. Keep evolving in ② and it may get faster. ${v.name} from the video evolved for ${v.gen} generations`)),
      el('div', { class: 'cp-actions vs-actions' },
        el('button', { class: 'btn ghost', type: 'button', onclick: () => this.enterRace() }, tr('↺ もう一度', '↺ Again')),
        el('button', { class: 'btn ghost', type: 'button', onclick: () => this.shareRace() }, tr('📤 シェア', '📤 Share')),
        !Rc.won && this.stuckGens() ? el('button', { class: 'btn ghost jn-more', type: 'button', onclick: () => this.h.edit() }, tr(`✏ 体を改造 (${this.stuckGens()}世代、記録が止まっている)`, `✏ Edit body (no new best for ${this.stuckGens()} generations)`)) : null,
        el('button', { class: 'btn ghost jn-more', type: 'button', onclick: () => this.h.openVs({ me: { run: this.run }, from: 'jn' }) }, tr('ほかの相手と勝負 (友だちの名前など)', 'Race someone else (a friend\'s name…)'))));
    this.renderNext();
    box.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }
  async shareRace() {
    const Rc = this.race;
    if (!Rc || !Rc.done) return;
    const R = Rc.R, v = this.rival.racer, g = this.curGen(), named = !!this.run.fromName;
    const url = `${SHARE_BASE}?${named ? `vs=${encodeURIComponent(this.run.name)},${encodeURIComponent(`#${v.id}`)}&gen=${g}&` : ''}src=share`;
    const text = Rc.won ? tr(`${this.run.name} が ${genLabel(g)}の進化で、動画の ${v.name} に勝った 🏁 あなたの名前でも勝てる？`, `${this.run.name} beat ${v.name} from the video after ${g} generations of evolution 🏁 Can your name beat it too?`)
      : tr(`${this.run.name} で 動画の ${v.name} に挑戦 🏁 あなたの名前なら勝てる？`, `${this.run.name} took on ${v.name} from the video 🏁 Can your name beat it?`);
    let file = null;
    try { file = await raceCard({ race: R, head: Rc.won ? tr(`${this.run.name} の勝ち！`, `${this.run.name} wins!`) : tr(`${v.name} の勝ち！`, `${v.name} wins!`), sub: tr(`${genLabel(g)}まで進化`, `evolved ${g} generations`), foot: tr(`あなたの名前は ${v.name} に勝てる？`, `Can YOUR name beat ${v.name}?`) }); } catch (e) { console.error(e); }
    const copy = async () => { await navigator.clipboard.writeText(`${text} ${url}`); toast(tr('📋 リンクつきの文をコピーしました', '📋 Copied the text with the link')); };
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], text: `${text} ${url}` });
      else if (navigator.share) await navigator.share({ text, url });
      else await copy();
      track('h');
    } catch (e) { if (e && e.name !== 'AbortError') { try { await copy(); } catch { toast(url); } } }
  }

  // ─── 毎コマ ───
  frame(dt) {
    if (!this.run) return;
    if (this.step === 'born') {
      this.bornT += dt;
      this.stage.renderBorn(Math.min(1, this.bornT / BORN_SECONDS), this.run);
      if (this.bornT >= BORN_SECONDS) { this.bornDone = true; if (!this.q.length) this.stage.banner = tr('第0世代を用意しています…', 'Getting generation 0 ready…'); this.go('evolve'); this.feed(); }
      return;
    }
    if (this.step === 'evolve') {
      this.stage.update(dt);
      this.stage.render(dt);
      if (this.stage.cur && this.stage.phase === 'run') { this.stripT = (this.stripT || 0) + dt; if (this.stripT > 0.5) { this.stripT = 0; this.renderStrip(); } }
      if (this.stage.cur && this.stage.phase === 'select') this.renderStrip();
      this.feed();
    } else if (this.step === 'brain') this.frameBrain(dt);
    else if (this.step === 'race') this.frameRace(dt);
  }
}
