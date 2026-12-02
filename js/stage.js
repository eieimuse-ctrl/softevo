/* =====================================================================
   SoftEvo — stage.js  進化の舞台 (ドット絵)
   ---------------------------------------------------------------------
   ・その世代の48体 (同じ体・脳だけちがう) を、影にして同時に12秒走らせる。いちばんの1体だけ実体
   ・12秒たつと「選ばれる」: 上位 (金) はそのまま残る / 子どもを残した体は白く (多いほど明るく) / 残せなかった体は赤く消える
   ・終わった世代は、最後の姿勢が薄い影になって少し残る (育っていく様子)
   ・生まれるところ: 名前から点 → 骨 → 筋肉の順に体ができる
   ===================================================================== */
import { Creature, FPS, groundY, NODE_R } from './sim.js';
import { Camera, drawWorld, drawCreature, staticBody } from './world.js';
import { fitCanvas, PAL, dotSpace, toDot } from './ui.js';
import { tr, genLabel } from './i18n.js';

const RESIDUE = 5; // 薄く残す世代の数
/** 走り出す前の置き方 (Creature と同じ: 重心の x を 0、いちばん下の点を地面の少し上に) */
export function restPose(bp) {
  let cx = 0, minY = Infinity;
  for (const p of bp.nodes) { cx += p.x; minY = Math.min(minY, p.y); }
  cx /= bp.nodes.length;
  const lift = -minY + NODE_R + 2;
  return { x: Float64Array.from(bp.nodes, p => p.x - cx), y: Float64Array.from(bp.nodes, p => p.y + lift) };
}

