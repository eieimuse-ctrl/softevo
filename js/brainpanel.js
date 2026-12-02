/* =====================================================================
   SoftEvo — brainpanel.js  🧠 脳を見る (育てる画面から開く)
   ---------------------------------------------------------------------
   ・いちばんの体を1体だけ旗まで走らせ、その脳 (brainview.js: 動画と同じ図) の信号を同時に光らせる
   ・筋肉を選ぶ (体の上・下のボタン・脳の図のどれでも) と、それを動かしている
     「感覚 → 考える細胞 → 筋肉」の道すじだけが太く光り、意味を文で説明する
   ・点 (体の丸) を選ぶと、その点の「接地」の感覚が、どの細胞を通ってどの筋肉へ行くか
   ・brainview.js は動画づくりと共通なので変えない。道すじはこのファイルで上に重ねて描く
   ===================================================================== */
import { Creature, FPS, groundY, weightIndex, rhythmHz } from './sim.js';
import { Camera, drawWorld, drawCreature } from './world.js';
import { BrainView, BRAIN_TEXT_JA, BRAIN_TEXT_EN } from './brainview.js';
import { restPose, tag } from './stage.js';
import { $, el, fitCanvas, PAL, muscleColor, dotSpace, toDot, clamp } from './ui.js';
import { tr, isEn, genLabel } from './i18n.js';

const GROUP_COLOR = { stretch: PAL.p2, touch: PAL.g2, body: PAL.b2, clock: PAL.t3 }; // brainview.js と同じ
const range = n => Array.from({ length: n }, (_, i) => i);
const byAbs = (a, b) => Math.abs(b.w) - Math.abs(a.w);
const SLOW = 0.3;

export class BrainPanel {
  /** hooks: { latest() → いまのいちばん { gen, cross, dist, g } | null, onClose() } */
  constructor(hooks = {}) {
    this.h = hooks;
    this.sheet = $('#sheet-brain');
    this.runCv = $('#br-run'); this.brainCv = $('#br-brain');
    this.bv = new BrainView(this.brainCv, { onSelect: sel => this.pick(sel) });
    // 図の見出しだけアプリの言い方に (まん中の列 = 文の「細胞3」)。brainview.js 自体は変えない
    this.bv.text = isEn ? { ...BRAIN_TEXT_EN, hidden: 'CELLS' } : { ...BRAIN_TEXT_JA, hidden: '考える細胞' };
    this.cam = new Camera();
    this.on = false; this.slow = false; this.sel = null; this.path = null;
    this.runCv.addEventListener('pointerup', e => this.tapBody(e));
    $('#br-close').addEventListener('click', () => this.close());
    $('#br-back').addEventListener('click', () => this.close());
    $('#br-new').addEventListener('click', () => this.useLatest());
    $('#br-slow').addEventListener('click', () => { this.slow = !this.slow; this.renderChips(); });
    document.addEventListener('keydown', e => { if (this.on && e.key === 'Escape') this.close(); });
  }

