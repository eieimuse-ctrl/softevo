/* =====================================================================
   SoftEvo — lanes.js  ランキングの上位を走らせる (ドット絵)。ホームと、ランキングの画面の上
   ---------------------------------------------------------------------
   12/3 オーナー「この画面、生物が見えにくいのが惜しい」→ 中継のような組みに作り直した:
   ・上の帯 = 順位の線。1体ずつ細い線がスタートから旗へのびる (下の枠と同じ順・同じ色)。だれが前かはここで見る
   ・その下 = 1体ずつの「カメラ」。2列に並べて、それぞれの枠でいちばん大きく映る倍率で追う
     (細長い横のレーンだと、背の高い体に合わせた小さい倍率になって、どの体も点のようになっていた)。
     倍率は、最初に1回だけ12秒走らせて測った「その体が走るあいだに使う高さと幅」から (転がる・倒れる体もはみ出さない)
   ・旗に着いたら、その枠が金色に光って、札にタイム
   ・終わったら少し止まって、またスタートから
   ===================================================================== */
import { Creature, FPS, NODE_R, groundY } from './sim.js';
import { Camera, drawWorld, drawCreature } from './world.js';
import { fitCanvas, PAL, hueColor } from './ui.js';
import { tr } from './i18n.js';
import { raceEnv } from './race-core.js';
import { layoutOf, rowName } from './board.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const even = v => 2 * Math.round(v / 2); // ドット (2px) にそろえる
const GROUND = 0.82;  // 地面は枠の上から82%
const FILL_H = 0.6;   // その体のいちばん背の高い姿が、枠の高さの6割 (上は名前の札のぶん)
const FILL_W = 0.68;  // いちばん幅の広い姿が、枠の幅の68%
const AT_X = 0.47;    // 生き物は枠のまん中より少し左 (行く先が少し見える)

