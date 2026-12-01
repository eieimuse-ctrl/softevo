/* =====================================================================
   SoftEvo — name.js
   🧬 あなたの名前が生き物になる (softevo.app の入口)
   ---------------------------------------------------------------------
   ホームで名前を打つ → その名前から体が生まれる (name-core.js) → その場で進化 (ゲームと同じ Worker) →
   第20世代で「○○ は12秒で ○ m」→ シェア (画像と文) / 今日の動画の生き物と勝負 / 進化を続ける / 体を編集
   ・同じ名前ならだれの端末でも同じ体・同じ進化・同じ結果 (動画の名前の回とも一致する)
   ・生まれた生き物はマイ生物に入る (ゲームのほかの生き物と同じ保存の形 + 名前と進化の種)。同じ名前を打つと、保存した続きが開く
   ・続きから育てるときは、同じ種で第0世代から黙ってやり直してから進める (決定論なので、続けても「同じ名前なら同じ結果」のまま)
   ・?name=JAKE で直接開く (シェアのリンク)。名前を聞く入力・今日の動画の帯・見本 (KAI) はホームにある
   ===================================================================== */
import { DEFAULT_SETTINGS, brainLayout, Creature, FPS, genomeLength } from './sim.js';
import { Theater } from './theater.js';
import { Camera, drawWorld, drawCreature } from './world.js';
import { $, el, toast, PAL } from './ui.js';
import * as store from './store.js';
import { track } from './track.js';
import { tr, isEn, genLabel } from './i18n.js';
import { creatureFromName, nameOK, normName, nameKey } from './name-core.js';
import { envOf, runToFlag, b64ToF32 } from './challenge-core.js';
import { loadIndex, isOpen, loadChallenge } from './challenge.js';
import { loadRace, todayRace } from './race.js';
import { raceEnv } from './race-core.js';

export const FIRST_GEN = 20;          // 最初の結果を出す世代 (スマホで十数秒)
const MAX_GEN = 600;                  // 続けて進化できる上限 (挑戦の記録と同じ長さ)
const SETTINGS = { ...DEFAULT_SETTINGS, terrain: 'flat' }; // 動画 (make-episode.mjs) と同じ設定
const ENV = { ...envOf(SETTINGS) };
const MEASURE_CM = 10000;             // 12秒の鼻先の距離を測るため (旗は使わない)
const HUE = 160;                      // 名前の生き物の色 (ティール)
const fmtM = cm => `${(Math.max(0, cm) / 100).toFixed(1)} m`;
const nose = u => { let m = -Infinity; for (let i = 0; i < u.n; i++) m = Math.max(m, u.x[i]); return m - u.nose0; };
const SHARE_BASE = 'https://eieimuse-ctrl.github.io/softevo/';
// 名前を聞く画面の見本: 名前「KAI」の第20世代までのいちばん (12秒で 5.1 m)。KAI と打つと、まったく同じ生き物がその場で育つ
// (体は名前から作るので、ここに置くのは脳だけ。node で同じ進化をやり直して書き出したもの)
const EXAMPLE = { name: 'KAI', gen: 20, dist: 512, g: '7AkWvuyrXz+RYCW+4iTRvlbsIb5/wty+XjKYvgfNgb75BFm/oF9Zv4oWgL6uWbE+4CVTv65nmD6zEHC9MKQ0Pb91ML6VD7c9FjWyvqOnYz9rXJ0+xlSYvi4HDz9LtIg+d1vgvouVpL5w+ZW/KASKPtRMkD2PaX0+BRkZvR3JA78P01K+yLkXuqFdLb5lcRO+mo2QPpUudj8wjtA9V7oRP8YnYL91+12+UzolPxmoIz9+fTA+4e4fv/jKR78ZBJ4+kinKvgpQlD7hHoI+OdHyPWONUL8ATIi+1gZHvpM6bL6Z3om+JBJaPBhg4z5bxJS+sfk1PmJ2eD7gD52+OQaCvW58pz2T2FW+5SqTvrOHXTxmZzG/QBFGvvvKZL51Sos9sKgdvfdnDL1yqL29efOFP7ilbT03IwG+pIHrvg29g74VSKM+MwOhviGuTLyghiI9v7/xvtjQ076lO+k+Thv0uu4RqD6+Bcy9CaQ7v65Elb5DY+W91yzWvsGOxT7AW3S+QWpyu4cUh74NEV0+I54Fu6fYiL6UPrc+MDSpPvtBGb+vFsS91OtfvvfQkD4/djo9hWQcv4UF1b1RnMq+Fh7NPFY2az81ln2+sThQvpSGBT/GGhE+rjYcPgtpuD6nRII+BYw4v9EgiT0EbMa/3pSIPw4Emz53+6K8YPYJv1l6OT9EBxk/tsAov2B+Qb4x/f09BoDBuivY1z6Nxie/uf/7vvdWhD2ffaY+CVUuvwHFPz00x6y+ScayPcprRD+SOhQ/9MzwPVvpSb/6Nlu/1lwDPzjZ5L5iHNw+87o8PZ0VwT1EbRc+KjHrP68rJ73D0KQ9AmqtPtzyCD0Jb92+lD5Uvtk48zpNCNK9YdtpPpKPFz+Xw5i/wfXlvhf4hL4i/wq/irDEP1Lgwj4FmZq+jy6ovsVuXj/vCIC+Sa+SPpVtr73aZ7U/NTRYvuRzDT5YL4a/WiANPyobhjzieZG+A3Kgv4EFyD0YS3e+JPjTPFhGeL/xBHI9rKg/PqozEz6Fqis+VCazPpUUMT6av4k+aeQ5vSsS0T3/cYs95MSqPY4UhL5fVvY+SqVwPeos4L6LuV4+0syjPZL5Z71gnnO8gG53PQ8gRD7uW54/nWtPvp88+T7AXoK/iTQJvYQxuj016ZU+OJXFvuxcIL1HfVW+/ZuevckvDL7jrD0/V61Vv2+5xD6rRDs/xDnvPC7FAz/ueCq+WgvBvVeGcjwcLdU9evYgv12G5r4rbxI/9wYQPsL7MD6Sscg8nVT+PWqb0LsQWjc+1dEUPvTICL+3lkE9yQZBP9nLvD0LIRO/LncrPkirgb4aq5q+EmtxPhIwsT0k8bg9LzH6vtLsOb0t1Ju9leyOPgbOcD9x8JK+Hgkvv4IGAz87ZyY/J3ubPiykir3pRmg+s5nXvppE5L7rKpY9YSccP2XnQL8Nwic/I28Nv3A1jL7OvBs9L3gZPwxMA79yryU+30Jivnkdfz2t0uO+LOAIPxjAujxuE74+jQvvOxJWljyavQa+5R2BPs/E8b7Or6G+XWTqPhMHIL4EQ5u+VT1cvkibhL0FN5M9NTSTvt+oQ75k1vK+mB2qvngFub6rQbM90R8MPwP7n76pffA++S6MPq/agr4W5Zs/AfuJPlW12j6DPmW/HimXvfznTb+b8CQ++Ag5PxAhHz4IW0o/WNIhP5FlG79fb2M+obS8PlK+mD5xJZe+lCYkPWbVir6P3Gq9hUXhvdNvrj6pmyC9JQK1PfllXj/s8ye98grFvg==' };

