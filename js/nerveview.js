/* =====================================================================
   SoftEvo — nerveview.js  🧠 脳と体を1枚に (縦の画面)
   ---------------------------------------------------------------------
   ・上が脳: 感覚 (体が感じていること) → 考える細胞 → 筋肉への命令 の3段
   ・下が体: いちばんの体が旗まで走る
   ・脳のいちばん下の「筋肉への命令」から、それぞれの筋肉へ同じ色の神経 (糸) がのびる。
     命令が流れると光の粒が糸を下りていき、筋肉が縮むと糸も筋肉も明るくなる (操り人形のように)
   ・足が地面に着くと、金色の火花が「接地」の感覚へ上っていく (体 → 脳)
   ・筋肉・点・細胞をタップすると、その道すじだけが太く光る (選ぶのは brainpanel.js)
   ・左右の並びは体に合わせる: 筋肉と足は、体の左にあるものほど左に並べる (糸が交差しにくい)
   ===================================================================== */
import { groundY, weightIndex } from './sim.js';
import { Camera, drawWorld, drawCreature } from './world.js';
import { restPose, tag } from './stage.js';
import { fitCanvas, PAL, muscleColor, signedColor, pixelDisc, dotSpace, toDot, clamp } from './ui.js';
import { tr } from './i18n.js';

const GROUP_COLOR = { stretch: PAL.p2, touch: PAL.g2, body: PAL.b2, clock: PAL.t3 };
const GROUP_NAME = () => ({ stretch: tr('伸び', 'stretch'), touch: tr('接地', 'touch'), body: tr('体', 'body'), clock: tr('リズム', 'rhythm') });
const BODY_MARK = ['∠', '|', '→', '↑']; // 傾き sin・傾き cos・前への速さ・上への速さ
const TOP_K = 3; // 細胞・筋肉ごとに描く、強いつながりの数
const SPARK = 0.45; // 足の火花が脳に着くまで (秒)

