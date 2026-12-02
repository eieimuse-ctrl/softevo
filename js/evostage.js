/* =====================================================================
   SoftEvo — evostage.js
   ② 進化の舞台: 1世代の全員 (48体) を「影」にして、同じスタートから同時に走らせる
   ---------------------------------------------------------------------
   ・その世代でいちばん遠くまで行く個体 (チャンピオン) だけ実体で描く。ほかは細い骨組みの影
   ・前の世代から残った個体 (エリート) は金色の影
   ・走り終えると「選ばれる」: 上位はそのまま次の世代へ (金)、子どもを残せた個体ほど明るく、
     残せなかった個体は赤く消える。終わった世代は、その場に薄い残像として残る (古いほど薄い)
   ・背景 (空と地面) はドット絵の世界。生き物と影はなめらかな線
   ===================================================================== */
import { Creature, FPS, groundY, NODE_R } from './sim.js';
import { Camera, drawWorld } from './world.js';
import { fitCanvas } from './ui.js';
import { hiCanvas, drawBody, drawShadows, tag, rgba, mColor } from './smooth.js';
import { tr, genLabel } from './i18n.js';

const RESIDUE_GENS = 6;
const fmtM = cm => `${(cm / 100).toFixed(2)} m`;

export class EvoStage {
  /** hooks: { onRunEnd(gen), onSelectEnd(gen) } */
  constructor(bg, fg, hooks = {}) {
    this.bg = bg; this.fg = fg; this.hooks = hooks;
    this.cam = new Camera(); this.camReady = false;
    this.run = null; this.cur = null; this.residue = []; this.next = null;
    this.speed = 3;
    this.banner = null; // 舞台のまん中の札 (「次の世代を計算中…」など)
    this.idle = null;   // 止まっているとき: いちばんの1体だけを走らせて見せる
  }
  /** 止まっているときの見せ方: いちばんの脳の1体 (くり返し) */
  showIdle(best) {
    this.idle = best ? { best, c: new Creature(this.run.bp, this.run.layout, best.g, this.run.env), acc: 0 } : null;
  }
  setRun({ bp, layout, env }) {
    this.run = { bp, layout, env };
    this.cur = null; this.residue = []; this.next = null; this.camReady = false;
    const c = new Creature(bp, layout, new Float32Array(1), env);
    let n0 = -Infinity, minX = Infinity, maxY = -Infinity;
    for (let i = 0; i < c.n; i++) { n0 = Math.max(n0, c.x[i]); minX = Math.min(minX, c.x[i]); maxY = Math.max(maxY, c.y[i]); }
    this.startX = n0; this.bodyW = Math.max(40, n0 - minX); this.bodyH = Math.max(30, maxY);
  }
  get phase() { return this.cur ? this.cur.phase : 'idle'; }
  get gen() { return this.cur ? this.cur.s.gen : null; }

  /** 1世代を走らせる (s.pop: 成績順の全員) */
  play(s) {
    const { bp, layout } = this.run, env = s.env || this.run.env;
    const bodies = s.pop.map((p, rank) => ({ p, rank, c: new Creature(bp, layout, p.g, env), kept: p.born < s.gen }));
    this.cur = { s, env, bodies, t: 0, acc: 0, steps: Math.round(env.evalSeconds * FPS), phase: 'run', selT: 0, kids: null };
    this.next = null;
    this.camReady = this.camReady && this.residue.length > 0;
  }
  /** 次の世代のまとめ (だれが子どもを残したか) */
  setNext(s2) {
    this.next = s2;
    if (!this.cur || !s2 || !s2.pop) return;
    const kids = new Map();
    for (const q of s2.pop) {
      if (q.born < s2.gen) continue; // 残った個体は子どもではない
      if (q.pid != null) kids.set(q.pid, (kids.get(q.pid) || 0) + 1);
      if (q.pid2 != null) kids.set(q.pid2, (kids.get(q.pid2) || 0) + 0.5);
    }
    this.cur.kids = kids;
  }
  /** いちばん前の鼻先 (cm, スタートから) */
  leadDist() {
    if (!this.cur) return 0;
    let m = -Infinity;
    for (const b of this.cur.bodies) for (let i = 0; i < b.c.n; i++) m = Math.max(m, b.c.x[i]);
    return m - this.startX;
  }
  champDist() {
    if (!this.cur) return 0;
    const c = this.cur.bodies[0].c; let m = -Infinity;
    for (let i = 0; i < c.n; i++) m = Math.max(m, c.x[i]);
    return m - this.startX;
  }
  timeLeft() { const C = this.cur; return C ? Math.max(0, (C.steps - C.t) / FPS) : 0; }

