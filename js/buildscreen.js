/* =====================================================================
   SoftEvo — buildscreen.js  ✏ 体を0から設計する画面 (名前のかわりの入口)
   ---------------------------------------------------------------------
   ・点・骨・筋肉をタップとドラッグで置く (builder.js)。プリセット・おまかせから改造してもよい
   ・できた体は名前の生き物と同じ道へ: 育てる (48体の影) → 🏁 エントリー → ランキング
     Race Day の決まり: 体は 2m×2m まで・同じコース・同じ進化のしかた (season.js の WORLD)
   ・進化の種はスタートしたときに決まり、体といっしょに保存・エントリーされる
     (動画づくりでは、体 + 種から同じ進化をやり直して記録を確かめる)
   ===================================================================== */
import { Builder } from './builder.js';
import { PRESETS, validateBlueprint, blueprintStats, brainLayout } from './sim.js';
import { sizeOf, sizeError, cleanBlueprint, RULES } from './challenge-core.js';
import { randomBody } from './randbody.js';
import { normName, nameOK } from './name-core.js';
import { randomName } from './store.js';
import { $, $$, el, confirmDialog } from './ui.js';
import { tr } from './i18n.js';
import { WORLD } from './season.js';

const TOOL_HINT = () => ({
  node: tr('空いている所をタップで点を置く。点はドラッグで動かせる', 'Tap empty space to place a point. Drag points to move them'),
  bone: tr('点から点へドラッグで「骨」(かたい棒)。空いた所で離すと、新しい点ごと伸びる', 'Drag from point to point for a bone (a stiff rod). Let go on empty space to grow a new point'),
  muscle: tr('点から点へドラッグで「筋肉」(脳が伸び縮みさせる)。骨をタップすると筋肉に変わる', 'Drag from point to point for a muscle (the brain makes it stretch and contract). Tap a bone to turn it into a muscle'),
  erase: tr('点や線をタップして消す', 'Tap a point or a line to delete it'),
});