// 体ごとの「走るあいだに使う高さと幅」(レース・体・脳が同じなら同じなので覚えておく。1体 2〜4 ms)
const ENVELOPE = new Map();
function envelopeOf(race, env, r) {
  const k = `${race.id}/${r.key}`;
  if (ENVELOPE.has(k)) return ENVELOPE.get(k);
  const c = new Creature(r.bp, layoutOf(r), r.g, env), steps = Math.round(env.evalSeconds * FPS);
  let h = 0, w = 0;
  for (let t = 0; t <= steps; t++) {
    if (t) { if (c.broken) break; c.step(); }
    if (t % 3) continue;
    let x0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < c.n; i++) { if (c.x[i] < x0) x0 = c.x[i]; if (c.x[i] > x1) x1 = c.x[i]; if (c.y[i] > y1) y1 = c.y[i]; }
    h = Math.max(h, y1 - groundY(env.terrain, c.centroid()[0]));
    w = Math.max(w, x1 - x0);
  }
  const out = { h: Math.max(20, h) + NODE_R + 6, w: Math.max(30, w) + 2 * NODE_R };
  ENVELOPE.set(k, out);
  return out;
}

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
      let m = -Infinity; for (let i = 0; i < c.n; i++) m = Math.max(m, c.x[i]);
      return { r, c, nose0: m, env: envelopeOf(this.race, this.env, r), cross: null, crossT: null, cam: null, zk: null, z: 1 };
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
        if (u.cross == null && this.nose(u) >= this.flagCm) { u.cross = this.t / FPS; u.crossT = this.t; }
      }
      if (this.units.every(u => u.cross != null || u.c.broken)) { this.t = steps; break; }
    }
  }
  render() {
    const { ctx, w, h: H } = fitCanvas(this.cv, { px: 2 });
    ctx.fillStyle = PAL.ink; ctx.fillRect(0, 0, w, H);
    const n = this.units.length;
    if (!n) return;
    const S = this.strip(ctx, w);
    // カメラの枠: 2列 (1体なら1列)。数が奇数なら、最後の1体は横いっぱい
    const cols = n === 1 ? 1 : 2, rows = Math.ceil(n / cols), gh = H - S;
    const rowY = r => S + even((r * gh) / rows), mid = even(w / 2);
    this.units.forEach((u, i) => {
      const r = Math.floor(i / cols), c = i % cols, wide = cols === 1 || (i === n - 1 && n % 2 === 1);
      const x0 = wide || c === 0 ? 0 : mid + 2, x1 = wide || c === 1 ? w : mid;
      const y0 = rowY(r) + (r ? 2 : 0), y1 = rowY(r + 1);
      this.cell(ctx, u, x0, y0, x1 - x0, y1 - y0);
    });
    // 枠の境目
    ctx.fillStyle = PAL.n4;
    for (let r = 1; r < rows; r++) ctx.fillRect(0, rowY(r), w, 2);
    for (let r = 0; r < rows; r++) if (cols === 2 && (r < rows - 1 || n % 2 === 0)) ctx.fillRect(mid, rowY(r) + (r ? 2 : 0), 2, rowY(r + 1) - rowY(r) - (r ? 2 : 0));
  }
  /** 1体のカメラ: その枠でいちばん大きく映る倍率で、重心を追う */
  cell(ctx, u, x, y, cw, ch) {
    const zk = `${cw}x${ch}`;
    if (u.zk !== zk) { u.zk = zk; u.z = clamp(Math.min((ch * FILL_H) / u.env.h, (cw * FILL_W) / u.env.w), 0.15, 2.2); }
    const Z = u.z;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, cw, ch); ctx.clip();
    ctx.translate(x, y);
    const cx = u.c.centroid()[0], tx = cx - (cw * (AT_X - 0.5)) / Z;
    const cam = u.cam || (u.cam = Object.assign(new Camera(), { x: tx }));
    cam.zoom = Z; cam.x += (tx - cam.x) * 0.2;
    if (this.t < 2) cam.x = tx;
    cam.y = groundY(this.env.terrain, cx) + (ch * (GROUND - 0.5)) / Z;
    const lab = this.labelOf(ctx, u, cw, ch); // 旗の「8 m」は札と重ならない側に (重なるなら出さない)
    drawWorld(ctx, cam, cw, ch, this.env.terrain, { startX: u.nose0, record: { x: u.nose0 + this.flagCm, label: `${this.flagCm / 100} m` }, avoid: [0, 0, lab.w + 24, lab.fs + 16] });
    ctx.save(); cam.apply(ctx, cw, ch);
    drawCreature(ctx, u.c, { tint: u.r.hue ?? 200 });
    ctx.restore();
    // 旗に着いた瞬間: 枠が金色に光る (0.3秒)
    if (u.crossT != null && this.t - u.crossT < 0.3 * FPS * 1.5) {
      ctx.fillStyle = PAL.g2;
      ctx.fillRect(0, 0, cw, 2); ctx.fillRect(0, ch - 2, cw, 2); ctx.fillRect(0, 0, 2, ch); ctx.fillRect(cw - 2, 0, 2, ch);
    }
    this.label(ctx, u, lab);
    ctx.restore();
  }
  /** 上の帯: 1体ずつの線がスタートから旗へ (下の枠と同じ順・同じ色)。右に残り時間 */
  strip(ctx, w) {
    const n = this.units.length, pitch = 6, pad = 6, S = pad * 2 + n * pitch - 2;
    const x0 = 22, x1 = even(w - 74), X = d => x0 + even(clamp(d / this.flagCm, 0, 1) * (x1 - x0));
    ctx.fillStyle = PAL.n1; ctx.fillRect(0, 0, w, S);
    // スタート (市松) と旗
    for (let r = 0; r < S - 2 * pad + 2; r += 2) for (let q = 0; q < 2; q++) { ctx.fillStyle = (r / 2 + q) % 2 ? PAL.n5 : PAL.n7; ctx.fillRect(x0 - 8 + q * 2, pad + r, 2, 2); }
    ctx.fillStyle = PAL.g2; ctx.fillRect(x1 + 2, pad - 4, 2, S - 2 * pad + 6); ctx.fillRect(x1 + 4, pad - 4, 8, 6);
    this.units.forEach((u, i) => {
      const y = pad + i * pitch, done = u.cross != null, d = done ? this.flagCm : Math.max(0, this.nose(u)), e = X(d);
      ctx.fillStyle = PAL.n2; ctx.fillRect(x0, y, x1 - x0, 4);
      ctx.fillStyle = hueColor(u.r.hue ?? 200, done ? 2 : 1); ctx.fillRect(x0, y, e - x0, 4);
      ctx.fillStyle = done ? PAL.g2 : hueColor(u.r.hue ?? 200, 2); ctx.fillRect(Math.max(x0, e - 4), y, 4, 4);
      if (u.r.mine) { ctx.fillStyle = PAL.white; ctx.fillRect(Math.max(x0, e - 4), y - 2, 4, 2); } // あなた: 先に白い点
    });
    // 残り時間
    const left = Math.max(0, this.env.evalSeconds - this.t / FPS);
    const s = left > 0 ? tr(`⏱ ${left.toFixed(1)}秒`, `⏱ ${left.toFixed(1)}s`) : tr('🏁 ゴール', '🏁 Done');
    ctx.font = '12px system-ui'; ctx.textAlign = 'right'; ctx.fillStyle = left <= 3 && left > 0 ? PAL.r2 : PAL.white;
    ctx.fillText(s, w - 6, S / 2 + 4);
    ctx.fillStyle = PAL.n4; ctx.fillRect(0, S, w, 2);
    return S + 2;
  }
  /** 札の中身: 順位・名前・タイム (走っている間は距離)。枠の幅に収まるまで名前を縮める */
  labelOf(ctx, u, cw, ch) {
    const t = u.cross != null ? tr(`🏁 ${u.cross.toFixed(2)}秒`, `🏁 ${u.cross.toFixed(2)}s`) : `${(Math.max(0, this.nose(u)) / 100).toFixed(1)}m`;
    const fs = ch < 70 ? 11 : 12;
    let name = rowName(u.r);
    const text = () => `${u.r.rank ? `${u.r.rank}. ` : ''}${name}  ${t}`;
    ctx.font = `${fs}px system-ui`;
    while (ctx.measureText(text()).width > cw - 26 && name.length > 3) name = name.slice(0, -2) + '…';
    return { s: text(), fs, w: Math.ceil(ctx.measureText(text()).width) };
  }
  /** 札 (枠の左上) */
  label(ctx, u, lab) {
    ctx.fillStyle = PAL.ink; ctx.fillRect(4, 4, lab.w + 16, lab.fs + 6);
    ctx.fillStyle = hueColor(u.r.hue ?? 200, 2); ctx.fillRect(6, 6, 4, lab.fs + 2);
    ctx.font = `${lab.fs}px system-ui`; ctx.textAlign = 'left';
    ctx.fillStyle = u.r.mine ? PAL.t3 : u.r.kind === 'video' ? PAL.g2 : PAL.white;
    ctx.fillText(lab.s, 13, 5 + lab.fs);
  }
}