  update(dt) {
    const C = this.cur;
    if (!C && this.idle) {
      const I = this.idle;
      I.acc += dt * FPS; let n = Math.min(Math.floor(I.acc), 30); I.acc -= Math.floor(I.acc);
      while (n-- > 0) { I.c.step(); if (I.c.t >= this.run.env.evalSeconds * FPS || I.c.broken) { I.c = new Creature(this.run.bp, this.run.layout, I.best.g, this.run.env); break; } }
      return;
    }
    if (!C) return;
    if (C.phase === 'run') {
      C.acc += dt * FPS * this.speed;
      let n = Math.min(Math.floor(C.acc), 240); // 1コマで進める歩数の上限 (遅い端末で固まらないように)
      C.acc -= Math.floor(C.acc);
      while (n-- > 0 && C.t < C.steps) {
        for (const b of C.bodies) if (!b.c.broken) b.c.step();
        C.t++;
      }
      if (C.t >= C.steps) { C.phase = 'select'; C.selT = 0; this.hooks.onRunEnd && this.hooks.onRunEnd(C.s.gen); }
    } else if (C.phase === 'select') {
      C.selT += dt;
      if (C.selT >= this.selectSeconds()) {
        C.phase = 'done';
        this.residue.push({ gen: C.s.gen, bodies: C.bodies.map(b => ({ x: Float64Array.from(b.c.x), y: Float64Array.from(b.c.y), ea: b.c.ea, eb: b.c.eb, n: b.c.n })) });
        if (this.residue.length > RESIDUE_GENS) this.residue.shift();
        this.hooks.onSelectEnd && this.hooks.onSelectEnd(C.s.gen);
      }
    }
  }
  /** 選ばれる場面の長さ (最初の数世代はゆっくり、速くするほど短く) */
  selectSeconds() {
    const g = this.cur ? this.cur.s.gen : 0;
    return (g < 3 ? 2.6 : 1.3) / Math.max(1, this.speed / 3);
  }