  /** o: { c (名前・体), layout, env, flagCm, best, hue } */
  open(o) {
    Object.assign(this, { c: o.c, layout: o.layout, env: o.env, flagCm: o.flagCm, hue: o.hue ?? 45 });
    const rp = restPose(o.c.bp);
    let lo = Infinity, hi = -Infinity, bot = Infinity, top = -Infinity;
    for (let i = 0; i < rp.x.length; i++) { lo = Math.min(lo, rp.x[i]); hi = Math.max(hi, rp.x[i]); bot = Math.min(bot, rp.y[i]); top = Math.max(top, rp.y[i]); }
    this.startX = hi; this.bodyW = Math.max(30, hi - lo); this.bodyH = Math.max(30, top - bot);
    // 脳の図の高さ: 感覚の名前が1つずつ読めるように (brainview.js は 1行 11px 以上で名前を出す)
    const groups = new Set(o.layout.inputs.map(p => p.group)).size;
    const slots = o.layout.sizes[0] + (groups - 1) * 0.9;
    this.brainCv.parentElement.style.height = `${Math.max(280, Math.round(36 + 13.5 * slots))}px`;
    this.bv.setRun(o.layout);
    this.bv.mode = 'activity';
    $('#br-title').textContent = tr(`🧠 ${o.c.name} の脳`, `🧠 ${o.c.name}'s brain`);
    this.on = true;
    this.sheet.classList.remove('hidden');
    document.body.classList.add('sheet-open');
    this.sheet.scrollTop = 0;
    this.sel = null; this.path = null; this.glow = null; this.time = 0;
    this.setBest(o.best);
    this.pick({ l: o.layout.sizes.length - 1, i: 0 }); // はじめは筋1 (道すじが光っているところから)
  }
  close() {
    if (!this.on) return;
    this.on = false; this.cr = null;
    this.sheet.classList.add('hidden');
    document.body.classList.remove('sheet-open');
    this.h.onClose && this.h.onClose();
  }
  setBest(b) {
    this.best = b; this.g = b.g;
    this.bv.setGenomes(b.g, null);
    this.restart();
    const t = b.cross != null ? tr(`旗まで ${b.cross.toFixed(2)} 秒`, `${b.cross.toFixed(2)} s to the flag`) : tr(`12秒で ${(Math.max(0, b.dist) / 100).toFixed(1)} m`, `${(Math.max(0, b.dist) / 100).toFixed(1)} m in 12 s`);
    $('#br-sub').textContent = tr(`${genLabel(b.gen)}のいちばんの脳 · ${t}`, `The best brain of gen ${b.gen} · ${t}`);
    this.checkLatest();
    if (this.sel) this.pick(this.sel);
  }
  /** もっと新しいいちばんがいれば「最新の脳にする」を出す */
  checkLatest() {
    const L = this.h.latest ? this.h.latest() : null, btn = $('#br-new');
    const newer = !!(L && this.best && L.gen > this.best.gen);
    btn.classList.toggle('hidden', !newer);
    if (newer && btn.dataset.gen !== String(L.gen)) { btn.dataset.gen = String(L.gen); btn.textContent = tr(`🔄 最新の脳 (${genLabel(L.gen)}) にする`, `🔄 Use the newest brain (gen ${L.gen})`); }
  }
  useLatest() { const L = this.h.latest && this.h.latest(); if (L) this.setBest(L); }

