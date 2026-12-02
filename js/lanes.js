/* =====================================================================
   SoftEvo — lanes.js  ランキングの上位を、レーンに並べて旗まで走らせる (ドット絵)
   ---------------------------------------------------------------------
   ・ホームと、ランキングの画面の上。終わったら少し止まって、またスタートから
   ・どのレーンも同じズーム (大きさを比べられる)。上の帯に「スタート → 旗」の位置の線と残り時間
   ===================================================================== */
import { Creature, FPS, groundY } from './sim.js';
import { Camera, drawWorld, drawCreature } from './world.js';
import { fitCanvas, PAL, hueColor } from './ui.js';
import { tr } from './i18n.js';
import { raceEnv } from './race-core.js';
import { layoutOf, rowName } from './board.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Lanes {
  constructor(canvas) { this.cv = canvas; this.units = []; this.t = 0; this.hold = 0; }
  /** rows: ランキングの行 (6体まで) */
  set(race, rows) {
    this.race = race; this.env = raceEnv(race); this.flagCm = race.distance * 100;
    const key = rows.map(r => r.key).join('|') + `/${race.id}`;
    if (key === this.key) return;
    this.key = key; this.rows = rows;
    this.restart();
  }
  restart() {
    this.t = 0; this.hold = 0;
    this.units = (this.rows || []).map(r => {
      const c = new Creature(r.bp, layoutOf(r), r.g, this.env);
      let m = -Infinity, lo = Infinity, bot = Infinity, top = -Infinity;
      for (let i = 0; i < c.n; i++) { m = Math.max(m, c.x[i]); lo = Math.min(lo, c.x[i]); bot = Math.min(bot, c.y[i]); top = Math.max(top, c.y[i]); }
      return { r, c, nose0: m, size: Math.max(m - lo, top - bot, 30), cross: null, cam: null };
    });
  }
  nose(u) { let m = -Infinity; for (let i = 0; i < u.c.n; i++) m = Math.max(m, u.c.x[i]); return m - u.nose0; }
  update(dt) {
    if (!this.units.length) return;
    const steps = Math.round(this.env.evalSeconds * FPS);
    if (this.t >= steps) { this.hold += dt; if (this.hold > 2.6) this.restart(); return; }
    let n = Math.min(120, Math.round(Math.min(dt, 0.1) * FPS * 1.5));
    while (n-- > 0 && this.t < steps) {
      this.t++;
      for (const u of this.units) {
        if (u.c.broken) continue;
        u.c.step();
        if (u.cross == null && this.nose(u) >= this.flagCm) u.cross = this.t / FPS;
      }
      if (this.units.every(u => u.cross != null || u.c.broken)) { this.t = steps; break; }
    }
  }
  render() {
    const { ctx, w, h: H } = fitCanvas(this.cv, { px: 2 });
    ctx.fillStyle = PAL.ink; ctx.fillRect(0, 0, w, H);
    const L = this.units.length;
    if (!L) return;
    const TOP = 30, h = H - TOP, lh = h / L;
    // 上の帯: 残り時間と、スタート → 旗の位置
    const left = Math.max(0, this.env.evalSeconds - this.t / FPS);
    const x0 = 46, x1 = w - 70, y = TOP / 2 + 1, X = d => x0 + clamp(d / this.flagCm, 0, 1.06) * (x1 - x0);
    ctx.fillStyle = PAL.n1; ctx.fillRect(0, 0, w, TOP);
    ctx.fillStyle = PAL.n4; ctx.fillRect(x0, y - 1, x1 - x0, 2);
    ctx.fillStyle = PAL.g2; ctx.fillRect(Math.round(x1), y - 8, 2, 12); ctx.fillRect(Math.round(x1) + 2, y - 8, 8, 5);
    ctx.font = '10px system-ui'; ctx.textAlign = 'right'; ctx.fillStyle = PAL.n6; ctx.fillText('START', x0 - 5, y + 4);
    for (const u of this.units) {
      ctx.fillStyle = hueColor(u.r.hue ?? 200, 2);
      ctx.fillRect(Math.round(X(Math.max(0, this.nose(u)))) - 2, y - 2, 5, 5);
    }
    ctx.font = '12px system-ui'; ctx.textAlign = 'right'; ctx.fillStyle = left <= 3 && left > 0 ? PAL.r2 : PAL.white;
    ctx.fillText(left > 0 ? tr(`⏱ ${left.toFixed(1)}秒`, `⏱ ${left.toFixed(1)}s`) : tr('🏁 ゴール', '🏁 Done'), w - 6, y + 5);
    // レーン
    const size = Math.max(...this.units.map(u => u.size));
    const Z = clamp(Math.min(w / (size * 4.2), lh / (size * 1.45)), 0.2, 2.6);
    this.units.forEach((u, i) => {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, TOP + i * lh, w, lh); ctx.clip();
      ctx.translate(0, TOP + i * lh);
      const cx = u.c.centroid()[0], tx = cx - (w * 0.12) / Z;
      const cam = u.cam || (u.cam = Object.assign(new Camera(), { x: tx }));
      cam.zoom = Z; cam.x += (tx - cam.x) * 0.2;
      if (this.t < 2) cam.x = tx;
      cam.y = groundY(this.env.terrain, cx) + (lh * 0.24) / Z;
      drawWorld(ctx, cam, w, lh, this.env.terrain, { startX: u.nose0, record: { x: u.nose0 + this.flagCm, label: `${this.flagCm / 100} m` } });
      ctx.save(); cam.apply(ctx, w, lh);
      drawCreature(ctx, u.c, { tint: u.r.hue ?? 200 });
      ctx.restore();
      // 札: 順位・名前・タイム
      const t = u.cross != null ? tr(`🏁 ${u.cross.toFixed(2)}秒`, `🏁 ${u.cross.toFixed(2)}s`) : `${(Math.max(0, this.nose(u)) / 100).toFixed(1)}m`;
      let fs = lh < 50 ? 11 : 12, name = rowName(u.r);
      const text = () => `${u.r.rank ? `${u.r.rank}. ` : ''}${name}  ${t}`;
      ctx.font = `${fs}px system-ui`;
      const maxW = w * 0.6;
      while (ctx.measureText(text()).width > maxW && name.length > 3) name = name.slice(0, -2) + '…';
      ctx.fillStyle = PAL.ink; ctx.fillRect(4, 4, Math.ceil(ctx.measureText(text()).width) + 16, fs + 6);
      ctx.fillStyle = hueColor(u.r.hue ?? 200, 2); ctx.fillRect(6, 6, 4, fs + 2);
      ctx.textAlign = 'left'; ctx.fillStyle = u.r.mine ? PAL.t3 : u.r.kind === 'video' ? PAL.g2 : PAL.white;
      ctx.fillText(text(), 13, 5 + fs);
      ctx.restore();
      ctx.fillStyle = PAL.n4; ctx.fillRect(0, TOP + (i + 1) * lh - 2, w, 2);
    });
  }
}