export class NerveView {
  constructor(canvas) {
    this.cv = canvas; this.cam = new Camera();
    this.key = ''; this.sparks = []; this.prev = null; this.camReady = false;
  }
  /** o: { bp, layout, env, flagCm, startX, bodyW, bodyH, hue } */
  setup(o) {
    Object.assign(this, o);
    const { bp, layout } = o, rp = restPose(bp), { inputs, outputs } = layout;
    const mx = j => { const e = bp.edges[outputs[j].edge]; return (rp.x[e.a] + rp.x[e.b]) / 2; };
    // 筋肉: 体の左から順に
    this.musOrder = outputs.map((_, j) => j).sort((a, b) => mx(a) - mx(b) || a - b);
    // 感覚: 伸び → 接地 → 体 → リズム。伸びと接地は、体の左から順に
    const key = p => (p.group === 'stretch' ? mx(p.idx) : p.group === 'touch' ? rp.x[p.idx] : p.idx);
    const order = ['stretch', 'touch', 'body', 'clock'];
    this.inOrder = inputs.map((p, i) => i).sort((a, b) => order.indexOf(inputs[a].group) - order.indexOf(inputs[b].group) || key(inputs[a]) - key(inputs[b]) || a - b);
    this.groups = [];
    this.groupOf = new Array(inputs.length);
    this.inOrder.forEach((i, k) => { const g = inputs[i].group, G = this.groups[this.groups.length - 1]; if (G && G.g === g) G.n++; else this.groups.push({ g, start: k, n: 1 }); this.groupOf[i] = this.groups.length - 1; });
    this.touchOf = new Map(); inputs.forEach((p, i) => { if (p.kind === 'node') this.touchOf.set(p.idx, i); });
    this.links = null; this.key = '';
    this.reset();
  }
  /** 走り直すとき (カメラと火花を戻す) */
  reset() { this.sparks = []; this.prev = null; this.camReady = false; }
  /** 強いつながりだけ: 層 l の各ニューロンへ、前の層から上位 TOP_K 本 */
  strong(g) {
    if (this.links && this.linksG === g) return this.links;
    const { sizes } = this.layout, out = [];
    for (let l = 1; l < sizes.length; l++) {
      for (let j = 0; j < sizes[l]; j++) {
        const arr = [];
        for (let i = 0; i < sizes[l - 1]; i++) arr.push({ i, w: g[weightIndex(sizes, l, j, i)] });
        arr.sort((a, b) => Math.abs(b.w) - Math.abs(a.w));
        for (const o of arr.slice(0, TOP_K)) out.push([l, j, o.i, o.w]);
      }
    }
    this.linksG = g;
    return (this.links = out);
  }
  /** 配置 (大きさが変わったときだけ) */
  place(w, h) {
    const k = `${w}x${h}`;
    if (k === this.key) return;
    this.key = k;
    const { sizes } = this.layout, L = sizes.length, pad = 10;
    const brainH = this.brainH = Math.round(clamp(h * 0.47, 190, 300));
    const ySense = 46, yMus = brainH - 30;
    const pos = this.pos = sizes.map(n => new Array(n));
    // 感覚 (グループの間にすき間)
    const gap = 0.9, slots = sizes[0] + (this.groups.length - 1) * gap, sp = (w - pad * 2) / slots;
    let x = pad + sp / 2;
    this.groups.forEach((G, gi) => {
      if (gi) x += sp * gap;
      G.x0 = x;
      for (let q = 0; q < G.n; q++) { pos[0][this.inOrder[G.start + q]] = { x, y: ySense }; x += sp; }
      G.x1 = x - sp;
    });
    this.spS = sp; this.r = [clamp(sp * 0.34, 2.5, 6)];
    // 考える細胞 (中の段。2段あれば2段)
    for (let l = 1; l < L - 1; l++) {
      const n = sizes[l], y = ySense + (yMus - ySense) * (l / (L - 1)), s = (w - pad * 2 - 20) / n;
      for (let i = 0; i < n; i++) pos[l][i] = { x: pad + 10 + s * (i + 0.5), y };
      this.r[l] = clamp(s * 0.3, 4, 8);
    }
    // 筋肉への命令 (体の左から順に。横に広がりすぎないように)
    const M = sizes[L - 1], sm = Math.min((w - pad * 2) / M, 58), x0 = w / 2 - (sm * M) / 2 + sm / 2;
    this.musOrder.forEach((j, q) => { pos[L - 1][j] = { x: x0 + sm * q, y: yMus }; });
    this.r[L - 1] = clamp(sm * 0.3, 6, 10);
  }
  /** 体のカメラ (下の段) */
  aim(w, bh, cr, dt) {
    const z = clamp(Math.min((bh * 0.4) / this.bodyH, (w * 0.42) / this.bodyW), 0.5, 3.2);
    const [cx] = cr.centroid(), cam = this.cam, x = cx + (w * 0.1) / z;
    if (!this.camReady || dt == null) { cam.zoom = z; cam.x = x; this.camReady = true; }
    else { const k = Math.min(1, dt * 3); cam.zoom += (z - cam.zoom) * k; cam.x += (x - cam.x) * k; }
    cam.y = groundY(this.env.terrain, cam.x) + (bh * 0.28) / cam.zoom;
  }
  /** 体の上の点 (世界の cm) → キャンバスの CSS px */
  sx(x) { return this.cam.sx(x, this.w); }
  sy(y) { return this.brainH + this.cam.sy(y, this.h - this.brainH); }