  // ─── 走る1体 ───
  restart() {
    const c = this.cr = new Creature(this.c.bp, this.layout, this.g, this.env);
    let f = -Infinity; for (let i = 0; i < c.n; i++) f = Math.max(f, c.x[i]);
    this.f0 = f; this.t = 0; this.cross = null; this.hold = 0; this.acc = 0; this.camReady = false;
  }
  front() { const c = this.cr; let m = -Infinity; for (let i = 0; i < c.n; i++) m = Math.max(m, c.x[i]); return m; }
  update(dt) {
    if (!this.cr) return;
    if (this.hold > 0) { this.hold -= dt; if (this.hold <= 0) this.restart(); return; }
    this.acc += dt * FPS * (this.slow ? SLOW : 1);
    let n = Math.min(30, Math.floor(this.acc)); this.acc -= n;
    const steps = Math.round(this.env.evalSeconds * FPS);
    while (n-- > 0) {
      this.cr.step(); this.t++;
      if (this.cr.broken) { this.hold = 1; return; }
      if (this.cross == null && this.front() - this.f0 >= this.flagCm) this.cross = this.t / FPS;
      // 旗に着いたら少し走って、また最初から (ずっと見ていられるように)
      if (this.t >= steps || (this.cross != null && this.t / FPS > this.cross + 1.2)) { this.hold = 1.1; return; }
    }
  }
  aim(w, h, dt) {
    const z = clamp(Math.min((h * 0.42) / this.bodyH, (w * 0.42) / this.bodyW), 0.5, 3.2);
    const [cx] = this.cr.centroid();
    const x = cx + (w * 0.12) / z, cam = this.cam;
    if (!this.camReady) { cam.zoom = z; cam.x = x; this.camReady = true; }
    else { const k = Math.min(1, dt * 3); cam.zoom += (z - cam.zoom) * k; cam.x += (x - cam.x) * k; }
    cam.y = groundY(this.env.terrain, cam.x) + (h * 0.3) / cam.zoom;
  }
  renderRun(dt) {
    const { ctx, w, h } = fitCanvas(this.runCv, { px: 2 });
    this.vw = w; this.vh = h;
    this.aim(w, h, dt);
    const cam = this.cam, c = this.cr, G = this.glow || {};
    drawWorld(ctx, cam, w, h, this.env.terrain, { startX: this.startX, record: { x: this.startX + this.flagCm, label: `${this.flagCm / 100} m` } });
    ctx.save(); cam.apply(ctx, w, h);
    drawCreature(ctx, c, { tint: this.hue, glowEdges: G.edges, glowNodes: G.nodes });
    ctx.restore();
    // 選んだ筋肉・点の名札
    const sel = this.sel, L = this.layout.sizes.length;
    let at = null, label = null, col = PAL.white;
    if (sel && sel.l === L - 1) { const e = this.layout.outputs[sel.i].edge; at = mid(c, c.ea[e], c.eb[e]); label = this.outName(sel.i); col = muscleColor(sel.i, 2); }
    else if (sel && sel.l === 0) {
      const p = this.layout.inputs[sel.i];
      if (p.kind === 'node') { at = [c.x[p.idx], c.y[p.idx]]; label = tr(`点${p.idx + 1}`, `P${p.idx + 1}`); col = PAL.g2; }
      else if (p.kind === 'muscle') { at = mid(c, c.ea[p.edge], c.eb[p.edge]); label = this.outName(p.idx); col = muscleColor(p.idx, 2); }
    }
    if (at) tag(ctx, label, cam.sx(at[0], w), cam.sy(at[1], h) - 34, { clampW: w, color: col });
    const time = this.t / FPS;
    if (this.cross != null) tag(ctx, tr(`🏁 ${this.cross.toFixed(2)} 秒`, `🏁 ${this.cross.toFixed(2)} s`), 8, 8, { align: 'left', color: PAL.g2 });
    else tag(ctx, tr(`⏱ ${time.toFixed(1)} 秒`, `⏱ ${time.toFixed(1)} s`), 8, 8, { align: 'left' });
    if (this.slow) tag(ctx, tr('🐢 ゆっくり', '🐢 slow-mo'), w - 8, 8, { align: 'right', color: PAL.t3 });
  }
  /** 体のタップ: 筋肉 → その筋肉 / 点 → その点の接地の感覚 */
  tapBody(e) {
    if (!this.cr || !this.vw) return;
    const r = this.runCv.getBoundingClientRect(), cam = this.cam;
    const px = cam.wx(e.clientX - r.left, this.vw), py = cam.wy(e.clientY - r.top, this.vh), c = this.cr;
    let best = null, bd = 18 / cam.zoom;
    for (let i = 0; i < c.n; i++) { const d = Math.hypot(c.x[i] - px, c.y[i] - py); if (d < bd) { bd = d; best = { node: i }; } }
    const nodeD = bd;
    this.layout.outputs.forEach((o, j) => {
      const a = o.edge, A = [c.x[c.ea[a]], c.y[c.ea[a]]], B = [c.x[c.eb[a]], c.y[c.eb[a]]];
      const dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy || 1;
      const t = clamp(((px - A[0]) * dx + (py - A[1]) * dy) / L2, 0, 1);
      const d = Math.hypot(A[0] + dx * t - px, A[1] + dy * t - py);
      if (d < bd && d < nodeD - 2 / cam.zoom) { bd = d; best = { muscle: j }; }
    });
    if (!best) return;
    const L = this.layout.sizes.length;
    if (best.muscle != null) this.pick({ l: L - 1, i: best.muscle });
    else { const i = this.layout.inputs.findIndex(p => p.kind === 'node' && p.idx === best.node); if (i >= 0) this.pick({ l: 0, i }); }
  }

