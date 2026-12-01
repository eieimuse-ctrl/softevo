/* =====================================================================
   SoftEvo — name.js
   🧬 あなたの名前が生き物になる: ホームの入口 (いちばん上に最新の動画の生き物・名前の欄・動画に出た名前) と、名前のきまり
   ---------------------------------------------------------------------
   ・名前を打つ → その名前から体と進化の種が決まる (name-core.js) → 生き物のページ (進化ラボ) で生まれて進化する
   ・同じ名前ならだれの端末でも同じ体・同じ進化・同じ結果 (動画の名前の回とも一致する)
   ・生まれた生き物はマイ生物に入る (ほかの生き物と同じ保存の形 + 名前と進化の種)。同じ名前を打つと、保存した続きが開く
   ・?name=JAKE で直接開く (シェアのリンク)
   ===================================================================== */
import { brainLayout, FPS } from './sim.js';
import { Theater } from './theater.js';
import { $, el } from './ui.js';
import * as store from './store.js';
import { tr, isEn, genLabel } from './i18n.js';
import { creatureFromName, nameOK, normName } from './name-core.js';
import { envOf, b64ToF32, runToFlag } from './challenge-core.js';
import { loadIndex, isOpen, loadChallenge, noseStart } from './challenge.js';
import { loadRace, todayRace } from './race.js';
import { raceEnv } from './race-core.js';
import { NAME_SETTINGS, fmtM, nose, raceLanes } from './creature.js';

const ENV = { ...envOf(NAME_SETTINGS) };
// 見本: 名前「KAI」の第20世代までのいちばん (12秒で 5.1 m)。動画のデータが読めないとき (オフラインなど) に、ホームのいちばん上で走る。KAI と打つと、まったく同じ生き物がその場で育つ
// (体は名前から作るので、ここに置くのは脳だけ。node で同じ進化をやり直して書き出したもの)
const EXAMPLE = { name: 'KAI', gen: 20, dist: 512, g: '7AkWvuyrXz+RYCW+4iTRvlbsIb5/wty+XjKYvgfNgb75BFm/oF9Zv4oWgL6uWbE+4CVTv65nmD6zEHC9MKQ0Pb91ML6VD7c9FjWyvqOnYz9rXJ0+xlSYvi4HDz9LtIg+d1vgvouVpL5w+ZW/KASKPtRMkD2PaX0+BRkZvR3JA78P01K+yLkXuqFdLb5lcRO+mo2QPpUudj8wjtA9V7oRP8YnYL91+12+UzolPxmoIz9+fTA+4e4fv/jKR78ZBJ4+kinKvgpQlD7hHoI+OdHyPWONUL8ATIi+1gZHvpM6bL6Z3om+JBJaPBhg4z5bxJS+sfk1PmJ2eD7gD52+OQaCvW58pz2T2FW+5SqTvrOHXTxmZzG/QBFGvvvKZL51Sos9sKgdvfdnDL1yqL29efOFP7ilbT03IwG+pIHrvg29g74VSKM+MwOhviGuTLyghiI9v7/xvtjQ076lO+k+Thv0uu4RqD6+Bcy9CaQ7v65Elb5DY+W91yzWvsGOxT7AW3S+QWpyu4cUh74NEV0+I54Fu6fYiL6UPrc+MDSpPvtBGb+vFsS91OtfvvfQkD4/djo9hWQcv4UF1b1RnMq+Fh7NPFY2az81ln2+sThQvpSGBT/GGhE+rjYcPgtpuD6nRII+BYw4v9EgiT0EbMa/3pSIPw4Emz53+6K8YPYJv1l6OT9EBxk/tsAov2B+Qb4x/f09BoDBuivY1z6Nxie/uf/7vvdWhD2ffaY+CVUuvwHFPz00x6y+ScayPcprRD+SOhQ/9MzwPVvpSb/6Nlu/1lwDPzjZ5L5iHNw+87o8PZ0VwT1EbRc+KjHrP68rJ73D0KQ9AmqtPtzyCD0Jb92+lD5Uvtk48zpNCNK9YdtpPpKPFz+Xw5i/wfXlvhf4hL4i/wq/irDEP1Lgwj4FmZq+jy6ovsVuXj/vCIC+Sa+SPpVtr73aZ7U/NTRYvuRzDT5YL4a/WiANPyobhjzieZG+A3Kgv4EFyD0YS3e+JPjTPFhGeL/xBHI9rKg/PqozEz6Fqis+VCazPpUUMT6av4k+aeQ5vSsS0T3/cYs95MSqPY4UhL5fVvY+SqVwPeos4L6LuV4+0syjPZL5Z71gnnO8gG53PQ8gRD7uW54/nWtPvp88+T7AXoK/iTQJvYQxuj016ZU+OJXFvuxcIL1HfVW+/ZuevckvDL7jrD0/V61Vv2+5xD6rRDs/xDnvPC7FAz/ueCq+WgvBvVeGcjwcLdU9evYgv12G5r4rbxI/9wYQPsL7MD6Sscg8nVT+PWqb0LsQWjc+1dEUPvTICL+3lkE9yQZBP9nLvD0LIRO/LncrPkirgb4aq5q+EmtxPhIwsT0k8bg9LzH6vtLsOb0t1Ju9leyOPgbOcD9x8JK+Hgkvv4IGAz87ZyY/J3ubPiykir3pRmg+s5nXvppE5L7rKpY9YSccP2XnQL8Nwic/I28Nv3A1jL7OvBs9L3gZPwxMA79yryU+30Jivnkdfz2t0uO+LOAIPxjAujxuE74+jQvvOxJWljyavQa+5R2BPs/E8b7Or6G+XWTqPhMHIL4EQ5u+VT1cvkibhL0FN5M9NTSTvt+oQ75k1vK+mB2qvngFub6rQbM90R8MPwP7n76pffA++S6MPq/agr4W5Zs/AfuJPlW12j6DPmW/HimXvfznTb+b8CQ++Ag5PxAhHz4IW0o/WNIhP5FlG79fb2M+obS8PlK+mD5xJZe+lCYkPWbVir6P3Gq9hUXhvdNvrj6pmyC9JQK1PfllXj/s8ye98grFvg==' };