/** マイ生物に入っている、この名前の生き物 (なければ null) */
export function findSavedName(key) {
  const m = store.listRuns().find(r => r.nameKey === key);
  return m ? store.loadRun(m.id) : null;
}

export class NameUI {
  /** hooks: { home(opts), openName(opts), openChallenge(id), openRace(id), edit(bp, name), save(d) → 保存できたか } */
  constructor(hooks) {
    this.hooks = hooks;
    this.c = null; this.worker = null; this.cur = null; this.shown = -1; this.target = FIRST_GEN; this.phase = 'idle';
    this.running = false; this.view = null; this.today = null; this.openList = [];
    this.theater = new Theater($('#nm-canvas'), { onFinish: () => this.onFinish() });
    this.theater.speed = 1.5;
    this.demo = new Theater($('#nm-demo'), { onFinish: () => this.playDemo() }); // ホームの見本 (くり返し)
    $('#nm-demo-btn').addEventListener('click', () => hooks.openName({ name: EXAMPLE.name }));
    $('#nm-home').addEventListener('click', () => hooks.home());
    $('#nm-again').addEventListener('click', () => hooks.home({ focus: true }));
  }

  /** 名前を確かめる → { name, c } か { err } */
  validate(raw) {
    const name = normName(raw);
    if (!name) return { err: tr('名前を入れてね (🎲 でランダムな名前)', 'Type a name first (or tap 🎲 for a random one)') };
    if (!nameOK(name)) return { err: tr('使えるのは文字・数字・空白と \' - . だけです (20文字まで)', "Use letters, numbers, spaces and ' - . only (up to 20)") };
    const c = creatureFromName(name);
    if (!c) return { err: tr('この名前では体が作れませんでした。別の名前で', "Couldn't grow a body from this name. Try another") };
    return { name, c };
  }

  // ─── 開く ───
  /** opts: { name } (その名前の生き物。マイ生物にあればその続き) / { saved: 保存データ } (マイ生物から) */
  open(opts = {}) {
    // 今日の動画 (結果の「勝負」ボタン)。結果がもう出ていれば、届いたところでボタンを足す
    this.loadToday().then(t => { if (t && this.done && this.c && !$('#nm-result').classList.contains('hidden')) this.renderResult(); });
    if (opts.saved) { this.resumeSaved(opts.saved); return; }
    const v = this.validate(opts.name);
    if (v.err) { this.hooks.home({ err: v.err, prefill: opts.name || '' }); return; }
    const saved = findSavedName(v.c.key);
    if (saved) { this.resumeSaved(saved); return; }
    this.grow(v.c);
  }
  enter() { /* open が描く */ }
  leave() { this.save(); this.stop(); this.theater.main = null; this.clearURL(); }
  frame(dt) {
    this.tick(dt);
    if (!this.theater.main) return;
    try { this.theater.update(dt); this.theater.render(); }
    catch (e) { console.error('[softevo] name playback', e); this.theater.main = null; }
  }
  /** ホームの見本 (ホームを開いている間だけ) */
  frameDemo(dt) {
    if (!this.demo.main && !this.demoFailed) this.playDemo();
    if (!this.demo.main) return;
    try { this.demo.update(dt); this.demo.render(); } catch (e) { console.error('[softevo] name demo', e); this.demo.main = null; this.demoFailed = true; }
  }
  setURL(name) {
    try { const u = new URL(location.href); u.searchParams.set('name', name); u.searchParams.delete('go'); history.replaceState(null, '', u.pathname + u.search); } catch { /* ignore */ }
  }
  clearURL() {
    try { const u = new URL(location.href); if (!u.searchParams.has('name') && !u.searchParams.has('go')) return; u.searchParams.delete('name'); u.searchParams.delete('go'); history.replaceState(null, '', u.pathname + (u.search || '')); } catch { /* ignore */ }
  }

