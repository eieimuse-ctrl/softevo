/* =====================================================================
   SoftEvo — brainsmooth.js
   ③ 脳と筋肉: 「感覚 → 考える細胞 → 筋肉への命令」を、動いている生き物と同時に光らせる
   ---------------------------------------------------------------------
   ・感覚は意味でまとめる: リズム (体内時計) / 地面にふれている点 / 体の傾き・速さ / 筋肉の伸び
     (筋肉の伸びの感覚と、筋肉への命令は、体の上の筋肉と同じ色)
   ・線はつながり (強さ = 太さ、オレンジ = 同じ向き、青 = 逆向き)。どの細胞も、強いつながり上位だけ描く
   ・いま信号が流れているつながりほど明るく、粒が流れる
   ・筋肉 (または感覚・細胞) を選ぶと、それを動かしている道すじだけが光り、意味を文で説明する
   ===================================================================== */
import { weightIndex, biasIndex, rhythmHz } from './sim.js';
import { hiCanvas, mColor, rgba, roundRect } from './smooth.js';
import { tr } from './i18n.js';

const POS = '#ff9e3d', NEG = '#46bfff', CLOCK = '#43e0a8', TOUCH = '#b8f25c', BODYC = '#8fd3ff';
const TOP_IN = 4; // 細胞・命令ごとに描く強いつながりの数

export class BrainDiagram {
  /** hooks: { onSelect(sel) } */
  constructor(canvas, hooks = {}) {
    this.canvas = canvas; this.hooks = hooks;
    this.layout = null; this.g = null; this.sel = null; this.P = null; this.key = '';
    canvas.addEventListener('pointerup', e => {
      const r = canvas.getBoundingClientRect(), hit = this.hit(e.clientX - r.left, e.clientY - r.top);
      this.select(hit && this.sel && hit.kind === this.sel.kind && hit.i === this.sel.i ? null : hit, true);
    });
  }
  setRun(layout) {
    this.layout = layout; this.sel = null; this.key = '';
    // 見せる順: リズム → 地面 → 傾き・速さ → 筋肉の伸び (感覚の番号はそのまま)
    const order = { clock: 0, touch: 1, body: 2, stretch: 3 };
    this.inOrder = layout.inputs.map((p, i) => ({ p, i })).sort((a, b) => order[a.p.group] - order[b.p.group] || a.i - b.i).map(o => o.i);
  }
  setGenome(g) { this.g = g; this.maxW = null; this.edges = null; }
  select(sel, user = false) { this.sel = sel; this.hooks.onSelect && this.hooks.onSelect(sel, user); }

  // ─── 名前 ───
  inName(i) {
    const p = this.layout.inputs[i];
    if (p.group === 'clock') return tr(`リズム ${p.idx ? 'B' : 'A'}`, `rhythm ${p.idx ? 'B' : 'A'}`);
    if (p.group === 'touch') return tr(`点${p.idx + 1} 接地`, `P${p.idx + 1} touch`);
    if (p.group === 'stretch') return tr(`筋${p.idx + 1} の伸び`, `M${p.idx + 1} stretch`);
    return [tr('前後の傾き', 'lean'), tr('まっすぐ度', 'upright'), tr('前への速さ', 'speed →'), tr('上への速さ', 'speed ↑')][p.idx];
  }
  inColor(i) {
    const p = this.layout.inputs[i];
    return p.group === 'clock' ? CLOCK : p.group === 'touch' ? TOUCH : p.group === 'stretch' ? mColor(p.idx) : BODYC;
  }
  outName(j) { return tr(`筋${j + 1}`, `M${j + 1}`); }
  cellName(h) { return tr(`細胞${h + 1}`, `cell ${h + 1}`); }
  static groupName(g) { return { clock: tr('リズム (体内時計)', 'Rhythm (inner clock)'), touch: tr('地面にふれている点', 'Touching the ground'), body: tr('体の傾き・速さ', 'Lean & speed'), stretch: tr('筋肉の伸び', 'Muscle stretch') }[g]; }