export class BuildScreen {
  /** hooks: { start(bp, name), back() } */
  constructor(hooks) {
    this.h = hooks;
    this.b = new Builder($('#bl-canvas'), { onChange: bp => this.info(bp), onHint: (m, warn) => this.hint(m, warn) });
    $$('#bl-tools [data-tool]').forEach(btn => btn.addEventListener('click', () => {
      $$('#bl-tools [data-tool]').forEach(x => x.classList.toggle('active', x === btn));
      this.b.tool = btn.dataset.tool; this.b.pending = -1;
      this.hint(TOOL_HINT()[this.b.tool]);
    }));
    $('#bl-mirror').addEventListener('click', e => {
      this.b.mirror = !this.b.mirror;
      e.currentTarget.classList.toggle('on', this.b.mirror); e.currentTarget.setAttribute('aria-pressed', String(this.b.mirror));
      this.hint(this.b.mirror ? tr('左右対称: まん中の線をはさんで、反対側にも同じものができる', 'Mirror: everything is copied across the center line') : tr('左右対称: OFF', 'Mirror: off'));
    });
    $('#bl-undo').addEventListener('click', () => this.b.undo());
    $('#bl-redo').addEventListener('click', () => this.b.redo());
    $('#bl-fit').addEventListener('click', () => this.b.fit());
    $('#bl-clear').addEventListener('click', async () => {
      if (!this.b.bp.nodes.length) return;
      if (await confirmDialog(tr('全部消しますか？', 'Clear everything?'), tr('いまの体をすべて消します (↶ で元に戻せます)', 'This clears the whole body (↶ brings it back)'), tr('消す', 'Clear'))) this.b.clear();
    });
    $('#bl-back').addEventListener('click', () => this.h.back());
    $('#bl-dice').addEventListener('click', () => { $('#bl-name').value = randomName(); $('#bl-err').textContent = ''; });
    $('#bl-name').addEventListener('input', () => { $('#bl-err').textContent = ''; });
    $('#bl-test').addEventListener('click', () => {
      if (this.b.preview) { this.b.stopPreview(); this.renderTest(); return; }
      const err = this.problem();
      if (err) { this.hint(err, true); return; }
      if (this.b.startPreview(WORLD)) this.hint(tr('でたらめな脳で動かしています。形がくずれないか見てみよう (タップで終わる)', 'Running with a random brain. Check the shape holds together (tap to stop)'));
      this.renderTest();
    });
    $('#bl-go').addEventListener('click', () => this.go());
    const pr = $('#bl-presets');
    pr.append(el('button', { class: 'chip-btn dice', type: 'button', onclick: () => { this.b.load(randomFit(), true); this.hint(tr('🎲 おまかせの体。押すたびに別の体になる。自由に改造してOK', '🎲 A random body. Tap again for another. Change it however you like')); } }, tr('🎲 おまかせ', '🎲 Random')));
    for (const p of Object.values(PRESETS)) {
      pr.append(el('button', { class: 'chip-btn', type: 'button', onclick: () => { this.b.load(p.bp, true); this.hint(tr(`「${p.name}」を置きました。自由に改造してOK`, `Loaded "${p.name}". Change it however you like`)); } }, `${p.icon} ${p.name}`));
    }
    window.addEventListener('keydown', e => {
      if (!this.on || e.target.tagName === 'INPUT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) this.b.redo(); else this.b.undo(); }
      const map = { 1: 'node', 2: 'bone', 3: 'muscle', 4: 'erase' };
      if (map[e.key]) $(`#bl-tools [data-tool="${map[e.key]}"]`).click();
    });
  }

  /** 開く (画面を見せてから呼ぶ)。bp: 作りなおすときの体、name: その名前 */
  open(bp = null, name = '') {
    this.on = true;
    this.b.undoStack = []; this.b.redoStack = [];
    this.b.pending = -1;
    $('#bl-name').value = name || randomName();
    $('#bl-err').textContent = '';
    this.b.load(bp || { nodes: [], edges: [] });
    requestAnimationFrame(() => this.b.fit());
    this.renderTest();
    this.hint(bp ? tr('体を作りなおすと、進化は第0世代からやり直しです (前の体もマイ生物に残ります)', 'A reworked body evolves again from gen 0 (the old one stays in your creatures)') : TOOL_HINT()[this.b.tool], false, 5200);
  }
  close() { this.on = false; this.b.stopPreview(); }

  /** ランキングに出せない理由 (出せるなら null) */
  problem(bp = this.b.bp) {
    const err = validateBlueprint(bp);
    if (err) return err;
    const big = sizeError(bp);
    if (big) return tr(`体は 2m×2m まで (いまは 幅${Math.round(big.w)}cm × 高さ${Math.round(big.h)}cm)`, `Bodies must fit in 2 m × 2 m (now ${Math.round(big.w)} × ${Math.round(big.h)} cm)`);
    if (!cleanBlueprint(bp)) return tr('この体は使えません。点と線を見直してください', "This body can't be used. Check its points and lines");
    return null;
  }
  info(bp) {
    const s = blueprintStats(bp), box = $('#bl-stats');
    box.innerHTML = '';
    box.append(el('span', {}, tr(`● 点 ${s.nodes}`, `● ${s.nodes} points`)), el('span', { class: 'bone' }, tr(`━ 骨 ${s.bones}`, `━ ${s.bones} bones`)), el('span', { class: 'mus' }, tr(`〰 筋肉 ${s.muscles}`, `〰 ${s.muscles} muscles`)));
    if (s.nodes) {
      const z = sizeOf(bp), over = z.w > RULES.maxSize || z.h > RULES.maxSize;
      box.append(el('span', { class: `sz${over ? ' over' : ''}` }, tr(`大きさ ${Math.round(z.w)}×${Math.round(z.h)}cm (2m×2m まで)`, `size ${Math.round(z.w)}×${Math.round(z.h)} cm (max 2 m × 2 m)`)));
    }
    if (s.muscles) box.append(el('span', { class: 'sz' }, tr(`🧠 脳 ${brainLayout(bp, WORLD).sizes.join('→')}`, `🧠 brain ${brainLayout(bp, WORLD).sizes.join('→')}`)));
    const err = s.nodes ? this.problem(bp) : null;
    $('#bl-go').disabled = !s.nodes || !!err;
    $('#bl-test').disabled = !s.nodes;
    if (!this.b.preview) $('#bl-err').textContent = err || '';
    this.renderTest();
  }
  renderTest() { $('#bl-test').textContent = this.b.preview ? tr('■ 試運転をやめる', '■ Stop test drive') : tr('🫨 試運転', '🫨 Test drive'); }
  hint(msg, warn = false, ms = 3600) {
    const h = $('#bl-hint');
    h.textContent = msg; h.classList.toggle('warn', !!warn); h.classList.add('show');
    clearTimeout(this.hintT); this.hintT = setTimeout(() => h.classList.remove('show'), ms);
  }
  go() {
    const err = this.problem();
    if (err) { $('#bl-err').textContent = err; this.hint(err, true); return; }
    const name = normName($('#bl-name').value);
    if (!nameOK(name)) {
      $('#bl-err').textContent = tr('名前は文字・数字・空白と \' - . だけ、20文字まで (🎲 でランダムな名前)', "Names use letters, numbers, spaces and ' - . only, up to 20 (🎲 for a random one)");
      $('#bl-name').focus();
      return;
    }
    this.b.stopPreview();
    this.h.start(cleanBlueprint(this.b.bp), name);
  }
  frame() {
    if (!this.on) return;
    this.b.render();
    if (!!this.b.preview !== this.lastPv) { this.lastPv = !!this.b.preview; this.renderTest(); }
  }
}

/** おまかせ: 2m×2m に収まる体ができるまで */
function randomFit() {
  for (let k = 0; k < 40; k++) { const bp = randomBody(); if (bp && !sizeError(bp) && cleanBlueprint(bp)) return bp; }
  return PRESETS.quad.bp;
}