  /**
   * s: { cr (走っている体), g (脳の遺伝子), sel, path ({ links }), glow, time (粒の時計), dt, slow, t (歩数), cross, timeText }
   */
  render(s) {
    const { ctx, w, h, px } = fitCanvas(this.cv, { px: 2 });
    this.w = w; this.h = h; this.cr = s.cr;
    this.place(w, h);
    const { cr, sel } = s, { sizes, inputs } = this.layout, L = sizes.length, acts = cr.brain.acts, pos = this.pos, D = px;
    const BH = this.brainH, bh = h - BH;
    this.aim(w, bh, cr, s.dt);
    const cam = this.cam;
    const onPath = new Set(), pathNodes = new Set();
    if (s.path) for (const [l, j, i] of s.path.links) { onPath.add(`${l}/${j}/${i}`); pathNodes.add(`${l}/${j}`); pathNodes.add(`${l - 1}/${i}`); }
    if (sel) pathNodes.add(`${sel.l}/${sel.i}`);
    const selMus = sel && sel.l === L - 1 ? sel.i : -1;

    // ── 脳の段の地 ──
    ctx.fillStyle = PAL.ink; ctx.fillRect(0, 0, w, BH);
    // ── 体の段 (世界) ──
    ctx.save();
    ctx.beginPath(); ctx.rect(0, BH, w, bh); ctx.clip();
    ctx.translate(0, BH);
    drawWorld(ctx, cam, w, bh, this.env.terrain, { startX: this.startX, record: { x: this.startX + this.flagCm, label: `${this.flagCm / 100} m` } });
    ctx.restore();
    // 脳と体の境目
    ctx.fillStyle = PAL.n3; ctx.fillRect(0, BH - D, w, D);

    // ── 神経 (筋肉への命令 → 体の筋肉)。体より先に描く ──
    const mid = j => { const e = this.layout.outputs[j].edge; return [this.sx((cr.x[cr.ea[e]] + cr.x[cr.eb[e]]) / 2), this.sy((cr.y[cr.ea[e]] + cr.y[cr.eb[e]]) / 2)]; };
    const nerve = [];
    for (let j = 0; j < sizes[L - 1]; j++) {
      const p = pos[L - 1][j], [mx, my] = mid(j), a = cr.out[j], con = Math.max(0, -a), ext = Math.max(0, a);
      const level = con > 0.35 ? 2 : ext > 0.45 ? 0 : 1, chosen = j === selMus, dim = sel && !chosen && !pathNodes.has(`${L - 1}/${j}`);
      nerve.push({ j, x0: p.x, y0: p.y + this.r[L - 1] + D, x1: mx, y1: my, level, chosen, dim, cmd: acts[L - 1][j] });
    }
    ctx.lineCap = 'butt';
    for (const n of nerve) {
      if (n.chosen) { ctx.strokeStyle = PAL.ink; ctx.lineWidth = 4 * D; line(ctx, n); }
      ctx.strokeStyle = n.dim ? muscleColor(n.j, 0) : muscleColor(n.j, n.chosen ? 2 : n.level);
      ctx.lineWidth = (n.chosen || (!n.dim && n.level === 2) ? 2 : 1) * D;
      line(ctx, n);
    }

    // ── 体 ──
    ctx.save();
    ctx.beginPath(); ctx.rect(0, BH, w, bh); ctx.clip();
    ctx.translate(0, BH); cam.apply(ctx, w, bh);
    drawCreature(ctx, cr, { tint: this.hue, glowEdges: s.glow && s.glow.edges, glowNodes: s.glow && s.glow.nodes });
    ctx.restore();

    // ── 脳の中のつながり (強いものだけ。選んでいれば道すじ以外は暗く) ──
    const links = this.strong(s.g);
    for (const [l, j, i, wv] of links) {
      if (onPath.has(`${l}/${j}/${i}`)) continue;
      const sv = wv * acts[l - 1][i];
      let col = sel ? PAL.n2 : signedColor(sv, 0.15) || PAL.n3;
      if (!sel && Math.abs(sv) < 0.15) col = Math.abs(wv) > 1.2 ? PAL.n3 : PAL.n2;
      ctx.strokeStyle = col; ctx.lineWidth = D;
      seg(ctx, pos[l - 1][i], pos[l][j]);
    }
    if (s.path) for (const pass of [0, 1]) for (const [l, j, i, wv] of s.path.links) {
      ctx.strokeStyle = pass ? (wv >= 0 ? PAL.o2 : PAL.b2) : PAL.ink;
      ctx.lineWidth = (pass ? 2 : 4) * D;
      seg(ctx, pos[l - 1][i], pos[l][j], this.r[l - 1] + 2 * D, this.r[l] + 2 * D);
    }

    // ── 粒・火花・ニューロン (ドット単位) ──
    const T = ctx.getTransform();
    dotSpace(ctx);
    const dot = (x, y, c, n = 2) => { const [X, Y] = toDot(ctx, x, y, T); ctx.fillStyle = c; ctx.fillRect(Math.round(X) - (n >> 1), Math.round(Y) - (n >> 1), n, n); };
    // 脳の中の信号の粒 (いま強く流れているつながり・選んだ道すじ)
    const flow = s.path ? s.path.links : links;
    for (const [l, j, i, wv] of flow) {
      const sv = wv * acts[l - 1][i];
      if (Math.abs(sv) < (s.path ? 0.12 : 0.6)) continue;
      const a = pos[l - 1][i], b = pos[l][j], t = (s.time * (0.6 + Math.min(1.4, Math.abs(sv) * 0.6)) + i * 0.137 + j * 0.311) % 1;
      dot(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, sv >= 0 ? PAL.g3 : PAL.white);
    }
    // 神経を下りる命令の粒 (命令が強いほど速く・多く)
    for (const n of nerve) {
      if (n.dim || Math.abs(n.cmd) < 0.25) continue;
      const k = Math.abs(n.cmd) > 0.7 ? 2 : 1;
      for (let q = 0; q < k; q++) {
        const t = (s.time * (0.7 + Math.abs(n.cmd)) + q / k + n.j * 0.29) % 1;
        dot(n.x0 + (n.x1 - n.x0) * t, n.y0 + (n.y1 - n.y0) * t, n.cmd < 0 ? PAL.white : muscleColor(n.j, 2));
      }
    }
    // 足が地面に着いた → 金色の火花が「接地」の感覚へ
    const c = cr.contact;
    if (this.prev && this.prev.length === c.length) for (let k = 0; k < c.length; k++) if (c[k] && !this.prev[k] && this.touchOf.has(k)) this.sparks.push({ k, t: 0 });
    this.prev = Uint8Array.from(c);
    const adv = (s.dt || 0) * (s.slow ? 0.3 : 1) / SPARK;
    this.sparks = this.sparks.filter(sp => (sp.t += adv) < 1);
    for (const sp of this.sparks) {
      const a = [this.sx(cr.x[sp.k]), this.sy(cr.y[sp.k])], b = pos[0][this.touchOf.get(sp.k)];
      for (let q = 0; q < 3; q++) {
        const t = Math.max(0, sp.t - q * 0.05), e = 1 - (1 - t) * (1 - t);
        dot(a[0] + (b.x - a[0]) * e, a[1] + (b.y - a[1]) * e, q ? PAL.g1 : PAL.g3, q ? 1 : 2);
      }
    }
    // 選んだ足: 足から「接地」の感覚へ点線
    if (sel && sel.l === 0 && inputs[sel.i].kind === 'node') {
      const k = inputs[sel.i].idx, a = [this.sx(cr.x[k]), this.sy(cr.y[k])], b = pos[0][sel.i], n = Math.max(2, Math.round(Math.hypot(b.x - a[0], b.y - a[1]) / (4 * D)));
      for (let q = 0; q <= n; q += 2) dot(a[0] + (b.x - a[0]) * (q / n), a[1] + (b.y - a[1]) * (q / n), PAL.g2, 1);
    }
    // ニューロン
    for (let l = 0; l < L; l++) {
      const R = Math.max(1, Math.round(this.r[l] / D));
      for (let i = 0; i < sizes[l]; i++) {
        const p = pos[l][i], v = acts[l][i], [X, Y] = toDot(ctx, p.x, p.y, T), on = pathNodes.has(`${l}/${i}`), isSel = sel && sel.l === l && sel.i === i;
        let ring, fill;
        if (l === 0) {
          const g = inputs[i].group;
          ring = GROUP_COLOR[g];
          fill = g === 'touch' ? (v > 0.5 ? PAL.g2 : PAL.n2) : signedColor(v, 0.15) || PAL.n2;
        } else if (l === L - 1) {
          const a = cr.out[i], con = Math.max(0, -a), ext = Math.max(0, a);
          ring = muscleColor(i, 2); fill = muscleColor(i, con > 0.35 ? 2 : ext > 0.45 ? 0 : 1);
        } else { ring = PAL.n6; fill = signedColor(v, 0.15) || PAL.n2; }
        if (sel && !on) ring = l === L - 1 ? muscleColor(i, 0) : PAL.n4;
        if (isSel) pixelDisc(ctx, X, Y, R + 2, PAL.white);
        else if (on) pixelDisc(ctx, X, Y, R + 1, PAL.white);
        pixelDisc(ctx, X, Y, R, ring);
        if (R >= 2) pixelDisc(ctx, X, Y, R - 1, fill);
      }
    }
    ctx.restore();

    // ── 文字 ──
    ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
    const lab = (t, x, y, col, o = {}) => { ctx.font = `${o.fs || 10}px system-ui`; ctx.textAlign = o.align || 'left'; ctx.lineWidth = 3; ctx.strokeStyle = PAL.ink; ctx.strokeText(t, x, y); ctx.fillStyle = col; ctx.fillText(t, x, y); };
    lab(tr('感覚 — 体が感じていること', 'SENSES — what the body feels'), 8, 13, PAL.n6, { fs: 11 });
    // 感覚のグループ名と番号
    const names = GROUP_NAME();
    for (const G of this.groups) {
      const span = G.x1 - G.x0 + this.spS, t = names[G.g];
      ctx.font = '10px system-ui';
      if (ctx.measureText(t).width <= span + 6) lab(t, (G.x0 + G.x1) / 2, pos[0][0].y - this.r[0] - 7, GROUP_COLOR[G.g], { align: 'center' });
    }
    // 感覚の番号 (点4・筋7 など)。グループの中で重なるなら、光っている道すじの分だけ
    ctx.font = '10px system-ui';
    const markOf = p => (p.group === 'stretch' || p.group === 'touch' ? String(p.idx + 1) : p.group === 'body' ? BODY_MARK[p.idx] : (p.idx ? 'c' : 's'));
    const fits = this.groups.map(G => { let m = 0; for (let q = 0; q < G.n; q++) m = Math.max(m, ctx.measureText(markOf(inputs[this.inOrder[G.start + q]])).width); return m + 3 <= this.spS; });
    inputs.forEach((p, i) => {
      const on = pathNodes.has(`0/${i}`);
      if (!fits[this.groupOf[i]] && !on) return;
      lab(markOf(p), pos[0][i].x, pos[0][i].y + this.r[0] + 11, on ? PAL.white : GROUP_COLOR[p.group], { align: 'center' });
    });
    for (let l = 1; l < L - 1; l++) {
      lab(L > 3 ? tr(`考える細胞 ${l}`, `CELLS ${l}`) : tr('考える細胞', 'THINKING CELLS'), 8, pos[l][0].y - this.r[l] - 6, PAL.n6, { fs: 11 });
      if (this.r[l] >= 5.5) for (let i = 0; i < sizes[l]; i++) lab(String(i + 1), pos[l][i].x, pos[l][i].y + 4, pathNodes.has(`${l}/${i}`) ? PAL.white : PAL.n7, { align: 'center' });
    }
    lab(tr('筋肉への命令 ↓', 'ORDERS TO MUSCLES ↓'), 8, pos[L - 1][0].y - this.r[L - 1] - 6, PAL.n6, { fs: 11 });
    for (let j = 0; j < sizes[L - 1]; j++) lab(String(j + 1), pos[L - 1][j].x, pos[L - 1][j].y + 4, PAL.white, { align: 'center', fs: 11 });
    // 体の段の札
    const time = s.t;
    if (s.cross != null) tag(ctx, tr(`🏁 ${s.cross.toFixed(2)} 秒`, `🏁 ${s.cross.toFixed(2)} s`), 8, BH + 8, { align: 'left', color: PAL.g2 });
    else tag(ctx, tr(`⏱ ${time.toFixed(1)} 秒`, `⏱ ${time.toFixed(1)} s`), 8, BH + 8, { align: 'left' });
    if (s.slow) tag(ctx, tr('🐢 ゆっくり', '🐢 slow-mo'), w - 8, BH + 8, { align: 'right', color: PAL.t3 });
    if (selMus >= 0) { const [mx, my] = mid(selMus); tag(ctx, tr(`筋${selMus + 1}`, `M${selMus + 1}`), mx, Math.max(BH + 34, my - 34), { clampW: w, color: muscleColor(selMus, 2) }); }
    else if (sel && sel.l === 0 && inputs[sel.i].kind === 'node') { const k = inputs[sel.i].idx; tag(ctx, tr(`点${k + 1}`, `P${k + 1}`), this.sx(cr.x[k]), Math.max(BH + 34, this.sy(cr.y[k]) - 34), { clampW: w, color: PAL.g2 }); }
  }