  // ─── 配置 ───
  place(w, h) {
    const key = `${w}x${h}`;
    if (key === this.key && this.P) return;
    this.key = key;
    const { sizes } = this.layout, nIn = sizes[0], H = sizes[1], M = sizes[sizes.length - 1];
    const top = 30, bot = 10, xin = Math.round(Math.min(118, w * 0.33)), xh = Math.round(w * 0.56), xo = Math.round(w - Math.min(78, w * 0.2));
    // 感覚: グループの間にすき間
    const groups = [];
    for (const i of this.inOrder) { const g = this.layout.inputs[i].group; if (!groups.length || groups[groups.length - 1].g !== g) groups.push({ g, list: [] }); groups[groups.length - 1].list.push(i); }
    const slots = nIn + (groups.length - 1) * 0.8, sp = (h - top - bot) / slots;
    const inP = new Array(nIn);
    let y = top + sp / 2;
    groups.forEach((gr, gi) => { if (gi) y += sp * 0.8; gr.y0 = y; for (const i of gr.list) { inP[i] = { x: xin, y }; y += sp; } gr.y1 = y - sp; });
    const hs = Math.min(30, (h - top - bot) / H), hy0 = top + (h - top - bot - hs * H) / 2 + hs / 2;
    const os = Math.min(40, (h - top - bot) / M), oy0 = top + (h - top - bot - os * M) / 2 + os / 2;
    // 考える細胞の段 (ふつうは1段。設定で2段のときは2列に)
    const L = sizes.length, hPs = [];
    for (let l = 1; l < L - 1; l++) {
      const n = sizes[l], s2 = Math.min(30, (h - top - bot) / n), y0 = top + (h - top - bot - s2 * n) / 2 + s2 / 2;
      const x = L === 3 ? xh : Math.round(xin + (xo - xin) * l / (L - 1));
      hPs[l] = Array.from({ length: n }, (_, k) => ({ x, y: y0 + k * s2 }));
    }
    this.P = {
      inP, groups, sp, xin, xh, xo, hPs,
      hP: hPs[1], hs,
      oP: Array.from({ length: M }, (_, k) => ({ x: xo, y: oy0 + k * os })), os,
      rIn: Math.max(2.5, Math.min(6, sp * 0.32)), rH: Math.max(4, Math.min(9, hs * 0.32)),
    };
  }
  /** 描く線 (細胞・命令ごとに強い上位) */
  strongEdges() {
    if (this.edges) return this.edges;
    const { sizes } = this.layout, g = this.g, L = sizes.length;
    let maxW = 1e-6;
    for (let i = 0; i < g.length - 1; i++) maxW = Math.max(maxW, Math.abs(g[i]));
    this.maxW = maxW;
    const E = [];
    for (let l = 1; l < L; l++) {
      for (let j = 0; j < sizes[l]; j++) {
        const arr = [];
        for (let i = 0; i < sizes[l - 1]; i++) arr.push({ l, j, i, w: g[weightIndex(sizes, l, j, i)] });
        arr.sort((a, b) => Math.abs(b.w) - Math.abs(a.w));
        E.push(...arr.slice(0, TOP_IN));
      }
    }
    return (this.edges = E);
  }
  posOf(l, i) {
    const L = this.layout.sizes.length;
    return l === 0 ? this.P.inP[i] : l === L - 1 ? this.P.oP[i] : this.P.hPs[l][i];
  }
  outputPos(j) { return this.P ? this.P.oP[j] : null; }
  inputPos(i) { return this.P ? this.P.inP[i] : null; }