/** 影: 1ドットの線と点だけの骨組み (ctx はカメラの変換ずみ) */
function shadow(ctx, sk, x, y, cBone, cMus, cDot) {
  const m = ctx.getTransform(), sc = Math.hypot(m.a, m.b) || 1;
  ctx.lineWidth = 1 / sc;
  if (cMus) {
    ctx.strokeStyle = cMus; ctx.beginPath();
    for (let e = 0; e < sk.ea.length; e++) if (sk.isMuscle[e]) { ctx.moveTo(x[sk.ea[e]], y[sk.ea[e]]); ctx.lineTo(x[sk.eb[e]], y[sk.eb[e]]); }
    ctx.stroke();
  }
  ctx.strokeStyle = cBone; ctx.beginPath();
  for (let e = 0; e < sk.ea.length; e++) if (!sk.isMuscle[e]) { ctx.moveTo(x[sk.ea[e]], y[sk.ea[e]]); ctx.lineTo(x[sk.eb[e]], y[sk.eb[e]]); }
  ctx.stroke();
  if (cDot) {
    dotSpace(ctx); ctx.fillStyle = cDot;
    for (let i = 0; i < x.length; i++) { const [X, Y] = toDot(ctx, x[i], y[i], m); ctx.fillRect(Math.round(X) - 1, Math.round(Y) - 1, 2, 2); }
    ctx.restore();
  }
}
/** 札 (CSS px)。ドット絵の箱 + 文字 */
export function tag(ctx, text, x, y, o = {}) {
  ctx.font = o.font || '12px system-ui';
  const tw = ctx.measureText(text).width, padX = 6, h = o.h || 20, w0 = tw + padX * 2;
  let left = o.align === 'left' ? x : o.align === 'right' ? x - w0 : x - w0 / 2;
  if (o.clampW) left = Math.max(4, Math.min(o.clampW - w0 - 4, left));
  ctx.fillStyle = o.bg || PAL.ink; ctx.fillRect(Math.round(left), Math.round(y), Math.round(w0), h);
  if (o.border) { ctx.fillStyle = o.border; ctx.fillRect(Math.round(left), Math.round(y + h - 2), Math.round(w0), 2); }
  ctx.fillStyle = o.color || PAL.white; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(text, left + padX, y + h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
}

export class Stage {
  /** hooks: { onRunEnd(gen), onDone(gen) } */
  constructor(canvas, hooks = {}) {
    this.cv = canvas; this.h = hooks;
    this.cam = new Camera(); this.camReady = false;
    this.cur = null; this.residue = []; this.speed = 2; this.banner = null; this.bornT = null; this.idle = null;
  }
  /** o.design: 自分で設計した体 (生まれるところの文が変わる) */
  setCreature(bp, layout, env, flagCm, name, o = {}) {
    this.bp = bp; this.layout = layout; this.env = env; this.flagCm = flagCm; this.name = name; this.design = !!o.design;
    this.sk = staticBody(bp);
    const c = restPose(bp);
    let lo = Infinity, hi = -Infinity, bot = Infinity, top = -Infinity;
    for (let i = 0; i < c.x.length; i++) { lo = Math.min(lo, c.x[i]); hi = Math.max(hi, c.x[i]); bot = Math.min(bot, c.y[i]); top = Math.max(top, c.y[i]); }
    this.startX = hi; this.bodyW = Math.max(30, hi - lo); this.bodyH = Math.max(30, top - bot);
    this.cur = null; this.residue = []; this.camReady = false; this.banner = null; this.idle = null;
  }
  get gen() { return this.cur ? this.cur.s.gen : -1; }
  get phase() { return this.cur ? this.cur.phase : 'idle'; }
  get busy() { return !!this.cur && this.cur.phase !== 'done'; }
  /** s: その世代のまとめ (pop = 全員。速い順)。s2: 次の世代 (だれが子どもを残したか) */
  play(s, s2 = null) {
    const bodies = s.pop.map((p, rank) => ({ p, rank, kept: p.born < s.gen, c: new Creature(this.bp, this.layout, p.g, this.env) }));
    this.cur = { s, bodies, t: 0, phase: 'run', selT: 0, kids: null, steps: Math.round(this.env.evalSeconds * FPS) };
    this.idle = null; this.banner = null;
    if (s2) this.setNext(s2);
  }
  setNext(s2) {
    const C = this.cur;
    if (!C || !s2 || !s2.pop || s2.gen !== C.s.gen + 1) return;
    const kids = new Map();
    for (const p of s2.pop) {
      if (p.born !== s2.gen) continue; // そのまま残った個体は子どもではない
      if (p.pid != null) kids.set(p.pid, (kids.get(p.pid) || 0) + 1);
      if (p.pid2 != null) kids.set(p.pid2, (kids.get(p.pid2) || 0) + 0.5);
    }
    C.kids = kids;
  }
  /** 止まっているとき: いちばんの体をくり返し走らせる */
  showIdle(g, label) {
    this.cur = null;
    this.idle = g ? { g, label, c: new Creature(this.bp, this.layout, g, this.env), t: 0 } : null;
  }
  selectSeconds() { return this.cur && this.cur.s.gen < 3 ? 2.6 : 1.5; }
  champDist() {
    const C = this.cur; if (!C) return 0;
    const c = C.bodies[0].c; let m = -Infinity;
    for (let i = 0; i < c.n; i++) m = Math.max(m, c.x[i]);
    return m - this.startX;
  }
  update(dt) {
    dt = Math.min(dt, 0.1);
    if (this.bornT != null) return;
    const I = this.idle;
    if (I) {
      let n = Math.min(120, Math.round(dt * FPS));
      while (n-- > 0) { I.c.step(); I.t++; if (I.t >= this.env.evalSeconds * FPS || I.c.broken) { I.c = new Creature(this.bp, this.layout, I.g, this.env); I.t = 0; } }
      return;
    }
    const C = this.cur;
    if (!C) return;
    if (C.phase === 'run') {
      let n = Math.min(240, Math.round(dt * FPS * this.speed));
      while (n-- > 0 && C.t < C.steps) { for (const b of C.bodies) if (!b.c.broken) b.c.step(); C.t++; }
      if (C.t >= C.steps) { C.phase = 'select'; C.selT = 0; this.h.onRunEnd && this.h.onRunEnd(C.s.gen); }
    } else if (C.phase === 'select') {
      C.selT += dt;
      if (C.selT >= this.selectSeconds()) {
        C.phase = 'done';
        this.residue.push({ gen: C.s.gen, poses: C.bodies.map(b => [Float32Array.from(b.c.x), Float32Array.from(b.c.y)]) });
        if (this.residue.length > RESIDUE) this.residue.shift();
        this.h.onDone && this.h.onDone(C.s.gen);
      }
    }
  }
  /** 画角: スタートから先頭 (と残像) までを1画面に */
  aim(w, h, dt) {
    // 先頭 (いちばん前の影) と、上位半分の影が入るように。それより広がったら先頭を追う (体が小さくなりすぎないように)
    let lo = this.startX - this.bodyW - 20, hi = this.startX + 40;
    const scan = (x, both) => { for (let i = 0; i < x.length; i++) { if (x[i] > hi) hi = x[i]; if (both && x[i] < lo) lo = x[i]; } };
    if (this.cur) this.cur.bodies.forEach((b, k) => scan(b.c.x, k < 24));
    if (this.idle) scan(this.idle.c.x, true);
    hi += 30; lo -= 10;
    const zMax = Math.min((h * 0.42) / this.bodyH, w / (this.bodyW * 2.6), 3.2), zMin = zMax * 0.42;
    const z = Math.max(zMin, Math.min(zMax, (w * 0.94) / (hi - lo)));
    let x = (lo + hi) / 2;
    if ((hi - lo) * z > w) x = hi - (w * 0.47) / z;
    const cam = this.cam;
    if (!this.camReady || dt == null) { cam.zoom = z; cam.x = x; this.camReady = true; }
    else { const k = Math.min(1, dt * 2.5); cam.zoom += (z - cam.zoom) * k; cam.x += (x - cam.x) * k; }
    cam.y = groundY(this.env.terrain, cam.x) + (h * 0.3) / cam.zoom;
  }
  render(dt) {
    if (!this.bp) return;
    const { ctx, w, h } = fitCanvas(this.cv, { px: 2 });
    if (this.bornT != null) return this.renderBorn(ctx, w, h);
    this.aim(w, h, dt);
    const cam = this.cam, C = this.cur;
    drawWorld(ctx, cam, w, h, this.env.terrain, { startX: this.startX, record: this.flagCm ? { x: this.startX + this.flagCm, label: `${this.flagCm / 100} m` } : null });
    ctx.save(); cam.apply(ctx, w, h);
    // 終わった世代の影 (古いほど暗い)
    const G = C ? C.s.gen : 0;
    this.residue.forEach(r => {
      const age = Math.max(1, G - r.gen + (C && C.phase === 'done' ? 1 : 0));
      const col = age <= 1 ? PAL.n4 : PAL.n3;
      for (const [x, y] of r.poses) shadow(ctx, this.sk, x, y, col, null, null);
    });
    let label = null, kidsTop = null;
    if (this.idle) {
      drawCreature(ctx, this.idle.c, { tint: 45 });
    } else if (C) {
      const sel = C.phase !== 'run', el = C.s.elites || 3, T = sel ? Math.min(1, C.selT / (this.selectSeconds() * 0.45)) : 0;
      for (let i = C.bodies.length - 1; i >= 1; i--) {
        const b = C.bodies[i], x = b.c.x, y = b.c.y;
        if (!sel) {
          if (b.kept) shadow(ctx, this.sk, x, y, PAL.g1, PAL.g0, PAL.g2);
          else shadow(ctx, this.sk, x, y, PAL.n5, PAL.n4, PAL.n6);
          continue;
        }
        if (b.rank < el) { shadow(ctx, this.sk, x, y, PAL.g2, PAL.g1, PAL.g3); continue; }
        const k = C.kids ? C.kids.get(b.p.id) || 0 : (b.rank < 24 ? 1 : 0);
        if (!k) { if (T < 0.85) shadow(ctx, this.sk, x, y, T < 0.4 ? PAL.r2 : PAL.r1, PAL.r0, T < 0.4 ? PAL.r2 : null); continue; }
        if (k >= 3) shadow(ctx, this.sk, x, y, PAL.white, PAL.n6, PAL.white);
        else if (k >= 1.5) shadow(ctx, this.sk, x, y, PAL.n7, PAL.n5, PAL.n7);
        else shadow(ctx, this.sk, x, y, PAL.n6, PAL.n4, PAL.n6);
      }
      drawCreature(ctx, C.bodies[0].c, { tint: 45 });
      if (sel) label = tr(`いちばん ${(this.champDist() / 100).toFixed(2)} m`, `Best ${(this.champDist() / 100).toFixed(2)} m`);
      if (sel && C.kids && T > 0.6) {
        let tk = 0, top = null;
        for (const b of C.bodies) { const k = C.kids.get(b.p.id) || 0; if (k > tk) { tk = k; top = b; } }
        if (top && tk >= 2) kidsTop = { b: top, n: Math.round(tk) };
      }
    }
    ctx.restore();
    // 札
    const topOf = c => { let t = -Infinity, sx = 0; for (let i = 0; i < c.n; i++) { t = Math.max(t, c.y[i]); sx += c.x[i]; } return { x: cam.sx(sx / c.n, w), y: cam.sy(t, h) }; };
    if (C) {
      const ch = topOf(C.bodies[0].c);
      if (label) tag(ctx, label, ch.x, ch.y - 36, { clampW: w, color: PAL.g2 });
      if (kidsTop) {
        // チャンピオンの札と重ならないように: 近いときはその札のすぐ上に
        const p = kidsTop.b === C.bodies[0] ? ch : topOf(kidsTop.b.c), near = kidsTop.b === C.bodies[0] || Math.abs(p.x - ch.x) < 130;
        tag(ctx, tr(`子ども ×${kidsTop.n}`, `${kidsTop.n} children`), near ? ch.x : p.x, near ? Math.min(ch.y, p.y) - 36 - 26 : p.y - 34, { clampW: w, color: PAL.white });
      }
      tag(ctx, tr(`${genLabel(C.s.gen)} · ${C.bodies.length}体`, `Gen ${C.s.gen} · ${C.bodies.length} tries`), 8, 8, { align: 'left', color: PAL.g2 });
      if (C.phase === 'run') {
        const left = Math.max(0, (C.steps - C.t) / FPS);
        tag(ctx, tr(`⏱ 残り ${left.toFixed(1)} 秒`, `⏱ ${left.toFixed(1)} s left`), w - 8, 8, { align: 'right', color: left <= 3 ? PAL.r2 : PAL.white });
      } else tag(ctx, tr('選ばれる！', 'Selection!'), w - 8, 8, { align: 'right', color: PAL.g2 });
    } else if (this.idle && this.idle.label) tag(ctx, this.idle.label, 8, 8, { align: 'left', color: PAL.g2 });
    if (this.banner) tag(ctx, this.banner, w / 2, h * 0.36, { clampW: w, color: PAL.g2, h: 26, font: '13px system-ui' });
  }
  /** 生まれるところ (t: 0→1): 点 → 骨 → 筋肉 */
  renderBorn(ctx, w, h) {
    const t = Math.min(1, this.bornT);
    this.aim(w, h, null);
    const cam = this.cam;
    drawWorld(ctx, cam, w, h, this.env.terrain, { startX: this.startX, record: this.flagCm ? { x: this.startX + this.flagCm, label: `${this.flagCm / 100} m` } : null });
    const sk = this.sk, n = sk.n;
    const bones = [], mus = [];
    for (let e = 0; e < sk.ea.length; e++) (sk.isMuscle[e] ? mus : bones).push(e);
    const nodesT = Math.min(1, t / 0.35), bonesT = Math.max(0, Math.min(1, (t - 0.35) / 0.3)), musT = Math.max(0, Math.min(1, (t - 0.65) / 0.3));
    const showE = [...bones.slice(0, Math.round(bonesT * bones.length)), ...mus.slice(0, Math.round(musT * mus.length))];
    const nN = Math.max(1, Math.round(nodesT * n));
    const part = { ...sk, n: nN, ea: Int32Array.from(showE.map(e => sk.ea[e])), eb: Int32Array.from(showE.map(e => sk.eb[e])), isMuscle: Uint8Array.from(showE.map(e => sk.isMuscle[e])), muscleEdge: [], contact: new Uint8Array(n) };
    showE.forEach((e, k) => { if (sk.isMuscle[e]) part.muscleEdge.push(k); });
    part.out = new Float64Array(part.muscleEdge.length);
    // Creature と同じ置き方 (いちばん下が地面)
    const c0 = restPose(this.bp);
    part.x = c0.x; part.y = c0.y; part.rx = c0.x; part.ry = c0.y;
    ctx.save(); cam.apply(ctx, w, h);
    drawCreature(ctx, part, { eyes: t >= 0.95, tint: 45 });
    ctx.restore();
    tag(ctx, this.design ? tr(`設計図「${this.name}」の体ができていく`, `Building your design "${this.name}"`) : tr(`名前「${this.name}」から体ができていく`, `A body grows from the name "${this.name}"`), w / 2, 10, { clampW: w, color: PAL.g2, h: 24 });
    const parts = [tr(`点 ${nN}`, `${nN} points`)];
    if (bonesT > 0) parts.push(tr(`骨 ${Math.round(bonesT * bones.length)}`, `${Math.round(bonesT * bones.length)} bones`));
    if (musT > 0) parts.push(tr(`筋肉 ${Math.round(musT * mus.length)}`, `${Math.round(musT * mus.length)} muscles`));
    tag(ctx, parts.join(' · '), w / 2, 40, { clampW: w });
  }
}
