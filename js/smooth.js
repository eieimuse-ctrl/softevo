/* =====================================================================
   SoftEvo — smooth.js
   なめらかな描画 (生き物・影・脳)。背景と画面の雰囲気はドット絵のまま、
   動きと仕組みが見てわかることを優先して、生き物と脳は高解像度のベクターで描く
   ---------------------------------------------------------------------
   ・筋肉 j の色は、体の上でも脳の出口でも同じ (MUSCLE_COLORS)
   ・筋肉は縮むと太く明るく、伸びると細く淡く (脳の出口の値 −1..+1 に合わせて)
   ・地面に触れている点は緑 (脳の「接地」の感覚が 1 になっている)
   ===================================================================== */
import { NODE_R } from './sim.js';
import { PAL } from './ui.js';

/** 筋肉の色 (明・暗)。ui.js の muscleColor と同じ並び */
export const MUSCLE_COLORS = [
  ['#ff62d0', '#a8287e'], ['#b8f25c', '#5f9a1c'], ['#46bfff', '#1c64b4'], ['#ff9e3d', '#a8501a'],
  ['#43e0a8', '#20a07c'], ['#b88cff', '#6a3fc0'], ['#ffd166', '#b07d10'], ['#ff5268', '#b0213e'],
];
export const mColor = (j, dark = false) => MUSCLE_COLORS[j % MUSCLE_COLORS.length][dark ? 1 : 0];

/** 高解像度のキャンバス (CSS px の座標で描ける ctx を返す) */
export function hiCanvas(canvas) {
  const r = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  canvas.style.imageRendering = 'auto';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  return { ctx, w, h, dpr };
}

const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};
export { rgba };

function headOf(c) {
  if (c._sHead != null) return c._sHead;
  const ry = c.ry || c.y, rx = c.rx || c.x;
  let h = 0;
  for (let i = 1; i < c.n; i++) if (ry[i] > ry[h] + 0.5 || (Math.abs(ry[i] - ry[h]) <= 0.5 && rx[i] > rx[h])) h = i;
  return (c._sHead = h);
}
function muscleIndex(c) {
  if (c._sMOf) return c._sMOf;
  const m = new Int32Array(c.ea.length).fill(-1);
  c.muscleEdge.forEach((e, j) => { m[e] = j; });
  return (c._sMOf = m);
}

/**
 * 生き物を描く。cam: world.js の Camera、w/h: CSS px
 * o: { sel: 筋肉の番号 (光らせる), glowNodes: Set, alpha, tint: 体の輪の色, scale: 太さの倍率, label, rest: 止まった体 (設計画面: 筋肉をはっきり) }
 */