  hit(x, y) {
    if (!this.P) return null;
    const { inP, hP, oP } = this.P;
    let best = null, bd = 22;
    const test = (list, kind) => list.forEach((p, i) => { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = { kind, i }; } });
    test(hP, 'hidden'); test(oP, 'muscle'); test(inP, 'input');
    if (!best && x < this.P.xin) inP.forEach((p, i) => { const d = Math.abs(p.y - y); if (d < Math.max(7, this.P.sp / 2) && d < bd) { bd = d; best = { kind: 'input', i }; } });
    if (!best && x > this.P.xo - 10) oP.forEach((p, i) => { const d = Math.abs(p.y - y); if (d < Math.max(10, this.P.os / 2) && d < bd) { bd = d; best = { kind: 'muscle', i }; } });
    return best;
  }

  /** 選んだもの → 光らせる線の集合 (key: "l:j:i") */
  path(sel) {
    const res = new Set();
    if (!sel) return res;
    const { sizes } = this.layout, g = this.g, L = sizes.length, H = sizes[1];
    if (L !== 3) return res; // 細胞が2段のときは道すじを出さない (点だけ光らせる)
    const W = (l, j, i) => g[weightIndex(sizes, l, j, i)];
    const topIn = (l, j, k) => Array.from({ length: sizes[l - 1] }, (_, i) => ({ i, a: Math.abs(W(l, j, i)) })).sort((a, b) => b.a - a.a).slice(0, k).map(o => o.i);
    if (sel.kind === 'muscle') {
      for (const h of topIn(L - 1, sel.i, 3)) { res.add(`${L - 1}:${sel.i}:${h}`); for (const i of topIn(1, h, 2)) res.add(`1:${h}:${i}`); }
    } else if (sel.kind === 'hidden') {
      for (const i of topIn(1, sel.i, 3)) res.add(`1:${sel.i}:${i}`);
      const outs = Array.from({ length: sizes[L - 1] }, (_, j) => ({ j, a: Math.abs(W(L - 1, j, sel.i)) })).sort((a, b) => b.a - a.a).slice(0, 2);
      for (const o of outs) res.add(`${L - 1}:${o.j}:${sel.i}`);
    } else {
      const hs = Array.from({ length: H }, (_, h) => ({ h, a: Math.abs(W(1, h, sel.i)) })).sort((a, b) => b.a - a.a).slice(0, 3);
      for (const o of hs) {
        res.add(`1:${o.h}:${sel.i}`);
        const outs = Array.from({ length: sizes[L - 1] }, (_, j) => ({ j, a: Math.abs(W(L - 1, j, o.h)) })).sort((a, b) => b.a - a.a).slice(0, 1);
        for (const q of outs) res.add(`${L - 1}:${q.j}:${o.h}`);
      }
    }
    return res;
  }

  render(acts, time) {
    const { ctx, w, h } = hiCanvas(this.canvas);
    ctx.fillStyle = '#0b0f24'; roundRect(ctx, 0, 0, w, h, 10); ctx.fill();
    if (!this.layout || !this.g) return;
    this.place(w, h);
    const { sizes } = this.layout, L = sizes.length, P = this.P, g = this.g;
    const edges = this.strongEdges(), maxW = this.maxW, sel = this.sel, hot = this.path(sel);
    // 見出し
    ctx.font = '600 11px system-ui, sans-serif'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#8197cf';
    ctx.textAlign = 'center';
    ctx.fillText(tr('① 感覚', '① Senses'), Math.min(P.xin - 30, 60), 16);
    ctx.fillText(tr('② 考える細胞', '② Thinking cells'), P.xh, 16);
    ctx.fillText(tr('③ 筋肉への命令', '③ Muscle commands'), Math.min(w - 44, P.xo + 10), 16);
    // つながり
    ctx.lineCap = 'round';
    const pulses = [];
    for (const e of edges) {
      const a = this.posOf(e.l - 1, e.i), b = this.posOf(e.l, e.j);
      const src = acts ? acts[e.l - 1][e.i] : 0, sig = e.w * src, act = Math.min(1, Math.abs(sig) / 1.2);
      const key = `${e.l}:${e.j}:${e.i}`, on = !sel || hot.has(key);
      const col = e.w >= 0 ? POS : NEG;
      const alpha = sel ? (on ? 0.95 : 0.05) : 0.14 + 0.7 * act;
      ctx.strokeStyle = rgba(col, alpha);
      ctx.lineWidth = 0.7 + 2.6 * Math.abs(e.w) / maxW + (sel && on ? 1 : 0);
      const mx = (a.x + b.x) / 2;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.bezierCurveTo(mx, a.y, mx, b.y, b.x, b.y); ctx.stroke();
      if (on && act > 0.3) pulses.push([a, b, sig, e.l * 997 + e.j * 31 + e.i]);
    }
    // 信号の粒
    for (const [a, b, sig, k] of pulses) {
      const t = (time * (0.6 + Math.min(1.4, Math.abs(sig))) + (k * 0.618) % 1) % 1;
      const mx = (a.x + b.x) / 2, u = 1 - t;
      const x = u * u * u * a.x + 3 * u * u * t * mx + 3 * u * t * t * mx + t * t * t * b.x;
      const y = u * u * u * a.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t * t * t * b.y;
      ctx.fillStyle = sig >= 0 ? '#fff4b8' : '#e0f4ff';
      ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 7); ctx.fill();
    }
    const dimmed = (kind, i) => sel && !(sel.kind === kind && sel.i === i) && ![...hot].some(k => { const [l, j, q] = k.split(':').map(Number); return (kind === 'input' && l === 1 && q === i) || (kind === 'hidden' && ((l === 1 && j === i) || (l === L - 1 && q === i))) || (kind === 'muscle' && l === L - 1 && j === i); });
    // 感覚 (グループ名と点)
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    const showLabels = P.sp >= 10.5;
    for (const gr of P.groups) {
      if (!showLabels) { ctx.font = '600 10.5px system-ui, sans-serif'; ctx.fillStyle = gr.g === 'stretch' ? '#ff62d0' : gr.g === 'touch' ? TOUCH : gr.g === 'clock' ? CLOCK : BODYC; ctx.fillText(BrainDiagram.groupName(gr.g), P.xin - P.rIn - 6, (gr.y0 + gr.y1) / 2); }
    }
    for (let i = 0; i < sizes[0]; i++) {
      const p = P.inP[i], v = acts ? acts[0][i] : 0, col = this.inColor(i), dim = dimmed('input', i);
      ctx.globalAlpha = dim ? 0.3 : 1;
      ctx.fillStyle = rgba(col, 0.2 + 0.8 * Math.min(1, Math.abs(v)));
      ctx.strokeStyle = col; ctx.lineWidth = sel && sel.kind === 'input' && sel.i === i ? 2.5 : 1.2;
      ctx.beginPath(); ctx.arc(p.x, p.y, P.rIn, 0, 7); ctx.fill(); ctx.stroke();
      if (showLabels) { ctx.font = `${Math.min(12, P.sp * 0.85)}px system-ui, sans-serif`; ctx.fillStyle = col; ctx.fillText(this.inName(i), p.x - P.rIn - 5, p.y); }
      ctx.globalAlpha = 1;
    }
    // 考える細胞
    for (let l = 1; l < L - 1; l++) for (let k = 0; k < sizes[l]; k++) {
      const p = P.hPs[l][k], v = acts ? acts[l][k] : 0, dim = l === 1 ? dimmed('hidden', k) : !!sel;
      ctx.globalAlpha = dim ? 0.3 : 1;
      ctx.fillStyle = v >= 0 ? rgba(POS, 0.15 + 0.85 * Math.abs(v)) : rgba(NEG, 0.15 + 0.85 * Math.abs(v));
      ctx.strokeStyle = sel && sel.kind === 'hidden' && sel.i === k ? '#ffffff' : '#8197cf'; ctx.lineWidth = sel && sel.kind === 'hidden' && sel.i === k ? 2.5 : 1.2;
      ctx.beginPath(); ctx.arc(p.x, p.y, P.rH, 0, 7); ctx.fill(); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // 筋肉への命令: 筋肉の色の札と、縮む (−) ⇄ 伸びる (+) の目盛
    ctx.textBaseline = 'middle';
    for (let j = 0; j < sizes[L - 1]; j++) {
      const p = P.oP[j], v = acts ? acts[L - 1][j] : 0, col = mColor(j), dim = dimmed('muscle', j), isSel = sel && sel.kind === 'muscle' && sel.i === j;
      ctx.globalAlpha = dim ? 0.3 : 1;
      const r = Math.max(6, Math.min(11, P.os * 0.3));
      ctx.fillStyle = rgba(col, 0.25 + 0.75 * Math.max(0, -v)); ctx.strokeStyle = isSel ? '#ffffff' : col; ctx.lineWidth = isSel ? 3 : 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fill(); ctx.stroke();
      ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = col;
      ctx.fillText(this.outName(j), p.x + r + 5, p.y - (P.os >= 22 ? 6 : 0));
      if (P.os >= 22) {
        const bx = p.x + r + 5, bw = Math.min(46, w - bx - 6), by = p.y + 5;
        ctx.fillStyle = 'rgba(129,151,207,0.25)'; ctx.fillRect(bx, by - 2, bw, 4);
        const m = bx + bw / 2, x1 = m + (bw / 2) * Math.max(-1, Math.min(1, v));
        ctx.fillStyle = v < 0 ? col : 'rgba(245,247,255,0.7)'; ctx.fillRect(Math.min(m, x1), by - 3, Math.abs(x1 - m), 6);
        ctx.fillStyle = '#f5f7ff'; ctx.fillRect(m - 0.5, by - 4, 1, 8);
      }
      ctx.globalAlpha = 1;
    }
  }

  // ─── 説明 (重みと符号から、ことばで) ───
  /** 選んだものの説明: { title, color, lines: [文] } */
  explain(sel, acts) {
    if (!sel || !this.g) return null;
    const { sizes, inputs } = this.layout, g = this.g, L = sizes.length, H = sizes[1];
    if (L !== 3 && sel.kind !== 'input') return { title: sel.kind === 'muscle' ? tr(`筋${sel.i + 1}`, `Muscle ${sel.i + 1}`) : tr('考える細胞', 'Thinking cell'), color: sel.kind === 'muscle' ? mColor(sel.i) : '#c3cff0', lines: [tr('この生き物は考える細胞が2段あります。感覚 → 細胞 → 細胞 → 筋肉の順に信号が流れます。', 'This creature has two layers of thinking cells: senses → cells → cells → muscles.')] };
    const W = (l, j, i) => g[weightIndex(sizes, l, j, i)];
    const effect = (i, s) => { // 感覚 i が大きいとき、命令を + (伸ばす) か − (縮める) か
      const p = inputs[i], n = this.inName(i);
      if (p.group === 'clock') return tr('リズムに合わせて、縮む・伸びるをくり返す', 'it contracts and stretches to the beat of the rhythm');
      if (p.group === 'touch') return s > 0 ? tr(`点${p.idx + 1}が地面に着くと伸びる`, `it stretches when P${p.idx + 1} touches the ground`) : tr(`点${p.idx + 1}が地面に着くと縮む`, `it contracts when P${p.idx + 1} touches the ground`);
      if (p.group === 'stretch') return s > 0 ? tr(`筋${p.idx + 1}が伸びると、いっしょに伸びる`, `it stretches along with M${p.idx + 1}`) : tr(`筋${p.idx + 1}が伸びると、逆に縮む`, `it contracts when M${p.idx + 1} stretches`);
      if (p.idx === 2) return s > 0 ? tr('前に速く進むほど伸びる', 'the faster it moves forward, the more it stretches') : tr('前に速く進むほど縮む', 'the faster it moves forward, the more it contracts');
      return tr(`「${n}」に合わせて伸び縮みする`, `it follows the "${n}"`);
    };
    if (sel.kind === 'muscle') {
      const j = sel.i, v = acts ? acts[L - 1][j] : 0;
      const cells = Array.from({ length: H }, (_, h) => ({ h, w: W(L - 1, j, h) })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).slice(0, 2);
      const lines = [tr(`筋${j + 1}は、おもに ${cells.map(c => this.cellName(c.h)).join('と')} から命令を受けています。`, `Muscle ${j + 1} gets its orders mostly from ${cells.map(c => this.cellName(c.h)).join(' and ')}.`)];
      const why = [];
      for (const c of cells) {
        const ins = Array.from({ length: sizes[0] }, (_, i) => ({ i, w: W(1, c.h, i) })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w));
        const top = ins[0];
        lines.push(tr(`${this.cellName(c.h)} は「${this.inName(top.i)}」によく反応する`, `${this.cellName(c.h)} reacts mostly to "${this.inName(top.i)}"`) + tr(` → ${effect(top.i, Math.sign(top.w * c.w))}。`, ` → ${effect(top.i, Math.sign(top.w * c.w))}.`));
        why.push(top.i);
      }
      lines.push(v < -0.15 ? tr(`いま: 縮んでいる (${v.toFixed(2)})`, `Now: contracting (${v.toFixed(2)})`) : v > 0.15 ? tr(`いま: 伸びている (+${v.toFixed(2)})`, `Now: stretching (+${v.toFixed(2)})`) : tr('いま: ほぼそのままの長さ', 'Now: about its resting length'));
      return { title: tr(`筋${j + 1} を動かしているもの`, `What drives muscle ${j + 1}`), color: mColor(j), lines, why };
    }
    if (sel.kind === 'input') {
      const i = sel.i, p = inputs[i], v = acts ? acts[0][i] : 0;
      const desc = {
        clock: tr(`脳の中の時計。決まった速さでゆれる (この生き物は 1秒に ${rhythmHz(g).toFixed(2)} 回)。歩くリズムのもとになりやすい`, `A clock inside the brain that swings at a set pace (${rhythmHz(g).toFixed(2)} times a second for this one). It often becomes the beat of the walk`),
        touch: tr(`点${p.idx + 1} が地面に触れていると 1。体の上で緑に光る点です`, `1 while P${p.idx + 1} touches the ground — the points that glow green on the body`),
        body: tr('体全体がどれだけ傾いているか、どれだけ速く動いているか', 'How much the whole body leans and how fast it moves'),
        stretch: tr(`筋${p.idx + 1} がいまどれだけ伸びている (+) か縮んでいる (−) か`, `How stretched (+) or contracted (−) muscle ${p.idx + 1} is right now`),
      }[p.group];
      const hs = Array.from({ length: H }, (_, h) => ({ h, w: W(1, h, i) })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).slice(0, 2);
      return { title: tr(`感覚: ${this.inName(i)}`, `Sense: ${this.inName(i)}`), color: this.inColor(i), lines: [desc + tr('。', '.'), tr(`いまの値: ${v.toFixed(2)}`, `Value now: ${v.toFixed(2)}`), tr(`おもに ${hs.map(o => this.cellName(o.h)).join('・')} に伝わる。`, `It feeds mostly into ${hs.map(o => this.cellName(o.h)).join(' and ')}.`)] };
    }
    const k = sel.i, v = acts ? acts[1][k] : 0;
    const ins = Array.from({ length: sizes[0] }, (_, i) => ({ i, w: W(1, k, i) })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).slice(0, 2);
    const outs = Array.from({ length: sizes[L - 1] }, (_, j) => ({ j, w: W(L - 1, j, k) })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).slice(0, 2);
    return { title: tr(`考える細胞 ${k + 1}`, `Thinking cell ${k + 1}`), color: '#c3cff0', lines: [
      tr(`「${ins.map(o => this.inName(o.i)).join('」「')}」をまとめて、${outs.map(o => `筋${o.j + 1}を${o.w > 0 ? '伸ばす' : '縮める'}`).join('・')}命令を出す。`, `It combines "${ins.map(o => this.inName(o.i)).join('" and "')}" and tells ${outs.map(o => `M${o.j + 1} to ${o.w > 0 ? 'stretch' : 'contract'}`).join(', ')}.`),
      tr(`いまの強さ: ${v.toFixed(2)} (バイアス ${g[biasIndex(sizes, 1, k)].toFixed(2)})`, `Activity now: ${v.toFixed(2)} (bias ${g[biasIndex(sizes, 1, k)].toFixed(2)})`)] };
  }
}