  // ─── ホームの上の部分: 今日の動画の帯・動画に出た名前・見本 ───
  async renderHome() {
    if (!this.demo.main) this.playDemo();
    const t = await this.loadToday();
    const box = $('#home-today');
    box.innerHTML = '';
    if (t && t.kind === 'race') {
      box.append(el('div', { class: 'nm-today' },
        el('span', {}, tr(`🏁 今日の動画: Race Day #${+t.race.id}`, `🏁 Today's video: Race Day #${+t.race.id}`)),
        el('button', { class: 'btn gold small', onclick: () => this.hooks.openRace(t.race.id) }, tr('レースを見る ▶', 'Watch the race ▶'))));
    } else if (t) {
      const c = t.meta;
      box.append(el('div', { class: 'nm-today' },
        el('span', {}, tr(`🏁 最新の動画: #${c.id}${c.name ? ` ${c.name}` : ''}`, `🏁 Latest video: #${c.id}${c.name ? ` ${c.name}` : ''}`)),
        el('button', { class: 'btn gold small', onclick: () => this.hooks.openChallenge(c.id) }, tr('この生き物と勝負 ▶', 'Race this creature ▶'))));
    }
    this.renderExamples();
  }
  /** 今日の動画: Race Day の日はそのレース、ほかの日は公開中の最新の回 */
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
  /** 動画に出た名前 (押すとその名前で生まれる。動画と同じ生き物) */
  renderExamples() {
    const names = [...new Set(this.openList.filter(c => c.name).map(c => c.name))].slice(0, 4);
    const box = $('#home-examples');
    box.innerHTML = '';
    if (!names.length) return;
    box.append(el('span', { class: 'dim' }, tr('動画に出た名前:', 'From the videos:')),
      ...names.map(n => el('button', { class: 'chip-btn', type: 'button', onclick: () => this.hooks.openName({ name: n }) }, n)));
  }
  /** 見本 (名前 KAI の生き物) を走らせる */
  playDemo() {
    const c = creatureFromName(EXAMPLE.name);
    if (!c) return;
    const L = brainLayout(c.bp, SETTINGS);
    this.demo.setRun(c.bp, L);
    this.demo.play({ kind: 'single', genome: b64ToF32(EXAMPLE.g), env: ENV, ghosts: [], score: u => `${c.name} · ${genLabel(EXAMPLE.gen)} · ${fmtM(nose(u))}` });
    $('#nm-demo-cap').textContent = tr(`見本: 名前「${c.name}」から生まれた生き物 (${genLabel(EXAMPLE.gen)}で12秒に ${fmtM(EXAMPLE.dist)})`, `Example: the creature born from the name ${c.name} (${fmtM(EXAMPLE.dist)} in 12 s by gen ${EXAMPLE.gen})`);
  }