/** マイ生物に入っている、この名前の生き物 (なければ null) */
export function findSavedName(key) {
  const m = store.listRuns().find(r => r.nameKey === key);
  return m ? store.loadRun(m.id) : null;
}

/** 名前を確かめる → { name, c } か { err } */
export function validateName(raw) {
  const name = normName(raw);
  if (!name) return { err: tr('名前を入れてね (🎲 でランダムな名前)', 'Type a name first (or tap 🎲 for a random one)') };
  if (!nameOK(name)) return { err: tr('使えるのは文字・数字・空白と \' - . だけです (20文字まで)', "Use letters, numbers, spaces and ' - . only (up to 20)") };
  const c = creatureFromName(name);
  if (!c) return { err: tr('この名前では体が作れませんでした。別の名前で', "Couldn't grow a body from this name. Try another") };
  return { name, c };
}

/** ホームの上の部分: いちばん上に最新の動画の生き物 (「あ、さっきの動画のだ」)、名前の欄の下に動画に出た名前 */
export class NameHome {
  /** hooks: { openName(opts), openChallenge(id), openRace(id), raceIt({ kind: 'video'|'raceday', id, name }) } */
  constructor(hooks) {
    this.hooks = hooks;
    this.today = null; this.openList = []; this.hero = null; this.heroKey = null;
    this.td = new Theater($('#td-canvas'), { onFinish: () => this.hero && this.hero.play(), wheel: false }); // くり返し走る
    this.td.showGhosts = false; // 小さなレーンにほかの走者の影を重ねると、どれが走者かわかりにくい
  }
  /** ホームを開いている間だけ */
  frame(dt) {
    if (!this.td.main) return;
    try { this.td.update(dt); this.td.render(); } catch (e) { console.error('[softevo] today', e); this.td.main = null; }
  }
  async render() {
    let h = null;
    try {
      const t = await this.loadToday();
      h = t && t.kind === 'race' ? await this.heroRace(t.race) : t ? await this.heroVideo(t.meta) : null;
    } catch (e) { console.error('[softevo] today', e); }
    this.paintHero(h || this.heroExample()); // 読めないとき (オフラインなど) は見本 KAI
    this.renderExamples();
  }
  /** 今日の動画: Race Day の日はそのレース、ほかの日は公開中の最新の回 (勝負の画面の「動画の生き物」も同じ並び) */
  async loadToday() {
    let today = null, open = [];
    try {
      const rid = await todayRace();
      if (rid) { const race = await loadRace(rid).catch(() => null); if (race) today = { kind: 'race', race }; }
    } catch { /* オフラインでも名前は打てる */ }
    try { open = (await loadIndex()).filter(c => isOpen(c)).sort((a, b) => b.ep - a.ep); } catch { /* 同上 */ }
    if (!today && open.length) today = { kind: 'challenge', meta: open[0] };
    this.today = today; this.openList = open;
    return today;
  }
  /** 動画の生き物: その回の記録の走り (旗まで) をくり返す */
  async heroVideo(meta) {
    const ch = await loadChallenge(meta.id);
    const L = brainLayout(ch.blueprint, ch.settings), env = envOf(ch.settings), flag = ch.goal * 100;
    const gen = ch.record.gen, g = ch.genomes[String(gen)];
    const r = runToFlag(ch.blueprint, L, g, env, flag), x0 = noseStart(ch.blueprint, L, g, env);
    const tag = `#${ch.id}`, name = ch.name || '';
    return {
      key: `c${ch.id}`, lanes: false,
      tag: jst(Date.parse(meta.release)) === jst(Date.now()) ? tr('🎬 今日の動画', "🎬 Today's video") : tr('🎬 最新の動画', '🎬 Latest video'),
      title: `${tag}${name ? ` ${name}` : ''}`, sub: (isEn ? meta.sub : meta.subJa || meta.sub) || '',
      cap: r.cross != null ? tr(`動画では${genLabel(gen)}で、${ch.goal} m の旗まで ${r.cross.toFixed(2)} 秒`, `In the video, gen ${gen} reached the ${ch.goal} m flag in ${r.cross.toFixed(2)} s`)
        : tr(`動画では${genLabel(gen)}で、12秒に ${fmtM(r.dist)}`, `In the video, gen ${gen} made ${fmtM(r.dist)} in 12 s`),
      play: () => {
        this.td.setRun(ch.blueprint, L);
        this.td.play({ kind: 'single', genome: g, env, ghosts: [], record: { x: x0 + flag, label: `${ch.goal} m` },
          score: u => (r.cross != null && u.t / FPS >= r.cross ? `${tag} · 🏁 ${r.cross.toFixed(2)} s` : `${tag} · ${genLabel(gen)} · ${fmtM(nose(u))}`) });
      },
      actions: [
        ['gold', tr('🏁 この生き物と勝負', '🏁 Race this creature'), () => this.hooks.raceIt({ kind: 'video', id: ch.id, name })],
        ['ghost', tr('🏆 記録に挑戦', '🏆 Beat its record'), () => this.hooks.openChallenge(ch.id)]],
    };
  }
  /** Race Day の日: 動画と同じレース (顔ぶれ全員) */
  async heroRace(race) {
    const racers = race.racers.map(r => { const nm = `${r.tag} ${isEn ? r.name : r.nameJa || r.name}`; return { bp: r.blueprint, settings: r.settings, g: r.genome, label: nm, name: nm, hue: r.hue }; });
    const R = raceLanes(racers, race.distance * 100, raceEnv(race));
    return {
      key: `r${race.id}`, lanes: true,
      tag: tr('🎬 今日の動画', "🎬 Today's video"), title: `Race Day #${+race.id}`, sub: tr(`${racers.length}体 · ${race.distance} m`, `${racers.length} racers · ${race.distance} m`),
      cap: tr('動画と同じレースが、ここで走ります。あなたの生き物も並べて勝負できます', 'The same race as the video, running live. Put your creature in the lineup'),
      play: () => { this.td.setRun(R.lanes[0].bp, R.lanes[0].layout); this.td.play({ kind: 'lanes', lanes: R.lanes, map: true, main: 0, top: 40 }); },
      actions: [
        ['gold', tr('🏁 顔ぶれと勝負', '🏁 Race the lineup'), () => this.hooks.raceIt({ kind: 'raceday', id: race.id })],
        ['ghost', tr('📥 Race Day の画面へ', '📥 Race Day page'), () => this.hooks.openRace(race.id)]],
    };
  }
  /** 読めないとき: 見本 (名前 KAI の生き物) */
  heroExample() {
    const c = creatureFromName(EXAMPLE.name), L = brainLayout(c.bp, NAME_SETTINGS);
    return {
      key: 'kai', lanes: false, tag: tr('🧬 見本', '🧬 Example'), title: c.name, sub: tr('名前から生まれた生き物', 'Born from a name'),
      cap: tr(`${genLabel(EXAMPLE.gen)}で12秒に ${fmtM(EXAMPLE.dist)}。KAI と打つと、まったく同じ生き物が生まれます`, `${fmtM(EXAMPLE.dist)} in 12 s by gen ${EXAMPLE.gen}. Type KAI and the very same creature grows`),
      play: () => { this.td.setRun(c.bp, L); this.td.play({ kind: 'single', genome: b64ToF32(EXAMPLE.g), env: ENV, ghosts: [], score: u => `${c.name} · ${genLabel(EXAMPLE.gen)} · ${fmtM(nose(u))}` }); },
      actions: [['gold', tr(`▶ ${c.name} を生まれさせる`, `▶ Grow ${c.name}`), () => this.hooks.openName({ name: c.name })]],
    };
  }
  paintHero(h) {
    const box = $('#home-today');
    box.classList.remove('td-loading');
    box.classList.toggle('td-lanes', !!h.lanes);
    $('#td-tag').textContent = h.tag;
    $('#td-title').textContent = h.title;
    $('#td-sub').textContent = h.sub || '';
    $('#td-cap').textContent = h.cap;
    const act = $('#td-actions');
    act.innerHTML = '';
    for (const [cls, label, fn] of h.actions) act.append(el('button', { class: `btn ${cls}`, type: 'button', onclick: fn }, label));
    this.hero = h;
    if (this.heroKey !== h.key || !this.td.main) { this.heroKey = h.key; requestAnimationFrame(() => h.play()); } // 同じ回なら走りを止めない
  }
  /** 動画に出た名前 (押すとその名前で生まれる。動画と同じ生き物) */
  renderExamples() {
    const names = [...new Set(this.openList.filter(c => c.name).map(c => c.name))].slice(0, 4);
    const box = $('#home-examples');
    box.innerHTML = '';
    if (!names.length) return;
    box.append(el('span', { class: 'dim' }, tr('動画に出た名前:', 'From the videos:')),
      ...names.map(n => el('button', { class: 'chip-btn', type: 'button', onclick: () => this.hooks.openName({ name: n }) }, n)));
  }
}
const jst = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