  // ─── 選ぶ・道すじ ───
  pick(sel) {
    this.sel = sel; this.bv.sel = sel;
    this.path = sel ? this.trace(sel) : null;
    this.glow = this.bodyGlow();
    this.renderChips(); this.renderSay();
  }
  W(l, j, i) { return this.g[weightIndex(this.layout.sizes, l, j, i)]; }
  /** 道すじ: links = [l, j, i, w] (層 l の j ← 層 l-1 の i)。筋肉からは入力側へ2本ずつ、感覚からは出力側へ */
  trace(sel) {
    const { sizes } = this.layout, L = sizes.length, links = [], key = new Set();
    const add = (l, j, i) => { const k = `${l}/${j}/${i}`; if (!key.has(k)) { key.add(k); links.push([l, j, i, this.W(l, j, i)]); } };
    const back = (l, j, k) => {
      const ins = range(sizes[l - 1]).map(i => ({ i, w: this.W(l, j, i) })).sort(byAbs).slice(0, k);
      for (const o of ins) { add(l, j, o.i); if (l - 1 > 0) back(l - 1, o.i, 2); }
    };
    const fwd = (l, i, k) => {
      const outs = range(sizes[l + 1]).map(j => ({ j, w: this.W(l + 1, j, i) })).sort(byAbs).slice(0, k);
      for (const o of outs) { add(l + 1, o.j, i); if (l + 1 < L - 1) fwd(l + 1, o.j, 1); }
    };
    if (sel.l === L - 1) back(L - 1, sel.i, 2);
    else if (sel.l === 0) fwd(0, sel.i, 2);
    else { back(sel.l, sel.i, 2); fwd(sel.l, sel.i, 2); } // 文の説明と同じ2本ずつ
    return { links };
  }
  /** 体の上で光らせるところ: 選んだ筋肉と、道すじの感覚 (接地の点・伸びを感じる筋肉) と、道すじの先の筋肉 */
  bodyGlow() {
    const res = { nodes: new Set(), edges: new Set() };
    if (!this.sel) return res;
    const { inputs, outputs, sizes } = this.layout, L = sizes.length;
    const mark = (l, i) => {
      if (l === L - 1) res.edges.add(outputs[i].edge);
      else if (l === 0) { const p = inputs[i]; if (p.kind === 'node') res.nodes.add(p.idx); else if (p.kind === 'muscle') res.edges.add(p.edge); }
    };
    mark(this.sel.l, this.sel.i);
    for (const [l, j, i] of this.path.links) { mark(l, j); mark(l - 1, i); }
    return res;
  }