  // ─── 名前から生まれて、進化する ───
  // 進化そのものは Worker が全力で回す (速い端末なら 20 世代が 1 秒)。見せ方は時計で区切る:
  //   生まれた (1 秒) → 第0世代のチャンピオンが走る (うまく動けない姿・2.6 秒) → 1 秒に 4 世代ずつ数字が進み、
  //   いちばん進んだ脳が更新されるたびに走り直す → 第20世代で結果 (ここでマイ生物に入る)。遅い端末では Worker を待つ
  grow(c) {
    this.stop();
    this.c = c; this.savedId = null; this.created = Date.now();
    this.recs = []; this.bestIdx = []; this.trace = [];
    this.H = { best: [], median: [], p10: [], p90: [], bestEver: [], clade: [] }; this.clades = {}; this.cladeHist = [];
    this.journal = [{ gen: 0, icon: '🥚', text: `名前「${c.name}」から誕生。ランダムな脳で進化が始まる`, en: `Born from the name "${c.name}". Evolution starts from a random brain`, major: true, type: 'start', t: Date.now() }];
    this.phase = 'born'; this.clock = 0; this.shown = -1; this.cur = null; this.replayAt = 0; this.lastSaved = -1; this.replaying = null;
    this.target = FIRST_GEN; this.done = false; this.view = null;
    this.layout = brainLayout(c.bp, SETTINGS);
    this.setURL(c.name);
    track('m'); // どのリンクから来た人が名前の生き物をつくったか (匿名)
    this.showGrowUI(tr('この名前から生まれた体。脳はまだランダム', 'A body grown from this name. Its brain starts random'));
    this.renderStats();
    // 生まれた姿 (動かない脳で置いただけ): 第0世代が届くまで
    this.theater.setRun(c.bp, this.layout);
    this.theater.play({ kind: 'single', genome: new Float32Array(genomeLength(this.layout.sizes)), env: { ...ENV, evalSeconds: 1.2 }, ghosts: [], score: () => tr('生まれた！', 'Born!') });
    // 進化 (ゲームの Worker。同じ体・同じ設定・同じ種 → 動画と同じ進化)
    this.startWorker(0);
    this.worker.postMessage({ type: 'mode', mode: 'fast' });
    this.running = true;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  /** マイ生物に入っている名前の生き物を開く (保存した世代まで育った姿。続きは「もっと進化」で) */
  resumeSaved(d) {
    this.stop();
    const fn = d.fromName || {};
    const c = { name: d.name, key: fn.key || nameKey(d.name), seed: fn.seed, try: fn.try, bp: d.blueprint, evoSeed: d.seed };
    if (c.evoSeed == null) { const cc = creatureFromName(d.name); if (cc) Object.assign(c, { bp: cc.bp, evoSeed: cc.evoSeed }); }
    this.c = c; this.savedId = d.id; this.created = d.created || Date.now();
    this.layout = brainLayout(c.bp, SETTINGS);
    const G = d.nm ? d.nm.gen : (d.gen | 0), nb = d.nm ? d.nm.best : d.best;
    const best = { gen: nb.gen, dist: nb.dist, g: store.b64ToF32(nb.g) };
    // 世代ごとの記録は持っていない (やり直せば同じになる)。いちばん進んだ記録と最後の世代だけ置いて、長さを G+1 に
    this.recs = []; this.bestIdx = []; this.trace = [];
    this.recs[best.gen] = best;
    const last = (d.genomes || []).find(x => x.gen === G);
    if (last && G !== best.gen) this.recs[G] = { gen: G, dist: last.dist ?? 0, g: store.b64ToF32(last.g) };
    this.recs.length = G + 1;
    this.bestIdx.length = G + 1; this.bestIdx[G] = best.gen;
    const dh = d.H || {};
    this.H = { best: (dh.best || []).slice(), median: (dh.median || []).slice(), p10: (dh.p10 || []).slice(), p90: (dh.p90 || []).slice(), bestEver: (dh.bestEver || []).slice(), clade: (dh.clade || []).slice() };
    this.clades = { ...(d.clades || {}) }; this.cladeHist = (d.cladeHist || []).slice(); this.journal = (d.journal || []).slice();
    this.phase = 'held'; this.done = true; this.shown = G; this.cur = best; this.target = MAX_GEN; this.lastSaved = G;
    this.clock = 0; this.replayAt = 0; this.view = null; this.replaying = null; this.running = false;
    this.setURL(c.name);
    this.showGrowUI(tr(`マイ生物の ${c.name}。${genLabel(G)}まで育っています`, `Your ${c.name} from My creatures — evolved to gen ${G}`));
    this.renderStats(); this.renderResult(); this.playBest();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  showGrowUI(sub) {
    $('#nm-name').textContent = this.c.name;
    $('#nm-sub').textContent = sub;
    $('#nm-result').innerHTML = '';
    $('#nm-result').classList.add('hidden');
    $('#nm-banner').classList.add('hidden');
  }
  /** replay: 黙ってやり直す世代の数 (続きから育てるとき。0 なら第0世代から見せる) */
  startWorker(replay) {
    const c = this.c;
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.worker = w;
    w.onmessage = ev => {
      if (this.worker !== w) return;
      const m = ev.data;
      if (m.type === 'gen') this.onGen(m.s);
      else if (m.type === 'replay') { this.replaying = m; this.renderStats(); }
      else if (m.type === 'ready' && this.replaying) { this.replaying = null; this.renderStats(); }
    };
    w.onerror = e => { console.error(e); toast(tr('進化エンジンでエラーが発生しました', 'The evolution engine hit an error')); };
    w.postMessage({ type: 'init', blueprint: c.bp, settings: SETTINGS, opts: { seed: c.evoSeed, challenge: MEASURE_CM, ...(replay > 0 ? { replay } : {}) } });
  }
  stop() {
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    this.running = false;
  }
  pause() { if (this.worker) this.worker.postMessage({ type: 'mode', mode: 'pause' }); this.running = false; }
  /** もっと進化させる (第600世代まで)。見せる世代は届いた世代にそのまま追いつく。マイ生物から開いたときは、やり直してから */
  resume() {
    if (!this.c || this.shown >= MAX_GEN) return;
    if (!this.worker) this.startWorker(this.shown + 1);
    this.target = MAX_GEN; this.phase = 'more';
    this.worker.postMessage({ type: 'mode', mode: 'fast' }); this.running = true;
    this.renderResult(); this.renderStats();
  }
  /** 止める (見せている世代までの結果のまま) */
  hold() { this.pause(); this.phase = 'held'; this.save(); this.renderResult(); this.renderStats(); }

  onGen(s) {
    const r = { gen: s.gen, dist: s.ch ? s.ch.dist : s.champ.distance, g: s.champ.genome };
    this.recs[s.gen] = r;
    const prev = s.gen > 0 ? this.bestIdx[s.gen - 1] : -1;
    this.bestIdx[s.gen] = prev == null || prev < 0 || r.dist > this.recs[prev].dist ? s.gen : prev;
    // マイ生物に入れる形 (ゲームのほかの生き物と同じ): 世代ごとの成績・系統
    const H = this.H;
    H.best[s.gen] = s.best; H.median[s.gen] = s.median; H.p10[s.gen] = s.p10; H.p90[s.gen] = s.p90; H.bestEver[s.gen] = s.bestEver; H.clade[s.gen] = s.champ.clade;
    if (s.clades) for (const k of s.clades) this.clades[k.id] = k;
    this.cladeHist.push({ g: s.gen, c: s.cladeCounts });
    if (s.gen < 64) this.trace[s.gen] = s.champ.genome; // テスト用 (動画の同じ名前の回と、世代ごとの脳が一致するか)
    if (s.gen >= this.target || s.gen >= MAX_GEN) this.pause();
  }
  /** 第 g 世代までで、いちばん進んだ記録 (どの端末でも同じ) */
  bestAt(g) { const i = this.bestIdx[Math.min(g, this.bestIdx.length - 1)]; return i == null || i < 0 ? null : this.recs[i]; }
  /** 見せる時計 (frame から) */
  tick(dt) {
    if (!this.c || this.phase === 'held') return;
    this.clock += dt;
    const avail = this.recs.length - 1;
    if (this.phase === 'born') {
      if (this.clock >= 1.0 && avail >= 0) { this.phase = 'gen0'; this.t0 = this.clock; this.showGen(0, true); }
      return;
    }
    if (this.phase === 'gen0') { if (this.clock - this.t0 >= 2.6) { this.phase = 'evolve'; this.vgen = 0; } return; }
    if (this.phase === 'evolve') {
      this.vgen = Math.min(this.vgen + dt * 4, avail, FIRST_GEN);
      const g = Math.floor(this.vgen);
      if (g !== this.shown) this.showGen(g, this.clock - this.replayAt > 1.2);
      if (g >= FIRST_GEN) {
        this.phase = 'done'; this.done = true; this.showGen(FIRST_GEN, true);
        const saved = this.save();
        this.renderResult();
        if (saved) toast(tr(`📥 ${this.c.name} をマイ生物に入れました`, `📥 ${this.c.name} is in My creatures now`));
      }
      return;
    }
    if (this.phase === 'more' && avail !== this.shown) {
      this.showGen(avail, this.clock - this.replayAt > 2.5); this.updateResult();
      if (this.shown - this.lastSaved >= 10) this.save();
      if (avail >= MAX_GEN) { this.phase = 'held'; this.running = false; this.save(); this.renderResult(); }
    }
  }
  /** マイ生物に入れる (第20世代の結果が出たあと。見せている世代まで)。保存できたら true */
  save() {
    if (!this.c || !this.done || this.shown < 0 || !this.hooks.save) return false;
    const G = this.shown, b = this.bestAt(G);
    if (!b) return false;
    if (this.savedId && this.lastSaved === G) return true;
    const c = this.c, id = this.savedId || store.uid(), r1 = v => Math.round((v ?? 0) * 10) / 10, H = {};
    for (const k of ['best', 'median', 'p10', 'p90', 'bestEver']) H[k] = Array.from({ length: G + 1 }, (_, i) => r1(this.H[k][i]));
    H.clade = Array.from({ length: G + 1 }, (_, i) => this.H.clade[i] ?? 0);
    const gEntry = r => ({ gen: r.gen, g: store.f32ToB64(r.g), pg: null, clade: this.H.clade[r.gen] ?? 0, env: ENV, dist: Math.round(r.dist * 10) / 10 });
    const genomes = [gEntry(b)], last = this.recs[G];
    if (last && last.g && last.gen !== b.gen) genomes.push(gEntry(last));
    const d = {
      v: 1, id, name: c.name, blueprint: c.bp, settings: { ...SETTINGS }, created: this.created || Date.now(),
      gen: G, genBase: 0, H, envChanges: [], journal: this.journal, clades: this.clades,
      cladeHist: this.cladeHist.filter(e => e && e.g <= G).slice(-500),
      genomes,
      best: { gen: b.gen, fitness: this.H.best[b.gen] ?? 0, dist: Math.round(b.dist * 10) / 10, g: store.f32ToB64(b.g) },
      lastRecordGait: null, flags: { milestones: [], sweeps: {}, stall: false, lastGaitGen: -99 }, challenge: null,
      // 名前の生き物: 進化の種は決まっている (続きはやり直してから)。nm は名前の画面の数字 (鼻先の12秒の距離のいちばん)
      seed: c.evoSeed, fromName: { name: c.name, key: c.key, seed: c.seed, try: c.try },
      nm: { gen: G, best: { gen: b.gen, dist: Math.round(b.dist * 10) / 10, g: store.f32ToB64(b.g) } },
    };
    const ok = this.hooks.save(d);
    if (ok) { this.savedId = id; this.lastSaved = G; }
    return ok;
  }
  /** 見せる世代を進める。いちばん進んだ脳が変わっていれば (replay なら) 走り直す */
  showGen(g, replay) {
    this.shown = g;
    const b = this.bestAt(g);
    const changed = b && (!this.cur || b.gen !== this.cur.gen);
    this.cur = b;
    if (changed && replay && (!this.view || this.view.kind !== 'race')) this.playBest();
    this.renderStats();
  }
  playBest() {
    const b = this.cur, c = this.c;
    if (!b || !c) return;
    this.view = { kind: 'best', gen: b.gen };
    this.replayAt = this.clock;
    this.theater.setRun(c.bp, this.layout);
    this.theater.play({
      kind: 'single', genome: b.g, env: ENV, ghosts: [],
      score: u => `${c.name} · ${genLabel(b.gen)} · ${fmtM(nose(u))} · ${(u.t / FPS).toFixed(1)} s`,
    });
  }
  onFinish() {
    if (!this.view) return;
    if (this.view.kind === 'race') { this.showRaceResult(); return; }
    this.playBest(); // くり返し (進化中なら、その間に更新された脳で)
  }
  renderStats() {
    const b = this.cur, g = this.shown;
    $('#nm-gen').textContent = g < 0 ? tr('生まれた！', 'Born!') : genLabel(g);
    $('#nm-best').textContent = b ? tr(`いちばん進んだ: ${fmtM(b.dist)}`, `best: ${fmtM(b.dist)} in 12 s`) : '';
    $('#nm-bar').style.width = `${Math.round(Math.min(1, Math.max(0, g + 1) / (FIRST_GEN + 1)) * 100)}%`;
    const tries = Math.max(0, g + 1) * SETTINGS.population, rp = this.replaying;
    $('#nm-state').textContent = rp ? tr(`続きから: 同じ種で第${rp.done}/${rp.total}世代までやり直し中…`, `Resuming: replaying gen ${rp.done}/${rp.total} from the seed…`)
      : g < 0 ? tr('名前から体が生まれました。脳はまだランダム', 'A body grew from the name. Its brain is still random')
      : !this.done ? tr(`歩き方を学んでいます… ${Math.min(g, FIRST_GEN)} / ${FIRST_GEN} 世代`, `Learning to walk… gen ${Math.min(g, FIRST_GEN)} / ${FIRST_GEN}`)
      : this.phase === 'more' ? tr(`進化中… ${g + 1} 世代 (${tries.toLocaleString()} 回)`, `Evolving… ${g + 1} generations (${tries.toLocaleString('en-US')} tries)`)
      : tr(`${genLabel(g)}まで`, `Up to gen ${g}`);
  }

  // ─── 結果とつぎの一手 ───
  renderResult() {
    const b = this.cur, c = this.c, box = $('#nm-result');
    if (!b || !c) return;
    box.classList.remove('hidden');
    box.innerHTML = '';
    const tries = (this.shown + 1) * SETTINGS.population, head = this.resHeadText(b);
    this.resHead = el('b', { class: 'nm-head' }, head);
    this.resSub = el('small', {}, this.resSubText(b, tries));
    box.append(
      this.resHead, this.resSub,
      el('div', { class: 'nm-actions' },
        el('button', { class: 'btn primary', onclick: () => this.share() }, tr('📤 シェアする', '📤 Share it')),
        this.today ? el('button', { class: 'btn gold', onclick: () => this.raceToday() }, this.today.kind === 'race' ? tr(`🏁 Race Day #${+this.today.race.id} の顔ぶれと勝負`, `🏁 Race the Race Day #${+this.today.race.id} lineup`) : tr(`🏁 #${this.today.meta.id} と勝負`, `🏁 Race #${this.today.meta.id}`)) : null,
        this.phase === 'more'
          ? el('button', { class: 'btn ghost', onclick: () => this.hold() }, tr('⏸ 止める', '⏸ Pause'))
          : el('button', { class: 'btn ghost', disabled: this.shown >= MAX_GEN, onclick: () => this.resume() }, tr('⏩ もっと進化', '⏩ Keep evolving')),
        el('button', { class: 'btn ghost', onclick: () => { this.stop(); this.hooks.edit(c.bp, c.name); } }, tr('✏ 体を改造', '✏ Edit the body'))),
      el('p', { class: 'dim nm-note' }, this.savedId
        ? tr('📥 マイ生物に入っています。友だちの名前でも試せます (上の「別の名前」から)', "📥 Saved in My creatures. Try a friend's name too — tap “Another name” above.")
        : tr('友だちの名前でも試せます。上の「別の名前」から。', "Try a friend's name too — tap “Another name” above.")));
  }

  resHeadText(b) {
    const c = this.c;
    return b.dist >= 100 ? tr(`${c.name} は12秒で ${fmtM(b.dist)} 進む`, `${c.name} walks ${fmtM(b.dist)} in 12 s`) : tr(`${c.name} はまだほとんど進めない (${fmtM(b.dist)})`, `${c.name} can barely move yet (${fmtM(b.dist)})`);
  }
  resSubText(b, tries) {
    return tr(`${genLabel(b.gen)}の脳・${tries.toLocaleString()} 回の試行のなかでいちばん。同じ名前なら、だれが打っても同じ結果`, `best brain from gen ${b.gen} · ${tries.toLocaleString('en-US')} tries. Same name, same result — on any phone`);
  }
  /** 進化を続けている間は、数字だけ更新する (ボタンは作り直さない: 押している途中で消えないように) */
  updateResult() {
    const b = this.cur;
    if (!b || !this.resHead || !this.resHead.isConnected) return;
    this.resHead.textContent = this.resHeadText(b);
    this.resSub.textContent = this.resSubText(b, (this.shown + 1) * SETTINGS.population);
  }

  // ─── 今日の動画の生き物 (Race Day の日は顔ぶれ) と並べて勝負 ───
  async raceToday() {
    const b = this.cur, c = this.c, t = this.today;
    if (!b || !c || !t) return;
    let D, lanes = [], all = [];
    const lane = (bp, settings, g, label, hue, env, D) => {
      const L = brainLayout(bp, { ...settings, terrain: 'flat' }), r = runToFlag(bp, L, g, env, D, env.evalSeconds);
      return { lane: { bp, layout: L, genome: g, env, label, hue, tint: hue, flagCm: D, flagLabel: `${D / 100} m`, score: u => (r.cross != null && u.t / FPS >= r.cross ? `🏁 ${r.cross.toFixed(2)} s` : `${fmtM(nose(u))} · ${(u.t / FPS).toFixed(1)} s`) }, r };
    };
    if (t.kind === 'race') {
      const race = t.race, env = raceEnv(race); D = race.distance * 100;
      const me = lane(c.bp, SETTINGS, b.g, `${c.name} · ${genLabel(b.gen)}`, 315, env, D);
      lanes.push(me.lane); all.push({ you: true, label: c.name, ...me.r });
      for (const r of race.racers) { const x = lane(r.blueprint, r.settings, r.genome, `${r.tag} ${isEn ? r.name : r.nameJa || r.name}`, r.hue, env, D); lanes.push(x.lane); all.push({ label: r.tag, ...x.r }); }
    } else {
      let ch;
      try { ch = await loadChallenge(t.meta.id); } catch { toast(tr('読み込めませんでした', "Couldn't load it")); return; }
      const env = { ...ENV }; D = ch.goal * 100; // どちらも平地・12秒 (名前の生き物は平地で育ったので)
      const me = lane(c.bp, SETTINGS, b.g, `${c.name} · ${genLabel(b.gen)}`, 315, env, D);
      const them = lane(ch.blueprint, ch.settings, ch.genomes[String(ch.record.gen)], `#${ch.id}${ch.name ? ` ${ch.name}` : ''} · ${genLabel(ch.record.gen)}`, 210, env, D);
      lanes.push(me.lane, them.lane); all.push({ you: true, label: c.name, ...me.r }, { label: `#${ch.id}`, ...them.r });
    }
    const byFinish = (a, b2) => (a.cross != null ? (b2.cross != null ? a.cross - b2.cross : -1) : b2.cross != null ? 1 : b2.dist - a.dist);
    this.raceRes = { all: all.slice().sort(byFinish), you: all[0], D };
    if (this.phase === 'more') this.hold();
    this.view = { kind: 'race' };
    $('#nm-banner').classList.add('hidden');
    this.theater.setRun(lanes[0].bp, lanes[0].layout);
    this.theater.play({ kind: 'lanes', lanes, map: true, main: 0 });
    track('r');
    $('#nm-stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  showRaceResult() {
    const r = this.raceRes, b = $('#nm-banner');
    if (!r) return;
    const n = r.all.length, p = r.all.indexOf(r.you) + 1, w = r.all[0];
    let head, sub;
    if (r.you.cross == null) { head = tr(`ゴールできず (12秒で ${fmtM(r.you.dist)} / ${r.D / 100} m)`, `Didn't finish: ${fmtM(r.you.dist)} of ${r.D / 100} m in 12 s`); sub = tr('「もっと進化」で強くしてから、もう一度', 'Keep evolving, then race again'); }
    else if (p === 1) { head = tr(`🏁 ${this.c.name} の勝ち！ ${r.you.cross.toFixed(2)} 秒`, `🏁 ${this.c.name} wins! ${r.you.cross.toFixed(2)} s`); sub = n > 1 && r.all[1].cross != null ? tr(`2位と ${(r.all[1].cross - r.you.cross).toFixed(2)} 秒差`, `${(r.all[1].cross - r.you.cross).toFixed(2)} s ahead`) : ''; }
    else { head = tr(`${n}体中 ${p}位 · ${r.you.cross.toFixed(2)} 秒`, `${this.c.name} finished ${p} of ${n} · ${r.you.cross.toFixed(2)} s`); sub = tr(`1位 ${w.label} ${w.cross != null ? `${w.cross.toFixed(2)} 秒` : ''}`, `Winner ${w.label} ${w.cross != null ? `${w.cross.toFixed(2)} s` : ''}`); }
    b.innerHTML = '';
    b.append(el('b', {}, head), el('small', {}, sub), el('div', { class: 'ch-banner-btns' },
      el('button', { class: 'btn ghost small', onclick: () => this.raceToday() }, tr('↺ もう一度', '↺ Again')),
      el('button', { class: 'btn ghost small', onclick: () => { b.classList.add('hidden'); this.view = { kind: 'idle' }; this.playBest(); } }, tr('✕ とじる', '✕ Close'))));
    b.classList.remove('hidden');
  }

  // ─── シェア: 画像 (名前・生き物・距離・softevo.app) と、名前つきのリンク ───
  async share() {
    const b = this.cur, c = this.c;
    if (!b || !c) return;
    const url = `${SHARE_BASE}?name=${encodeURIComponent(c.name)}&src=share`;
    const text = tr(`私の名前「${c.name}」から生まれた生き物が、12秒で ${fmtM(b.dist)} 歩いた 🧬 あなたの名前は何になる？`, `My name ${c.name} became this creature 🧬 It walks ${fmtM(b.dist)} in 12 s. What does your name become?`);
    let file = null;
    try { file = await this.card(); } catch (e) { console.error(e); }
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], text: `${text} ${url}` });
      else if (navigator.share) await navigator.share({ text, url });
      else { await navigator.clipboard.writeText(`${text} ${url}`); toast(tr('📋 リンクつきの文をコピーしました', '📋 Copied the text with the link')); if (file) download(file); }
      track('h'); // シェア (匿名)
    } catch (e) { if (e && e.name !== 'AbortError') { try { await navigator.clipboard.writeText(`${text} ${url}`); toast(tr('📋 リンクつきの文をコピーしました', '📋 Copied the text with the link')); } catch { toast(url); } } }
  }
  /** シェアの画像 1080×1350 (縦長の投稿の形) */
  async card() {
    const b = this.cur, c = this.c, W = 1080, H = 1350, FONT = '"DotGothic16", monospace';
    try { await document.fonts.load(`64px ${FONT}`, `${c.name}0123456789.ms walksinWhatdoesyournamebecome?softevo.appafter generations·tries`); } catch { /* 字が届かなくても描く */ }
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const X = cv.getContext('2d'); X.imageSmoothingEnabled = false;
    X.fillStyle = PAL.n1; X.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 24) for (let x = 0; x < W; x += 24) { X.fillStyle = PAL.n2; X.fillRect(x, y, 6, 6); }
    const text = (s, x, y, size, col, align = 'center') => { X.font = `${size}px ${FONT}`; X.textAlign = align; X.textBaseline = 'alphabetic'; X.fillStyle = PAL.ink; X.fillText(s, x + size / 16, y + size / 16); X.fillStyle = col; X.fillText(s, x, y); };
    text('SOFTEVO', W / 2, 110, 48, PAL.t3);
    text(isEn ? 'a creature born from the name' : 'この名前から生まれた生き物', W / 2, 200, 40, PAL.n7);
    let fs = 150; X.font = `${fs}px ${FONT}`; while (X.measureText(c.name).width > W - 120 && fs > 60) { fs -= 6; X.font = `${fs}px ${FONT}`; }
    text(c.name, W / 2, 360, fs, PAL.g2);
    // 生き物: いちばん進んだ脳で 6 秒走ったところ (ドットの絵: 小さく描いて 3 倍に)
    const cr = new Creature(c.bp, this.layout, b.g, ENV);
    let n0 = -Infinity; for (let i = 0; i < cr.n; i++) n0 = Math.max(n0, cr.x[i]); // スタートの鼻先 (地面の目盛りの 0 m)
    for (let k = 0; k < 6 * FPS; k++) cr.step();
    let x0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < cr.n; i++) { x0 = Math.min(x0, cr.x[i]); x1 = Math.max(x1, cr.x[i]); y1 = Math.max(y1, cr.y[i]); }
    const lw = 360, lh = 200, lo = document.createElement('canvas'); lo.width = lw; lo.height = lh;
    const L = lo.getContext('2d'); L.imageSmoothingEnabled = false;
    // 生き物は横幅の4割ほど・地面は下から3割の高さ (動画の画角に近く)
    const cam = new Camera(); cam.zoom = Math.min(lw * 0.4 / Math.max(60, x1 - x0), lh * 0.5 / Math.max(40, y1)); cam.x = (x0 + x1) / 2; cam.y = lh * 0.22 / cam.zoom;
    drawWorld(L, cam, lw, lh, 'flat', { startX: n0 });
    L.save(); cam.apply(L, lw, lh); drawCreature(L, cr, { tint: HUE }); L.restore();
    X.fillStyle = PAL.ink; X.fillRect(0, 420, W, lh * 3 + 12);
    X.drawImage(lo, 0, 426, W, lh * 3);
    text(isEn ? `walks ${fmtM(b.dist)} in 12 s` : `12秒で ${fmtM(b.dist)} 歩く`, W / 2, 1110, 72, PAL.white);
    text(isEn ? `after ${b.gen} generations of evolution` : `進化 ${b.gen} 世代目`, W / 2, 1170, 36, PAL.n6);
    X.fillStyle = PAL.t3; X.fillRect(0, 1210, W, 140);
    X.font = `40px ${FONT}`; X.textAlign = 'center'; X.fillStyle = PAL.ink;
    X.fillText(isEn ? 'What does YOUR name become?' : 'あなたの名前は何になる？', W / 2, 1262);
    X.font = `56px ${FONT}`; X.fillText('softevo.app', W / 2, 1326);
    const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
    return new File([blob], `softevo-${c.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.png`, { type: 'image/png' });
  }
}
function download(file) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