  /** タップ: 脳の段ならいちばん近いニューロン、体の段なら筋肉か点 → { l, i } */
  hit(clientX, clientY) {
    if (!this.pos || !this.cr) return null;
    const r = this.cv.getBoundingClientRect(), x = clientX - r.left, y = clientY - r.top, { sizes, inputs, outputs } = this.layout, L = sizes.length;
    if (y < this.brainH) {
      let best = null, bd = 18;
      this.pos.forEach((row, l) => row.forEach((p, i) => { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = { l, i }; } }));
      return best;
    }
    const cr = this.cr, cam = this.cam, wx = cam.wx(x, this.w), wy = cam.wy(y - this.brainH, this.h - this.brainH);
    let best = null, bd = 18 / cam.zoom;
    for (let i = 0; i < cr.n; i++) { const d = Math.hypot(cr.x[i] - wx, cr.y[i] - wy); if (d < bd) { bd = d; best = { node: i }; } }
    const nodeD = bd;
    outputs.forEach((o, j) => {
      const A = [cr.x[cr.ea[o.edge]], cr.y[cr.ea[o.edge]]], B = [cr.x[cr.eb[o.edge]], cr.y[cr.eb[o.edge]]];
      const dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy || 1, t = clamp(((wx - A[0]) * dx + (wy - A[1]) * dy) / L2, 0, 1);
      const d = Math.hypot(A[0] + dx * t - wx, A[1] + dy * t - wy);
      if (d < bd && d < nodeD - 2 / cam.zoom) { bd = d; best = { muscle: j }; }
    });
    if (!best) return null;
    if (best.muscle != null) return { l: L - 1, i: best.muscle };
    const i = inputs.findIndex(p => p.kind === 'node' && p.idx === best.node);
    return i >= 0 ? { l: 0, i } : null;
  }
}

function line(ctx, n) { ctx.beginPath(); ctx.moveTo(n.x0, n.y0); ctx.lineTo(n.x1, n.y1); ctx.stroke(); }
/** 2つのニューロンを結ぶ線 (ra, rb: 丸の手前で止める) */
function seg(ctx, a, b, ra = 0, rb = 0) {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  ctx.beginPath(); ctx.moveTo(a.x + (dx / len) * ra, a.y + (dy / len) * ra); ctx.lineTo(b.x - (dx / len) * rb, b.y - (dy / len) * rb); ctx.stroke();
}