  // ─── ことば ───
  inName(i) { return this.bv.text.input(this.layout.inputs[i]); }
  outName(j) { return tr(`筋${j + 1}`, `M${j + 1}`); }
  cellName(l, h) { return this.layout.sizes.length > 3 ? tr(`細胞${l}-${h + 1}`, `cell ${l}-${h + 1}`) : tr(`細胞${h + 1}`, `cell ${h + 1}`); }
  /** 感覚 i が強くなると、筋肉 j (s = 道すじの重みの符号の積) はどうなるか */
  effect(i, s, j = -1) {
    const p = this.layout.inputs[i], n = p.idx + 1;
    if (p.group === 'clock') return tr(`リズム (1秒に ${rhythmHz(this.g).toFixed(1)} 回) に合わせて、縮む・伸びるをくり返す`, `it contracts and stretches to the rhythm (${rhythmHz(this.g).toFixed(1)} times a second)`);
    if (p.group === 'touch') return s > 0 ? tr(`点${n}が地面に着くと伸びる`, `it stretches when P${n} touches the ground`) : tr(`点${n}が地面に着くと縮む`, `it contracts when P${n} touches the ground`);
    if (p.group === 'stretch') {
      if (p.idx === j) return s > 0 ? tr('自分が伸びると、もっと伸びようとする', 'when it stretches, it pushes to stretch even more') : tr('自分が伸びると、ばねのように縮もうとする', 'when it stretches, it pulls back like a spring');
      return s > 0 ? tr(`筋${n}が伸びると、いっしょに伸びる`, `it stretches when M${n} stretches`) : tr(`筋${n}が伸びると、逆に縮む`, `it contracts when M${n} stretches`);
    }
    if (p.idx === 0) return s > 0 ? tr('体が後ろに傾くと伸び、前に傾くと縮む', 'it stretches when the body tips back and contracts when it tips forward') : tr('体が前に傾くと伸び、後ろに傾くと縮む', 'it stretches when the body tips forward and contracts when it tips back');
    if (p.idx === 1) return s > 0 ? tr('まっすぐ立っているほど伸び、傾くほど縮む', 'it stretches when the body is upright and contracts as it tips over') : tr('まっすぐ立っているほど縮み、傾くほど伸びる', 'it contracts when the body is upright and stretches as it tips over');
    if (p.idx === 2) return s > 0 ? tr('前に速く進むほど伸びる', 'the faster it moves forward, the more it stretches') : tr('前に速く進むほど縮む', 'the faster it moves forward, the more it contracts');
    return s > 0 ? tr('体が上に動くと伸び、下に落ちると縮む', 'it stretches when the body moves up and contracts when it falls') : tr('体が上に動くと縮み、下に落ちると伸びる', 'it contracts when the body moves up and stretches when it falls');
  }
  /** 感覚の意味 */
  senseDesc(i) {
    const p = this.layout.inputs[i], n = p.idx + 1;
    if (p.group === 'touch') return tr(`点${n}が地面にふれていると 1、浮いていると 0。地面にふれている点は、体の上で金色になります。`, `1 while P${n} touches the ground, 0 in the air. Points on the ground turn gold on the body.`);
    if (p.group === 'stretch') return tr(`筋${n}がいまどれだけ伸びている (+) か、縮んでいる (−) か。自分の体の形を感じる感覚です。`, `How stretched (+) or contracted (−) M${n} is right now — the body's sense of its own shape.`);
    if (p.group === 'clock') return tr(`脳の中の時計。この生き物は1秒に ${rhythmHz(this.g).toFixed(2)} 回ゆれます (この速さも進化で決まる)。歩くリズムのもとになりやすい感覚です。`, `A clock inside the brain. This one swings ${rhythmHz(this.g).toFixed(2)} times a second (evolution sets the pace too). It often becomes the beat of the walk.`);
    return [
      tr('体の前後の傾き。後ろに傾くと +、前に傾くと −。', 'How the body tips: + when it tips back, − when it tips forward.'),
      tr('まっすぐ立っているほど 1、横倒しで 0、さかさまで −1。', '1 when upright, 0 on its side, −1 upside down.'),
      tr('前へ進む速さ。', 'How fast it moves forward.'),
      tr('上下の速さ。上へ +、下へ −。', 'Up-and-down speed: + going up, − going down.'),
    ][p.idx];
  }
  explain() {
    const sel = this.sel, { sizes, inputs } = this.layout, L = sizes.length;
    if (!sel) return {
      title: tr('脳と体のつながり', 'How the brain moves the body'), color: PAL.white,
      lines: [tr('左は体が感じていること (感覚)、まん中は考える細胞、右は筋肉への命令です。', 'Left: what the body senses. Middle: thinking cells. Right: orders to the muscles.'),
        tr('体の筋肉や点、図の丸、下のボタンをタップすると、つながりの道すじが光ります。', 'Tap a muscle or a point on the body, a circle in the diagram, or a button below to light up the path.')],
    };
    if (sel.l === L - 1) {
      const j = sel.i, H = L - 2;
      const cells = range(sizes[H]).map(h => ({ h, w: this.W(L - 1, j, h) })).sort(byAbs).slice(0, 2);
      const lines = [tr(`${this.outName(j)}は、おもに ${cells.map(c => this.cellName(H, c.h)).join(' と ')} から命令を受けています。`, `${this.outName(j)} gets its orders mostly from ${cells.map(c => this.cellName(H, c.h)).join(' and ')}.`)];
      for (const c of cells) {
        if (L === 3) {
          const t = range(sizes[0]).map(i => ({ i, w: this.W(1, c.h, i) })).sort(byAbs)[0];
          lines.push(tr(`${this.cellName(1, c.h)}は「${this.inName(t.i)}」によく反応 → ${this.effect(t.i, Math.sign(t.w * c.w), j)}。`, `${this.cellName(1, c.h)} reacts mostly to "${this.inName(t.i)}" → ${this.effect(t.i, Math.sign(t.w * c.w), j)}.`));
        } else lines.push(tr(`${this.cellName(H, c.h)}は、前の細胞たちがまとめた感覚から命令をつくります。`, `${this.cellName(H, c.h)} builds its order from what the earlier cells made of the senses.`));
      }
      return { title: tr(`${this.outName(j)}を動かしているもの`, `What drives ${this.outName(j)}`), color: muscleColor(j, 2), lines };
    }
    if (sel.l === 0) {
      const i = sel.i, p = inputs[i];
      const lines = [this.senseDesc(i)];
      if (L === 3) {
        const cells = range(sizes[1]).map(h => ({ h, w: this.W(1, h, i) })).sort(byAbs).slice(0, 2);
        const goes = cells.map(c => { const m = range(sizes[2]).map(j => ({ j, w: this.W(2, j, c.h) })).sort(byAbs)[0]; return { c, m, s: Math.sign(c.w * m.w) }; });
        lines.push(tr(`おもに ${goes.map(o => this.cellName(1, o.c.h)).join(' と ')} に伝わり、${goes.map(o => `${this.outName(o.m.j)}を${o.s > 0 ? '伸ばす' : '縮める'}`).join('・')} 方へはたらきます。`,
          `It feeds mostly into ${goes.map(o => this.cellName(1, o.c.h)).join(' and ')}, which push ${goes.map(o => `${this.outName(o.m.j)} to ${o.s > 0 ? 'stretch' : 'contract'}`).join(' and ')}.`));
      }
      return { title: tr(`感覚: ${this.inName(i)}`, `Sense: ${this.inName(i)}`), color: GROUP_COLOR[p.group], lines };
    }
    const k = sel.i, l = sel.l;
    const ins = range(sizes[l - 1]).map(i => ({ i, w: this.W(l, k, i) })).sort(byAbs).slice(0, 2);
    const outs = range(sizes[l + 1]).map(j => ({ j, w: this.W(l + 1, j, k) })).sort(byAbs).slice(0, 2);
    const inN = o => (l === 1 ? this.inName(o.i) : this.cellName(l - 1, o.i)), outN = o => (l + 1 === L - 1 ? this.outName(o.j) : this.cellName(l + 1, o.j));
    return {
      title: tr(`考える${this.cellName(l, k)}`, `Thinking ${this.cellName(l, k)}`), color: PAL.n7,
      lines: [tr(`「${ins.map(inN).join('」と「')}」をまとめて、${outs.map(o => `${outN(o)}を${o.w > 0 ? '伸ばす' : '縮める'}`).join('・')}命令を出します。`,
        `It combines "${ins.map(inN).join('" and "')}" and tells ${outs.map(o => `${outN(o)} to ${o.w > 0 ? 'stretch' : 'contract'}`).join(' and ')}.`)],
    };
  }
  renderSay() {
    const x = this.explain(), box = $('#br-say');
    box.innerHTML = '';
    box.append(el('b', { class: 'br-say-t', style: `color:${x.color}` }, x.title));
    const ul = el('ul');
    for (const t of x.lines) ul.append(el('li', {}, t.charAt(0).toUpperCase() + t.slice(1))); // 英語の文の頭は大文字 (cell 4 → Cell 4)
    box.append(ul, el('p', { id: 'br-now', class: 'br-now' }));
    this.lastNow = '';
    this.renderNow();
  }
  /** 「いま」の値 (何回かに1回書きかえる) */
  renderNow() {
    const sel = this.sel, box = $('#br-now');
    if (!box || !this.cr) return;
    let t = '';
    const L = this.layout.sizes.length, acts = this.cr.brain.acts;
    if (sel && sel.l === L - 1) {
      const v = this.cr.out[sel.i];
      t = v < -0.15 ? tr(`いま: 縮んでいる (${v.toFixed(2)})`, `Now: contracting (${v.toFixed(2)})`) : v > 0.15 ? tr(`いま: 伸びている (+${v.toFixed(2)})`, `Now: stretching (+${v.toFixed(2)})`) : tr('いま: ほぼ元の長さ', 'Now: about its resting length');
    } else if (sel && sel.l === 0) {
      const p = this.layout.inputs[sel.i], v = acts[0][sel.i];
      t = p.group === 'touch' ? (v > 0.5 ? tr('いま: 地面にふれている', 'Now: touching the ground') : tr('いま: 浮いている', 'Now: in the air')) : tr(`いまの値: ${v >= 0 ? '+' : ''}${v.toFixed(2)}`, `Value now: ${v >= 0 ? '+' : ''}${v.toFixed(2)}`);
    } else if (sel) {
      const v = acts[sel.l][sel.i];
      t = tr(`いまの強さ: ${v >= 0 ? '+' : ''}${v.toFixed(2)}`, `Activity now: ${v >= 0 ? '+' : ''}${v.toFixed(2)}`);
    }
    if (t !== this.lastNow) { box.textContent = t; this.lastNow = t; }
  }
  renderChips() {
    const box = $('#br-chips'), L = this.layout.sizes.length;
    box.innerHTML = '';
    this.layout.outputs.forEach((o, j) => {
      const on = this.sel && this.sel.l === L - 1 && this.sel.i === j;
      box.append(el('button', { type: 'button', class: `chip${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false', onclick: () => this.pick(on ? null : { l: L - 1, i: j }) },
        el('i', { style: `background:${muscleColor(j, 2)}` }), this.outName(j)));
    });
    const s = $('#br-slow');
    s.textContent = this.slow ? tr('▶ ふつうの速さ', '▶ Normal speed') : tr('🐢 ゆっくり', '🐢 Slow-mo');
    s.setAttribute('aria-pressed', this.slow ? 'true' : 'false');
  }

  // ─── 毎コマ ───
  frame(dt) {
    if (!this.on || !this.cr) return;
    this.update(dt);
    this.renderRun(dt);
    this.time = (this.time || 0) + dt * (this.slow ? SLOW : 1);
    this.bv.render(this.cr.brain.acts, null, this.time);
    this.overlay();
    this.tick = (this.tick || 0) + dt;
    if (this.tick > 0.15) { this.tick = 0; this.renderNow(); }
    this.latestT = (this.latestT || 0) + dt;
    if (this.latestT > 1) { this.latestT = 0; this.checkLatest(); }
  }
  /** 脳の図の上に、選んだものの道すじを太く重ねる (brainview.js が描いたすぐ後、同じキャンバスに) */
  overlay() {
    const st = this.brainCv.__px, bv = this.bv, P = this.path;
    if (!st || !P || !bv.pos) return;
    const ctx = st.lctx, D = st.px, pos = bv.pos, acts = this.cr.brain.acts, { sizes, inputs } = this.layout;
    const ends = ([l, j, i]) => {
      const a = pos[l - 1][i], b = pos[l][j], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const ra = bv.radius(l - 1) + 2 * D, rb = bv.radius(l) + 2 * D;
      return [a.x + (dx / len) * ra, a.y + (dy / len) * ra, b.x - (dx / len) * rb, b.y - (dy / len) * rb];
    };
    ctx.save();
    ctx.lineCap = 'butt';
    for (const pass of [0, 1]) for (const lk of P.links) {
      const [x0, y0, x1, y1] = ends(lk);
      ctx.strokeStyle = pass ? (lk[3] >= 0 ? PAL.o2 : PAL.b2) : PAL.ink;
      ctx.lineWidth = (pass ? 2 : 4) * D;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    // 信号の粒: いま流れているつながりほど速く (感覚 → 細胞 → 筋肉の向き)
    const T = ctx.getTransform();
    dotSpace(ctx);
    for (const lk of P.links) {
      const [l, , i, w] = lk, sv = w * acts[l - 1][i];
      if (Math.abs(sv) < 0.12) continue;
      const [x0, y0, x1, y1] = ends(lk);
      for (const off of [0, 0.5]) {
        const t = (this.time * (0.6 + Math.min(1.4, Math.abs(sv) * 0.6)) + off + i * 0.137) % 1;
        const [X, Y] = toDot(ctx, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, T);
        ctx.fillStyle = sv >= 0 ? PAL.g3 : PAL.white;
        ctx.fillRect(Math.round(X) - 1, Math.round(Y) - 1, 2, 2);
      }
    }
    ctx.restore();
    // 道すじの感覚の名前に下地、細胞に番号 (文の「細胞3」が図のどれかわかるように)
    const fs = clamp(bv.inSp * 0.85, 7, 12), used = new Set(), cells = new Set();
    for (const [l, j, i] of P.links) { if (l - 1 === 0) used.add(i); else cells.add(`${l - 1}/${i}`); if (l < sizes.length - 1) cells.add(`${l}/${j}`); }
    if (this.sel && this.sel.l === 0) used.add(this.sel.i);
    if (this.sel && this.sel.l > 0 && this.sel.l < sizes.length - 1) cells.add(`${this.sel.l}/${this.sel.i}`);
    ctx.save();
    ctx.font = `${fs}px system-ui`;
    if (fs >= 9.5) for (const i of used) {
      const p = pos[0][i], label = bv.text.input(inputs[i]), tw = ctx.measureText(label).width, x1 = p.x - bv.r0 - 2, x0 = x1 - tw - 6;
      ctx.fillStyle = PAL.n3; ctx.fillRect(x0, p.y - fs / 2 - 2, x1 - x0, fs + 4);
      ctx.fillStyle = GROUP_COLOR[inputs[i].group]; ctx.fillRect(x0, p.y + fs / 2 + 1, x1 - x0, D);
    }
    // 細胞の番号は丸の中に (白い字・黒いふち)
    ctx.font = '10px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = PAL.ink; ctx.fillStyle = PAL.white;
    for (const k of cells) {
      const [l, i] = k.split('/').map(Number), p = pos[l][i];
      ctx.strokeText(String(i + 1), p.x, p.y + 1); ctx.fillText(String(i + 1), p.x, p.y + 1);
    }
    ctx.restore();
  }
}

const mid = (c, a, b) => [(c.x[a] + c.x[b]) / 2, (c.y[a] + c.y[b]) / 2];
