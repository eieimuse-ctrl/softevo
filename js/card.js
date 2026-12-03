/* =====================================================================
   SoftEvo — card.js  シェアの画像 (1080×1350・ドット絵)
   ---------------------------------------------------------------------
   ・小さなキャンバス (270×338) に世界と生き物をドットで描いて4倍に。文字はあとから大きく描く
   ===================================================================== */
import { Creature, FPS, groundY } from './sim.js';
import { Camera, drawWorld, drawCreature } from './world.js';
import { PAL } from './ui.js';
import { tr } from './i18n.js';

const K = 4, LW = 270, LH = 338;
const FONT = '"DotGothic16", "Hiragino Kaku Gothic ProN", "Noto Sans JP", monospace';

/** 低解像度のキャンバスの文字は描かずに覚えておく (あとで高解像度で) */
function recordText(ctx) {
  const list = [];
  const keep = (stroke) => function (text, x, y) {
    const m = this.getTransform();
    list.push({ text, x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f, font: this.font, color: stroke ? null : this.fillStyle, align: this.textAlign, base: this.textBaseline });
  };
  ctx.fillText = keep(false); ctx.strokeText = () => {};
  return list;
}

/**
 * o: { name, bp, layout, g, env, hue, flagCm, head, big, sub, foot, url }
 *   head: 上の小さな見出し (RACE DAY #1) / big: 大きな数字 (18位) / sub: その下 (8 m の旗まで 9.12 秒) / foot: 呼びかけ
 */
export async function makeCard(o) {
  const lo = document.createElement('canvas'); lo.width = LW; lo.height = LH;
  const lc = lo.getContext('2d'); lc.imageSmoothingEnabled = false;
  const texts = recordText(lc);
  // 生き物は6秒走ったところ (歩いている姿)
  const c = new Creature(o.bp, o.layout, o.g, o.env);
  let n0 = -Infinity; for (let i = 0; i < c.n; i++) n0 = Math.max(n0, c.x[i]);
  for (let k = 0; k < 6 * FPS && !c.broken; k++) c.step();
  let lx = Infinity, hx = -Infinity, by = Infinity, ty = -Infinity, sx = 0;
  for (let i = 0; i < c.n; i++) { lx = Math.min(lx, c.x[i]); hx = Math.max(hx, c.x[i]); by = Math.min(by, c.y[i]); ty = Math.max(ty, c.y[i]); sx += c.x[i]; }
  const size = Math.max(hx - lx, ty - by, 40);
  const cam = new Camera();
  cam.zoom = Math.min(2.2, (LW * 0.55) / size);
  cam.x = sx / c.n;
  cam.y = groundY(o.env.terrain, cam.x) + (LH * 0.12) / cam.zoom;
  drawWorld(lc, cam, LW, LH, o.env.terrain, { startX: n0, record: o.flagCm ? { x: n0 + o.flagCm, label: `${o.flagCm / 100} m` } : null });
  lc.save(); cam.apply(lc, LW, LH); drawCreature(lc, c, { tint: o.hue ?? 45 }); lc.restore();
  // 上下の帯
  lc.fillStyle = PAL.ink; lc.fillRect(0, 0, LW, 92); lc.fillStyle = PAL.n4; lc.fillRect(0, 92, LW, 1);
  lc.fillStyle = PAL.ink; lc.fillRect(0, LH - 58, LW, 58); lc.fillStyle = PAL.n4; lc.fillRect(0, LH - 59, LW, 1);

  const out = document.createElement('canvas'); out.width = LW * K; out.height = LH * K;
  const x = out.getContext('2d'); x.imageSmoothingEnabled = false;
  x.drawImage(lo, 0, 0, out.width, out.height);
  const all = [o.head, o.name, o.big, o.sub, o.foot, o.url, ...texts.map(t => t.text)].filter(Boolean).join('');
  try { await document.fonts.load(`40px "DotGothic16"`, all); } catch { /* 書体がなくても描ける */ }
  for (const t of texts) {
    const px = parseFloat(t.font) || 11;
    x.font = `${px * K}px ${FONT}`; x.textAlign = t.align; x.textBaseline = t.base; x.fillStyle = t.color || PAL.n6;
    x.fillText(t.text, t.x * K, t.y * K);
  }
  const line = (text, y, size, color, shadow = true) => {
    if (!text) return;
    x.font = `${size}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    let s = size;
    while (x.measureText(text).width > out.width - 80 && s > 24) { s -= 4; x.font = `${s}px ${FONT}`; }
    if (shadow) { x.fillStyle = PAL.ink; x.fillText(text, out.width / 2 + 6, y + 6); }
    x.fillStyle = color; x.fillText(text, out.width / 2, y);
  };
  line(o.head, 92, 46, PAL.g2, false);
  line(o.name, 196, 96, PAL.white);
  line(o.big, 300, 64, PAL.g2, false);
  line(o.sub, 356, 40, PAL.n7, false);
  line(o.foot, out.height - 150, 52, PAL.white, false);
  line(o.url, out.height - 70, 46, PAL.t3, false);
  return new Promise(res => out.toBlob(b => res(new File([b], `softevo-${(o.name || 'creature').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`, { type: 'image/png' })), 'image/png'));
}
export const CARD_FOOT = () => tr('あなたの名前は何位？', 'What rank is YOUR name?');