  /** ① 生まれる: 名前から体ができていく (点 → 骨 → 筋肉) */
  renderBorn(t, run) {
    if (!this.run) return;
    const B = fitCanvas(this.bg, { px: 2 }), { w, h } = B;
    if (!this.bornC) this.bornC = new Creature(this.run.bp, this.run.layout, new Float32Array(4096), this.run.env);
    const c = this.bornC;
    this.cur = null; this.idle = null;
    this.aim(w, h, null);
    drawWorld(B.ctx, this.cam, w, h, this.run.env.terrain, { startX: this.startX });
    const F = hiCanvas(this.fg), ctx = F.ctx, cam = this.cam, Z = cam.zoom;
    const X = i => cam.sx(c.x[i], w), Y = i => cam.sy(c.y[i], h);
    const nodesT = Math.min(1, t / 0.35), bonesT = Math.max(0, Math.min(1, (t - 0.35) / 0.3)), musT = Math.max(0, Math.min(1, (t - 0.65) / 0.3));
    ctx.lineCap = 'round';
    // 筋肉 (色つき)、骨 (白)、点
    let mj = 0;
    const bones = [], mus = [];
    for (let e = 0; e < c.ea.length; e++) (c.isMuscle[e] ? mus : bones).push(e);
    mus.forEach((e, k) => {
      const f = Math.max(0, Math.min(1, musT * mus.length - k));
      if (f <= 0) return;
      const j = c.muscleEdge.indexOf(e), x0 = X(c.ea[e]), y0 = Y(c.ea[e]), x1 = X(c.eb[e]), y1 = Y(c.eb[e]);
      ctx.strokeStyle = rgba(mColor(j), 0.9); ctx.lineWidth = Math.max(2, 3.2 * Z);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f); ctx.stroke();
      mj++;
    });
    bones.forEach((e, k) => {
      const f = Math.max(0, Math.min(1, bonesT * bones.length - k));
      if (f <= 0) return;
      const x0 = X(c.ea[e]), y0 = Y(c.ea[e]), x1 = X(c.eb[e]), y1 = Y(c.eb[e]);
      ctx.strokeStyle = '#dfe6ff'; ctx.lineWidth = Math.max(2, 3 * Z);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f); ctx.stroke();
    });
    for (let i = 0; i < c.n; i++) {
      const f = Math.max(0, Math.min(1, nodesT * c.n - i));
      if (f <= 0) continue;
      const R = Math.max(3, NODE_R * Z) * (0.4 + 0.6 * f);
      ctx.fillStyle = '#131a3a'; ctx.strokeStyle = '#c3cff0'; ctx.lineWidth = Math.max(1.5, R * 0.32);
      ctx.beginPath(); ctx.arc(X(i), Y(i), R, 0, 7); ctx.fill(); ctx.stroke();
    }
    const nb = bones.length, nm = mus.length;
    const parts = [tr(`点 ${Math.round(nodesT * c.n)}`, `${Math.round(nodesT * c.n)} points`)];
    if (bonesT > 0) parts.push(tr(`骨 ${Math.round(bonesT * nb)}`, `${Math.round(bonesT * nb)} bones`));
    if (musT > 0) parts.push(tr(`筋肉 ${Math.round(musT * nm)}`, `${Math.round(musT * nm)} muscles`));
    tag(ctx, tr(`名前「${run.name}」から体ができていく`, `A body grows from the name "${run.name}"`), w / 2, 10, { clampW: w, color: '#ffd166', h: 26, font: '600 13px system-ui, sans-serif' });
    tag(ctx, parts.join(' · '), w / 2, 42, { clampW: w });
    if (t >= 1) tag(ctx, tr('脳はまだでたらめ。これから進化で歩き方を覚える', 'The brain is still random. Evolution will teach it to walk'), w / 2, h - 34, { clampW: w, color: '#c3cff0' });
  }

  // ─── 画角: スタートから先頭 (と残像) までを1画面に ───
  aim(w, h, dt) {
    const C = this.cur;
    let lo = this.startX - this.bodyW - 20, hi = this.startX + 50;
    const scan = arr => { for (const b of arr) for (let i = 0; i < b.n; i++) { if (b.x[i] > hi) hi = b.x[i]; if (b.x[i] < lo) lo = b.x[i]; } };
    if (C) scan(C.bodies.map(b => b.c));
    else if (this.idle) scan([this.idle.c]);
    for (const r of this.residue) scan(r.bodies);
    hi += 30; lo -= 10;
    const zMax = Math.min((h * 0.5) / this.bodyH, w / (this.bodyW * 2.8), 3.6), zMin = w / 3200;
    let z = Math.max(zMin, Math.min(zMax, (w * 0.94) / (hi - lo)));
    let x = (lo + hi) / 2;
    if ((hi - lo) * z > w) x = hi - (w * 0.47) / z; // 入りきらないときは先頭を追う
    const cam = this.cam;
    if (!this.camReady || dt == null) { cam.zoom = z; cam.x = x; this.camReady = true; }
    else { const k = Math.min(1, dt * 2.2); cam.zoom += (z - cam.zoom) * k; cam.x += (x - cam.x) * k; }
    const env = C ? C.env : this.run.env;
    cam.y = groundY(env.terrain, cam.x) + (h * 0.3) / cam.zoom; // 地面は下から 2 割のところ (空は控えめに)
  }

  render(dt) {
    if (!this.run) return;
    // 背景 (ドット絵の世界)
    const B = fitCanvas(this.bg, { px: 2 });
    const { w, h } = B;
    this.aim(w, h, dt);
    const C = this.cur, env = C ? C.env : this.run.env;
    drawWorld(B.ctx, this.cam, w, h, env.terrain, { startX: this.startX });
    // 生き物 (なめらか)
    const F = hiCanvas(this.fg), ctx = F.ctx, cam = this.cam;
    // 残像の山 (終わった世代。古いほど薄い)
    const G = C ? C.s.gen : 0;
    this.residue.forEach(r => {
      const age = Math.max(1, G - r.gen + (C && C.phase === 'done' ? 1 : 0));
      drawShadows(ctx, r.bodies, cam, w, h, { color: '#8197cf', alpha: Math.max(0.035, 0.16 - age * 0.022), width: 1 });
    });
    if (!C) {
      if (this.idle) {
        const c = this.idle.c, b = this.idle.best;
        drawBody(ctx, c, cam, w, h, { tint: '#ffd166', label: tr(`いちばん (${genLabel(b.gen)}の脳)`, `Best (brain from gen ${b.gen})`), labelColor: '#ffd166' });
      }
      if (this.banner) tag(ctx, this.banner, w / 2, h * 0.42, { clampW: w, color: '#ffd166', h: 26, font: '600 13px system-ui, sans-serif' });
      return;
    }
    const sel = C.phase !== 'run', kids = C.kids, elites = C.s.elites || 3;
    const T = sel ? Math.min(1, C.selT / (this.selectSeconds() * 0.45)) : 0; // 選ばれる場面の進み (0→1)
    if (!sel) {
      // 走っている: 新しい子どもは青白い影、前の世代から残った個体は金色の影
      const kids0 = [], kept = [];
      for (const b of C.bodies) { if (b.rank === 0) continue; (b.kept ? kept : kids0).push(b.c); }
      drawShadows(ctx, kids0, cam, w, h, { color: '#c3cff0', alpha: 0.42, width: 1.2 });
      drawShadows(ctx, kept, cam, w, h, { color: '#ffd166', alpha: 0.7, width: 1.6 });
    } else {
      // 選ばれる: 上位は金、子どもを残したほど明るく、残せなかった個体は赤く消えていく
      const gold = [], dead = [], byA = new Map();
      for (const b of C.bodies) {
        if (b.rank === 0) continue;
        if (b.rank < elites) { gold.push(b.c); continue; }
        const k = kids ? kids.get(b.p.id) || 0 : (b.rank < 24 ? 1 : 0);
        if (!k) { dead.push(b.c); continue; }
        const a = Math.min(0.95, 0.35 + k * 0.14), key = a.toFixed(2);
        if (!byA.has(key)) byA.set(key, []);
        byA.get(key).push(b.c);
      }
      drawShadows(ctx, dead, cam, w, h, { color: '#ff5268', alpha: 0.42 * (1 - T) + 0.04, width: 1.1 });
      for (const [a, list] of byA) drawShadows(ctx, list, cam, w, h, { color: '#f5f7ff', alpha: 0.42 + (Number(a) - 0.42) * T, width: 1.2 + T * 0.6 });
      drawShadows(ctx, gold, cam, w, h, { color: '#ffd166', alpha: 0.95, width: 2.2 });
    }
    // チャンピオン (その世代でいちばん遠くまで行く個体) は実体
    const ch = C.bodies[0];
    // いちばん子どもを残した親に「子ども ×N」 (チャンピオンなら札をひとつにまとめる)
    let top = null, tk = 0;
    if (sel && kids && T > 0.6) for (const b of C.bodies) { const k = kids.get(b.p.id) || 0; if (k > tk) { tk = k; top = b; } }
    if (tk < 2) top = null;
    const kidsText = top ? tr(`子ども ×${Math.round(tk)}`, `${Math.round(tk)} children`) : '';
    let label = sel ? tr(`いちばん ${fmtM(this.champDist())}`, `Best ${fmtM(this.champDist())}`) : null;
    if (top === ch) label += ' · ' + kidsText;
    drawBody(ctx, ch.c, cam, w, h, { label, labelColor: '#ffd166', tint: '#ffd166' });
    if (top && top !== ch) {
      const c = top.c, d = ch.c; let my = -Infinity, sx = 0, dx = 0;
      for (let i = 0; i < c.n; i++) { my = Math.max(my, c.y[i]); sx += c.x[i]; }
      for (let i = 0; i < d.n; i++) dx += d.x[i];
      const px = cam.sx(sx / c.n, w), near = Math.abs(px - cam.sx(dx / d.n, w)) < 110;
      tag(ctx, kidsText, px, cam.sy(my, h) - (near ? 62 : 34), { color: '#f5f7ff', clampW: w, h: 20, font: '600 11px system-ui, sans-serif' });
    }
    // 上に出す札
    tag(ctx, tr(`${genLabel(G)} · ${C.bodies.length}体`, `Gen ${G} · ${C.bodies.length} tries`), 8, 8, { align: 'left', color: '#ffd166' });
    if (this.banner && C.phase === 'done') tag(ctx, this.banner, w / 2, h * 0.42, { clampW: w, color: '#ffd166', h: 26, font: '600 13px system-ui, sans-serif' });
    const left = this.timeLeft();
    if (!sel) tag(ctx, `⏱ ${tr(`残り ${left.toFixed(1)} 秒`, `${left.toFixed(1)} s left`)}`, w / 2, 8, { color: left <= 3 ? '#ff5268' : '#f5f7ff', clampW: w });
    else tag(ctx, tr('⏱ 12秒たった — 選ばれる', "⏱ Time's up — selection"), w / 2, 8, { color: '#ffd166', clampW: w });
  }
}