export function drawBody(ctx, c, cam, w, h, o = {}) {
  const Z = cam.zoom, X = i => cam.sx(c.x[i], w), Y = i => cam.sy(c.y[i], h);
  const k = o.scale || 1, px = v => Math.max(v * Z, 0) * k;
  const mOf = muscleIndex(c), out = c.out;
  ctx.save();
  if (o.alpha != null) ctx.globalAlpha = o.alpha;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // 筋肉: 縮む (−) ほど太く明るく、伸びる (+) ほど細く淡く
  for (let e = 0; e < c.ea.length; e++) {
    if (!c.isMuscle[e]) continue;
    const j = mOf[e], a = o.rest ? -0.22 : out ? out[j] : 0, con = Math.max(0, -a), ext = Math.max(0, a);
    const x0 = X(c.ea[e]), y0 = Y(c.ea[e]), x1 = X(c.eb[e]), y1 = Y(c.eb[e]);
    const lw = Math.max(2, px(3.2 + 5.5 * con - 1.6 * ext));
    if (o.sel === j || (o.glowEdges && o.glowEdges.has(e))) {
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = lw + Math.max(4, px(3));
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    const col = mColor(j), dim = o.sel != null && o.sel !== j;
    ctx.strokeStyle = rgba(col, dim ? 0.22 : o.rest ? 0.92 : 0.45 + 0.55 * con);
    ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    // 縮んでいる筋肉には、まん中に「ぎゅっ」の印 (内向きの小さな矢じり)
    if (con > 0.35 && !dim && Z > 0.6) {
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, L = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / L, uy = (y1 - y0) / L, s = Math.min(L * 0.18, 4 + 4 * Z);
      ctx.strokeStyle = rgba('#ffffff', 0.75 * con); ctx.lineWidth = Math.max(1.2, px(0.9));
      for (const d of [-1, 1]) {
        const tx = mx + ux * d * s * 1.6, ty = my + uy * d * s * 1.6;
        ctx.beginPath(); ctx.moveTo(tx - uy * s * 0.6 + ux * d * s * 0.6, ty + ux * s * 0.6 + uy * d * s * 0.6); ctx.lineTo(tx, ty); ctx.lineTo(tx + uy * s * 0.6 + ux * d * s * 0.6, ty - ux * s * 0.6 + uy * d * s * 0.6); ctx.stroke();
      }
    }
  }
  // 骨: 白っぽい棒 (外側に暗いふち)
  const bw = Math.max(2, px(3));
  ctx.strokeStyle = 'rgba(5,6,14,0.85)'; ctx.lineWidth = bw + 2;
  ctx.beginPath();
  for (let e = 0; e < c.ea.length; e++) if (!c.isMuscle[e]) { ctx.moveTo(X(c.ea[e]), Y(c.ea[e])); ctx.lineTo(X(c.eb[e]), Y(c.eb[e])); }
  ctx.stroke();
  ctx.strokeStyle = o.sel != null ? 'rgba(195,207,240,0.55)' : '#dfe6ff'; ctx.lineWidth = bw;
  ctx.stroke();
  if (o.glowEdges && o.glowEdges.size) {
    ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = bw + 3;
    ctx.beginPath();
    for (let e = 0; e < c.ea.length; e++) if (!c.isMuscle[e] && o.glowEdges.has(e)) { ctx.moveTo(X(c.ea[e]), Y(c.ea[e])); ctx.lineTo(X(c.eb[e]), Y(c.eb[e])); }
    ctx.stroke();
  }
  // 点: 地面に触れていると緑 (足裏の感覚)
  const R = Math.max(3, px(NODE_R));
  for (let i = 0; i < c.n; i++) {
    const x = X(i), y = Y(i), touch = c.contact && c.contact[i];
    if (o.glowNodes && o.glowNodes.has(i)) { ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.beginPath(); ctx.arc(x, y, R + 4, 0, 7); ctx.fill(); }
    ctx.fillStyle = touch ? '#43e0a8' : '#131a3a';
    ctx.strokeStyle = touch ? '#b0f7d6' : (o.tint || '#c3cff0');
    ctx.lineWidth = Math.max(1.5, R * 0.32);
    ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.fill(); ctx.stroke();
  }
  // 目: 進む向きを見る
  if (o.eyes !== false) {
    const hd = headOf(c), hx = X(hd), hy = Y(hd), sp = Math.hypot(c.vx || 0, c.vy || 0);
    const lx = sp > 0.05 ? c.vx / sp : 1, ly = sp > 0.05 ? -c.vy / sp : 0;
    const E = Math.max(2.2, R * 0.55), off = R * 0.55;
    for (const s of [-1, 1]) {
      const ex = hx + s * off, ey = hy - R * 0.35;
      ctx.fillStyle = '#f5f7ff'; ctx.beginPath(); ctx.arc(ex, ey, E, 0, 7); ctx.fill();
      ctx.fillStyle = '#05060e'; ctx.beginPath(); ctx.arc(ex + lx * E * 0.45, ey + ly * E * 0.45, E * 0.5, 0, 7); ctx.fill();
    }
  }
  if (o.label) {
    let top = Infinity, cx = 0;
    for (let i = 0; i < c.n; i++) { top = Math.min(top, Y(i)); cx += X(i); }
    cx /= c.n;
    ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(5,6,14,0.9)'; ctx.strokeText(o.label, cx, top - R - 8);
    ctx.fillStyle = o.labelColor || '#f5f7ff'; ctx.fillText(o.label, cx, top - R - 8);
  }
  ctx.restore();
}

/**
 * 影 (骨組みだけの細い線) をまとめて描く。bodies: [{ x, y, ea, eb, n }] (Creature でも、残像の姿でも)
 * style: { color, alpha, width, dots }
 */
export function drawShadows(ctx, bodies, cam, w, h, style) {
  if (!bodies.length) return;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = rgba(style.color, style.alpha);
  ctx.lineWidth = style.width || 1.2;
  ctx.beginPath();
  const dx = style.dx || 0;
  for (const b of bodies) {
    const x = b.x, y = b.y;
    for (let e = 0; e < b.ea.length; e++) {
      const a = b.ea[e], c = b.eb[e];
      ctx.moveTo(cam.sx(x[a] + dx, w), cam.sy(y[a], h)); ctx.lineTo(cam.sx(x[c] + dx, w), cam.sy(y[c], h));
    }
  }
  ctx.stroke();
  if (style.dots) {
    ctx.fillStyle = rgba(style.color, Math.min(1, style.alpha * 1.4));
    const r = style.dots;
    ctx.beginPath();
    for (const b of bodies) for (let i = 0; i < b.n; i++) { const X = cam.sx(b.x[i], w), Y = cam.sy(b.y[i], h); ctx.moveTo(X + r, Y); ctx.arc(X, Y, r, 0, 7); }
    ctx.fill();
  }
  ctx.restore();
}

/** 吹き出しの札 (角丸・暗い地) */
export function tag(ctx, text, x, y, o = {}) {
  ctx.save();
  ctx.font = o.font || '600 12px system-ui, sans-serif';
  const tw = ctx.measureText(text).width, pw = tw + 14, ph = o.h || 22;
  let bx = o.align === 'left' ? x : o.align === 'right' ? x - pw : x - pw / 2;
  if (o.clampW) bx = Math.max(4, Math.min(o.clampW - pw - 4, bx));
  ctx.fillStyle = o.bg || 'rgba(5,6,14,0.82)';
  roundRect(ctx, bx, y, pw, ph, 6); ctx.fill();
  if (o.border) { ctx.strokeStyle = o.border; ctx.lineWidth = 1.5; roundRect(ctx, bx, y, pw, ph, 6); ctx.stroke(); }
  ctx.fillStyle = o.color || '#f5f7ff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + 7, y + ph / 2 + 0.5);
  ctx.restore();
  return { x: bx, w: pw };
}
export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
export { PAL };
