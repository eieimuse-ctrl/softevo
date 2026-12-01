/* =====================================================================
   SoftEvo — challenge.js
   🏁 挑戦「Beat #NNN」: 動画の生物が対戦相手。リンク ?challenge=004 で、その生物が旗へ走る画面が直接開く
   ---------------------------------------------------------------------
   ・挑戦のデータは静的ファイル challenges/epNNN.json (動画の生物の体・進化の種・記録・脳)。
     公開時刻 (release) より前はゲームに出さない
   ・プレイヤーは、その体を改造するか自分で設計して、同じ条件 (同じ旗・12秒・同じ進化の設定) で進化させて挑む
   ・ランキングは2つ: ⚡ 速さ (旗までのタイム。届かなければ距離) / 🧬 世代数 (はじめて旗に届いた世代が少ないほど上)
     各ボードの最初の1件は動画の生物自身の記録 (静的ファイルなので荒らされても消えない)
   ・記録は Firebase の公開ノード (softevo9/v1/challenges/NNN/entries) に置く。だれでも書けるので:
       数字は届いた値を使わず、この端末で走らせ直して決める
       世代数は blueprint + 進化の種 から進化をやり直して確かめる (上位から裏で。合わなければ隠す)
   ===================================================================== */
import { brainLayout, Creature, FPS, TERRAINS } from './sim.js';
import { Theater } from './theater.js';
import { drawThumb } from './world.js';
import * as online from './online.js';
import * as store from './store.js';
import { $, $$, el, toast, confirmDialog } from './ui.js';
import { track } from './track.js';
import { tr, isEn, genLabel } from './i18n.js';
import {
  RULES, SNS, SNS_NAME, ID_RE, envOf, runToFlag, measureEntry, officialEntry, matchesVideo, rankBoards,
  matchesReplay, parseChallenge, normUser, userOK, checkEntry, onePerOwner, recordKey, entryPrint, f32ToB64, b64ToF32, fasterThan,
} from './challenge-core.js';

const BASE = new URL('../challenges/', import.meta.url).href; // index.html の隣の challenges/
const VERIFY_MAX_GEN = RULES.maxGen; // 記録はすべてこの長さ以内なので、どれでもこの画面で確かめられる
const VERIFY_TOP = 3;        // 各ボードの上位何件を確かめるか

// ─── 挑戦のファイル ───
let indexP = null;
/** 挑戦の一覧 (公開前のものも入っている。表示するかは isOpen で) */
export function loadIndex(force = false) {
  if (!indexP || force) {
    indexP = fetch(BASE + 'index.json', { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(d => (d.list || []).filter(c => c && ID_RE.test(c.id)))
      .catch(e => { indexP = null; throw e; });
  }
  return indexP;
}
const files = new Map();
export function loadChallenge(id) {
  if (!files.has(id)) {
    files.set(id, fetch(`${BASE}ep${id}.json`, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(parseChallenge)
      .catch(e => { files.delete(id); throw e; }));
  }
  return files.get(id);
}
export const isOpen = (c, now = Date.now()) => Date.parse(c.release) <= now;
/** ?challenge= の値 → 挑戦の ID。'5' '005' 'latest' */
export function resolveId(q, list) {
  if (q === 'latest' || q === 'today' || q === '' || q === true) {
    const open = list.filter(c => isOpen(c)).sort((a, b) => b.ep - a.ep);
    return open.length ? open[0].id : null;
  }
  const n = parseInt(String(q), 10);
  return Number.isFinite(n) && n > 0 && n < 1000 ? String(n).padStart(3, '0') : null;
}

// ─── 表示の部品 ───
const fmtT = s => `${s.toFixed(2)} s`;
const fmtM = cm => `${(Math.max(0, cm) / 100).toFixed(1)} m`;
const fmtRec = r => (r.cross != null ? fmtT(r.cross) : tr(`届かず ${fmtM(r.dist)}`, `${fmtM(r.dist)} · no flag`));
const whenJST = iso => `${new Date(iso).toLocaleString(isEn ? 'en-US' : 'ja-JP', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' })} JST`;
const nose = u => { let m = -Infinity; for (let i = 0; i < u.n; i++) m = Math.max(m, u.x[i]); return m - u.nose0; };
const tagOf = ch => `#${ch.id}`;
/** その回の地形 (挑戦は動画と同じ地形で走る。平地以外の回もある: #009 は階段) */
const terrainOf = c => { const t = c && ((c.settings && c.settings.terrain) || c.terrain); return TERRAINS[t] ? t : 'flat'; }; // 一覧 (index.json) は terrain だけ持つ
const terrainName = c => TERRAINS[terrainOf(c)].name;
/** 回の一言: 日本語の画面では subJa (なければ出さない。英語のまま混ぜない) */
const subOf = c => tr(c.subJa || '', c.sub || '');
/** 記録の中身の指紋 (検証の結果を覚えておく鍵・同じ記録の重複を外す) */
const entryKey = recordKey;
const firstLabel = gen => tr(`初到達 ${genLabel(gen)}`, `1st flag: gen ${gen}`);
/** 鼻先のスタート位置 (体で決まる。脳には関係しない) */
export function noseStart(bp, L, g, env) {
  const c = new Creature(bp, L, g, env);
  let m = -Infinity; for (let i = 0; i < c.n; i++) m = Math.max(m, c.x[i]);
  return m;
}

// ─── 端末に覚えておくもの ───
const VKEY = 'softevo9/ch-verify', HANDLE = 'softevo9/ch-handle';
// 最後に送った登録 (挑戦ごと): { [NNN]: { runId, best, first, fp, at } }。fp = 登録の指紋 (変わっていなければ書かない)
const REG = 'softevo9/ch-reg';
// 以前の版の送信の記録 ({ [runId]: { id } })。その id の記録は古い形 (同じ端末から何件も) なので、見つけたら消す
const SENT = 'softevo9/ch-sent';
const jget = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 容量不足でも遊べる */ } };

/** 自分の挑戦 (マイ生物のうち、この挑戦のもの) */
export function attemptsOf(id) {
  return store.listRuns().filter(m => m.ch === id);
}
/** 保存した挑戦の記録 (base64) → 使える形に */
export function attemptRecord(d, which) {
  const r = d && d.challenge && d.challenge[which];
  return r ? { gen: r.gen, cross: r.cross, dist: r.dist, g: b64ToF32(r.g) } : null;
}

export class ChallengeUI {
  /**
   * hooks: { home(), remix(ch), design(ch), random(ch), resume(runId), backToLab(), labRunId() }
   */
  constructor(hooks) {
    this.hooks = hooks;
    this.ch = null; this.meta = null; this.tab = 'speed';
    this.entries = null; this.official = null; this.error = null; this.hidden = 0;
    this.raw = []; this.mine = null; this.boardState = 'loading'; this.loadSeq = 0;
    this.vcache = jget(VKEY, {});
    this.vstate = new Map();
    this.worker = null; this.job = null;
    this.view = null; this.result = null;
    this.theater = new Theater($('#ch-canvas'), { onFinish: () => this.onFinish(), wheel: false });
    $('#ch-home').addEventListener('click', () => hooks.home());
    $('#ch-refresh').addEventListener('click', () => this.loadBoard());
    $('#ch-back-lab').addEventListener('click', () => hooks.backToLab());
    $$('#ch-tabs button').forEach(b => b.addEventListener('click', () => { this.tab = b.dataset.tab; this.renderBoard(); }));
  }

  // ─── 開く ───
  async open(q, opts = {}) {
    this.opts = opts;
    this.stopVerify();
    this.ch = null; this.entries = null; this.result = null; this.mine = null; this.raw = []; this.boardState = 'loading';
    $('#ch-title').textContent = tr('🏁 挑戦', '🏁 Challenge');
    $('#ch-sub').textContent = '';
    $('#ch-back-lab').classList.toggle('hidden', !opts.fromLab);
    $('#ch-banner').classList.add('hidden');
    $('#ch-info').innerHTML = `<p class="empty">${tr('読み込み中…', 'Loading…')}</p>`;
    $('#ch-board').innerHTML = '';
    $('#ch-controls').innerHTML = '';
    let list;
    try { list = await loadIndex(); } catch (e) { return this.renderMissing(null, [], tr('挑戦の一覧を読み込めませんでした。電波の良いところで開き直してください。', "Couldn't load the challenges. Try again with a better connection.")); }
    const id = resolveId(q, list), meta = list.find(c => c.id === id);
    if (!meta) return this.renderMissing(id, list);
    if (!isOpen(meta)) return this.renderMissing(id, list, null, meta);
    let ch;
    try { ch = await loadChallenge(id); } catch (e) { return this.renderMissing(id, list, tr('この挑戦を読み込めませんでした。', "Couldn't load this challenge.")); }
    this.ch = ch; this.meta = meta;
    this.setURL(id);
    $('#ch-title').textContent = tr(`🏁 ${tagOf(ch)} に挑め`, `🏁 Beat ${tagOf(ch)}`);
    const onT = terrainOf(ch) === 'flat' ? '' : tr(`${terrainName(ch)}・`, `${terrainName(ch)} · `);
    $('#ch-sub').textContent = tr(`${onT}${ch.goal} m の旗まで・12秒・同じ進化の条件`, `${onT}${ch.goal} m flag · 12 s · same evolution rules`);
    this.renderControls();
    this.renderInfo();
    this.playOfficial(ch.record.gen);
    this.loadBoard();
    if (opts.race) this.raceWith(null, opts.race);
    if (opts.send) this.sendDialog(opts.send);
  }

  setURL(id) {
    try {
      const u = new URL(location.href);
      u.searchParams.set('challenge', id);
      u.searchParams.delete('go');
      history.replaceState(null, '', u.pathname + u.search);
    } catch { /* ignore */ }
  }
  clearURL() {
    try {
      const u = new URL(location.href);
      if (!u.searchParams.has('challenge')) return;
      u.searchParams.delete('challenge');
      history.replaceState(null, '', u.pathname + (u.search || ''));
    } catch { /* ignore */ }
  }

  enter() { /* 画面に入った (open が描く) */ }
  leave() { this.stopVerify(); this.theater.main = null; this.clearURL(); }
  frame(dt) {
    if (!this.ch || !this.theater.main) return;
    try {
      this.theater.update(dt);
      this.theater.render();
    } catch (e) {
      // 再生できなかったら止めて知らせる (黙って固まらない)。動画の生物の走りに戻せる
      console.error('[softevo] challenge playback', e);
      this.theater.main = null; this.view = null;
      const b = $('#ch-banner');
      b.innerHTML = '';
      b.append(el('b', {}, tr('⚠ 再生できませんでした', "⚠ Couldn't play this")), el('small', {}, String(e && e.message || e)),
        el('div', { class: 'ch-banner-btns' }, el('button', { class: 'btn ghost small', onclick: () => this.playOfficial(this.ch.record.gen) }, tr('✕ とじる', '✕ Close'))));
      b.classList.remove('hidden');
    }
  }

  /** 見つからない・まだ公開前 */
  renderMissing(id, list, msg, meta) {
    this.ch = null; this.theater.main = null;
    this.theater.render(); // 空の舞台
    const info = $('#ch-info');
    info.innerHTML = '';
    if (meta) info.append(el('div', { class: 'ch-soon' },
      el('h3', {}, tr(`⏳ ${tagOf(meta)} はまだ公開前です`, `⏳ ${tagOf(meta)} isn't out yet`)),
      el('p', {}, tr(`${whenJST(meta.release)} に、動画と一緒に公開されます。`, `It opens with the video at ${whenJST(meta.release)}.`))));
    else info.append(el('div', { class: 'ch-soon' }, el('h3', {}, msg || tr(`挑戦 ${id ? `#${id} ` : ''}が見つかりません`, `Challenge ${id ? `#${id} ` : ''}not found`))));
    const open = list.filter(c => isOpen(c)).sort((a, b) => b.ep - a.ep);
    if (open.length) {
      info.append(el('p', { class: 'dim' }, tr('いま挑戦できる生物:', 'You can take on these now:')));
      const grid = el('div', { class: 'ch-grid' });
      for (const c of open) grid.append(challengeCard(c, () => this.open(c.id, {})));
      info.append(grid);
    }
  }
  // ─── 動画の生物を走らせる (世代を選べる) ───
  renderControls() {
    const ch = this.ch, box = $('#ch-controls');
    box.innerHTML = '';
    const seg = el('div', { class: 'seg small', id: 'ch-gens' });
    const add = (key, label) => {
      if (!ch.genomes[key]) return;
      seg.append(el('button', { 'data-g': key, onclick: () => this.playOfficial(key) }, label));
    };
    add('f0', genLabel(0));
    if (ch.nearMiss) add(String(ch.nearMiss.gen), tr(`${genLabel(ch.nearMiss.gen)} (あと${ch.nearMiss.gapText})`, `${genLabel(ch.nearMiss.gen)} (${ch.nearMiss.gapText} short)`));
    add(String(ch.record.gen), genLabel(ch.record.gen));
    box.append(seg, el('button', { class: 'tool small', title: tr('最初から再生', 'Replay from the start'), onclick: () => this.replay() }, '↺'));
  }
  playOfficial(key) {
    const ch = this.ch;
    key = String(key);
    const g = ch.genomes[key];
    if (!g) return;
    $$('#ch-gens button').forEach(b => b.classList.toggle('active', b.dataset.g === key));
    const L = brainLayout(ch.blueprint, ch.settings), env = envOf(ch.settings), flag = ch.goal * 100;
    const r = runToFlag(ch.blueprint, L, g, env, flag);
    const gen = key === 'f0' ? 0 : +key;
    this.view = { kind: 'official', key, r };
    $('#ch-banner').classList.add('hidden');
    this.theater.setRun(ch.blueprint, L);
    this.theater.play({
      kind: 'single', genome: g, env, ghosts: [],
      record: { x: noseStart(ch.blueprint, L, g, env) + flag, label: `${ch.goal} m` },
      score: u => this.scoreText(u, r, flag, tr(`${tagOf(ch)} ${genLabel(gen)}`, `${tagOf(ch)} gen ${gen}`)),
    });
  }
  scoreText(u, r, flag, who) {
    const t = u.t / FPS;
    if (r.cross != null && t >= r.cross) return `${who} · 🏁 ${fmtT(r.cross)}`;
    return `${who} · ${fmtM(nose(u))}`; // 時間は上の「残り」に
  }
  replay() {
    if (!this.view) return;
    if (this.view.kind === 'race') this.raceWith(this.view.opp, this.view.mineId);
    else this.playOfficial(this.view.key);
  }
  onFinish() {
    const v = this.view;
    if (!v) return;
    if (v.kind === 'race') { this.showRaceResult(); return; }
    this.playOfficial(v.key); // 動画の生物はくり返し走る
  }

  // ─── 情報と操作 ───
  renderInfo() {
    const ch = this.ch, info = $('#ch-info');
    info.innerHTML = '';
    const rec = el('div', { class: 'ch-record' },
      el('span', { class: 'ch-rec-main' }, tr(`🎬 動画では ${genLabel(ch.record.gen)} が ${ch.goal} m の旗まで ${fmtT(ch.record.cross)}`, `🎬 In the video, gen ${ch.record.gen} reached the ${ch.goal} m flag in ${fmtT(ch.record.cross)}`)),
      el('small', {}, tr(`12秒で ${ch.record.dist.toFixed(1)} m`, `${ch.record.dist.toFixed(1)} m in 12 s`) + (subOf(ch) ? ` · ${subOf(ch)}` : '')));
    const acts = el('div', { class: 'ch-actions' },
      el('button', { class: 'btn primary', onclick: () => this.hooks.remix(ch) }, tr('🔧 この体を改造', '🔧 Remix this body')),
      el('button', { class: 'btn ghost', onclick: () => this.hooks.design(ch) }, tr('✏ 自分で設計', '✏ Design your own')),
      el('button', { class: 'btn ghost', onclick: () => this.hooks.random(ch) }, tr('🎲 おまかせ', '🎲 Random body')),
      // 気軽に: あなたの名前・マイ生物で、まず1回走らせてみる (勝負の画面へ)
      el('button', { class: 'btn gold ch-quick', onclick: () => this.hooks.quickRace({ kind: 'video', id: ch.id, name: ch.name || '' }) }, tr('🏁 まずは勝負してみる (あなたの名前・マイ生物で)', '🏁 Just race it (your name or a creature)')));
    const rules = el('p', { class: 'ch-rules dim' }, tr(
      `決まり: 旗は ${ch.goal} m・12秒・${terrainName(ch)}・進化の設定は動画と同じ (48体)。体は 2m×2m の中に。記録は第${RULES.maxGen}世代まで。ランキングは速さと、旗に届くまでの世代数の2つ。`,
      `Rules: ${ch.goal} m flag · 12 s · ${terrainOf(ch) === 'flat' ? 'flat ground' : terrainName(ch).toLowerCase()} · same evolution settings as the video (48 per generation). Body must fit in 2 m × 2 m. Records count up to gen ${RULES.maxGen}. Two rankings: speed, and how few generations it took to reach the flag.`));
    info.append(rec, acts, rules);
    const mine = attemptsOf(ch.id);
    if (mine.length) {
      const box = el('div', { class: 'ch-mine' }, el('h4', {}, tr('あなたの挑戦', 'Your attempts')),
        el('p', { class: 'ch-mine-note' }, tr(
          '⚡ はいちばん速い世代の記録、🧬 は旗に初めて届いた世代 (初到達)。最少GENのランキングは初到達の世代で並びます。ランキングに載るのは最後に送った1件だけです。',
          '⚡ is your fastest generation; 🧬 is the first generation that reached the flag. The Fewest-gens board ranks by that first generation. Only the record you sent last is on the ranking.')));
      const reg = this.registeredRun(mine);
      for (const m of mine.slice(0, 4)) {
        const beat = m.chBest && m.chBest.cross != null && m.chBest.cross < ch.record.cross;
        let regText = null;
        if (reg && reg.runId === m.id) {
          // ランキングの行と同じ状態を出す (掲載されているか・検証の結果)
          const same = m.chBest && m.chBest.gen === reg.best && (m.chFirst ? m.chFirst.gen : null) === reg.first;
          const st = this.boardState === 'ok' && this.mine ? this.status(this.mine) : null;
          const stText = st ? ({ ok: tr('✓ 検証済み', '✓ verified'), run: tr('検証中…', 'checking…'), wait: tr('未検証', 'not checked yet'), bad: tr('✗ 検証で合わない', '✗ failed verification'), skip: tr('未検証', 'not checked') }[st] || '') : '';
          regText = `${tr('📤 ランキングに掲載中', '📤 Listed on the ranking')}${stText ? ` · ${stText}` : ''}`
            + (same ? '' : tr(' (その後の新しい記録あり。送ると置き換え)', ' (newer record since — send to replace)'));
        }
        box.append(el('div', { class: `ch-att${beat ? ' beat' : ''}` },
          el('div', { class: 'ch-att-main' },
            el('b', {}, m.name),
            el('small', {}, m.chBest ? `⚡ ${fmtRec(m.chBest)} (${genLabel(m.chBest.gen)})${m.chFirst ? ` · 🧬 ${firstLabel(m.chFirst.gen)}` : ''}` : tr('まだ記録なし', 'no record yet')),
            beat ? el('small', { class: 'ch-beat' }, tr(`✓ ${tagOf(ch)} に勝った`, `✓ beat ${tagOf(ch)}`)) : null,
            regText ? el('small', { class: 'ch-reg' }, regText) : null),
          el('div', { class: 'ch-att-btns' },
            el('button', { class: 'btn ghost small', onclick: () => this.hooks.resume(m.id) }, tr('▶ 続き', '▶ Continue')),
            m.chBest ? el('button', { class: 'btn ghost small', onclick: () => this.raceWith(null, m.id) }, tr('🏁 勝負', '🏁 Race')) : null,
            m.chBest ? el('button', { class: 'btn gold small', onclick: () => this.sendDialog(m.id) }, tr('📤 送る', '📤 Send')) : null)));
      }
      info.append(box);
    }
  }

  /**
   * ランキングに載っている自分の登録が、どの挑戦 (run) のものか: { runId, best, first } か null。
   * ランキングを読めたらその中身 (this.mine) を正とし、読めないとき (オフラインなど) は最後に送った記録で
   */
  registeredRun(mine) {
    const reg = jget(REG, {})[this.ch.id] || null;
    if (this.boardState !== 'ok') return reg;
    const e = this.mine;
    if (!e) return null; // ランキングに自分の登録がない (消した・消された)
    let runId = reg && reg.fp === entryPrint(e) ? reg.runId : null;
    if (!runId) { // 最後に送った記録が手元にない (以前の版で送ったなど) → 進化の種で探す (挑戦ごとにちがう乱数)
      const m = mine.find(m => { const d = store.loadRun(m.id); return d && d.challenge && d.challenge.seed === e.seed; });
      runId = m ? m.id : null;
    }
    return runId ? { runId, best: e.best.gen, first: e.first ? e.first.gen : null } : null;
  }

  // ─── ランキング ───
  async loadBoard() {
    const ch = this.ch;
    if (!ch) return;
    // 読み込みが重なったら (送信の直後・更新ボタンの連打など) 新しい方だけを使う。
    // 古い方は途中でやめ、自分の配列にしか足さない (同じ行が2回並ばない)
    const seq = ++this.loadSeq;
    const stale = () => seq !== this.loadSeq || this.ch !== ch;
    this.stopVerify();
    this.error = null;
    const off = measureEntry(ch, officialEntry(ch));
    off.videoOK = matchesVideo(ch, off);
    this.official = off;
    const entries = [off];
    this.entries = entries; this.boardState = 'loading';
    this.renderBoard(true);
    let list = [];
    try { list = await online.fetchEntries(ch); } catch (e) { this.error = e; }
    if (stale()) return;
    this.boardState = this.error ? 'error' : 'ok';
    this.raw = list;
    // 1つの端末 (ownerId) から1件 (最新の登録)。そのうえで、同じ記録 (体・種・脳が同じ) を別の人が送っていたら先の方
    const me = online.profile().id;
    const owners = onePerOwner(list);
    this.mine = owners.find(e => e.ownerId === me) || null;
    const seen = new Set(), keep = [];
    for (const e of owners.sort((a, b) => a.created - b.created)) { const k = entryKey(e); if (seen.has(k)) continue; seen.add(k); e.key = k; keep.push(e); }
    this.cleanupLegacy(ch, list);
    // 走らせ直して測る (少しずつ。画面を止めない)
    for (let i = 0; i < keep.length; i += 4) {
      for (const e of keep.slice(i, i + 4)) { measureEntry(ch, e); entries.push(e); }
      await new Promise(r => setTimeout(r, 0));
      if (stale()) return;
    }
    this.renderBoard();
    this.renderInfo(); // 「あなたの挑戦」の登録の印を、ランキングの中身に合わせる
    this.startVerify();
  }
  /**
   * 以前の版は送るたびに新しい ID で追加していた。端末のIDの鍵に今の登録があるなら、
   * 同じ端末の古い記録 (別の ID) は要らないので消す (自分の ownerId のものだけ)
   */
  cleanupLegacy(ch, list) {
    const me = online.profile().id, key = online.myEntryKey();
    if (!key || !list.some(e => e.id === key)) return;
    const ids = new Set(list.filter(e => e.ownerId === me && e.id !== key).map(e => e.id));
    const sent = jget(SENT, {}), runs = new Set(attemptsOf(ch.id).map(m => m.id));
    let touched = false;
    for (const [runId, s] of Object.entries(sent)) {
      if (!runs.has(runId)) continue;
      if (s && typeof s.id === 'string' && s.id !== key) ids.add(s.id);
      delete sent[runId]; touched = true;
    }
    if (touched) jset(SENT, sent);
    for (const id of ids) online.deleteEntry(ch.id, id).catch(() => { /* 次に開いたときにまた消す */ });
  }

  boards() {
    const ok = this.entries.filter(e => e.official || this.status(e) !== 'bad');
    this.hidden = this.entries.length - ok.length;
    return rankBoards(ok);
  }
  status(e) {
    if (e.official) return 'video';
    const v = this.vcache[e.key];
    if (v) return v;
    return this.vstate.get(e.key) || 'wait';
  }

  renderBoard(loading = false) {
    const ch = this.ch, box = $('#ch-board');
    if (!ch || !this.entries) return;
    $$('#ch-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === this.tab));
    // ボードの並べ方を見出しのすぐ下に (最少GEN は「初到達の世代」で並ぶので、送った世代と違って見える)
    $('#ch-rule').textContent = this.tab === 'gen'
      ? tr('🧬 旗に初めて届いた世代 (初到達の世代) が少ない順に並びます。送った後に進化を続けても、この世代は変わりません。いちばん速いタイムを出した世代とは別です。',
        '🧬 Ranked by the first generation that reached the flag. Evolving longer never changes it, and it is usually earlier than the generation of your fastest time.')
      : tr('⚡ 旗に届くまでのタイムが速い順に並びます (届いていない記録は12秒で進んだ距離の順)。「第N世代」は、そのタイムを出した世代です。',
        '⚡ Ranked by time to the flag (records that never reached it rank by distance in 12 s). "Gen N" is the generation that set the time.');
    const B = this.boards(), list = this.tab === 'gen' ? B.gen : B.speed;
    const me = online.profile().id;
    box.innerHTML = '';
    list.slice(0, 30).forEach((e, i) => {
      const r = this.tab === 'gen' ? e.first : e.best;
      const cv = el('canvas', { class: 'ch-thumb' });
      const st = this.status(e);
      const who = e.official
        ? tr(`🎬 ${tagOf(ch)} (動画)`, `🎬 ${tagOf(ch)} (video)`)
        : e.user ? `@${e.user}${e.sns ? ` · ${SNS_NAME[e.sns]}` : ''}` : tr('名無し', 'anonymous');
      const stText = {
        video: e.videoOK ? tr('✓ 動画と同じ', '✓ same as the video') : tr('⚠ この端末では動画と違う', '⚠ differs from the video here'),
        ok: tr('✓ 検証済み', '✓ verified'), run: tr('検証中…', 'checking…'), wait: tr('未検証', 'not checked yet'),
        skip: tr('長すぎて未検証', 'too long to check here'),
      }[st] || '';
      const isMine = !e.official && !!e.ownerId && e.ownerId === me;
      const main = this.tab === 'gen' ? firstLabel(r.gen) : fmtRec(r);
      const sub = this.tab === 'gen'
        ? tr(`最速 ${fmtRec(e.best)} は${genLabel(e.best.gen)}`, `fastest ${fmtRec(e.best)} at gen ${e.best.gen}`)
        : `${genLabel(r.gen)} · ${fmtM(r.dist)}`;
      box.append(el('div', { class: `ch-row${e.official ? ' official' : ''}${isMine ? ' mine' : ''}` },
        el('span', { class: 'ch-rank' }, `${i + 1}`), cv,
        el('div', { class: 'ch-row-main' }, el('b', {}, main), el('small', {}, sub)),
        el('div', { class: 'ch-row-who' }, el('span', {}, who), el('small', { class: `st-${st}${st === 'video' && !e.videoOK ? ' warn' : ''}` }, stText)),
        el('div', { class: 'ch-row-btns' },
          el('button', { class: 'btn ghost small', onclick: () => this.raceWith(e) }, tr('🏁 勝負', '🏁 Race')),
          isMine ? el('button', { class: 'btn ghost small ch-del', onclick: () => this.deleteMine() }, tr('🗑 消す', '🗑 Remove')) : null)));
      requestAnimationFrame(() => drawThumb(cv, e.bp));
    });
    const notes = [];
    if (loading) notes.push(tr('ランキングを読み込み中…', 'Loading the ranking…'));
    if (this.error) notes.push(this.error.kind === 'network' ? tr('📡 オフラインです。動画の生物の記録だけを表示しています。', "📡 You're offline. Showing only the video creature's record.") : tr(`🔒 ランキングを読み込めません (${this.error.message})。動画の生物の記録だけを表示しています。`, `🔒 Couldn't load the ranking (${this.error.message}). Showing only the video creature's record.`));
    if (this.hidden) notes.push(tr(`検証で合わなかった記録 ${this.hidden} 件は表示していません。`, `${this.hidden} record(s) failed verification and are hidden.`));
    notes.push(tr('タイムと距離はすべて、この端末で走らせ直して測っています。✓ の記録は、体と進化の種から進化をやり直して、同じ世代で同じ脳になることを確かめています。',
      'Every time and distance here was re-run on this device. Records marked ✓ were re-evolved from their body and seed, and produced the same brain at the same generation.'));
    $('#ch-note').innerHTML = '';
    for (const n of notes) $('#ch-note').append(el('p', {}, n));
  }

  // ─── 世代数の検証 (裏で進化をやり直す) ───
  startVerify() {
    if (!this.ch || this.job) return;
    const B = this.boards();
    const me = online.profile().id;
    const pick = [...B.gen.slice(0, VERIFY_TOP + 1), ...B.speed.slice(0, VERIFY_TOP + 1), ...this.entries.filter(e => e.ownerId && e.ownerId === me)];
    const todo = [];
    for (const e of pick) {
      if (e.official || this.vcache[e.key] || this.vstate.get(e.key) === 'skip' || todo.includes(e)) continue;
      if (Math.max(e.best.gen, e.first ? e.first.gen : 0) > VERIFY_MAX_GEN) { this.vstate.set(e.key, 'skip'); continue; }
      todo.push(e);
    }
    if (!todo.length) { this.renderBoard(); return; }
    todo.sort((a, b) => a.best.gen - b.best.gen); // 軽いものから
    const e = todo[0], ch = this.ch;
    this.vstate.set(e.key, 'run');
    this.renderBoard();
    if (e === this.mine) this.renderInfo();
    if (!this.worker) {
      this.worker = new Worker(new URL('./verify-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ev => this.onVerify(ev.data);
      this.worker.onerror = () => { this.stopVerify(); };
    }
    this.job = { e, ch, id: Math.random().toString(36).slice(2) };
    this.worker.postMessage({ job: this.job.id, bp: e.bp, settings: ch.settings, seed: e.seed, gens: [e.best.gen, ...(e.first ? [e.first.gen] : [])] });
  }
  onVerify(m) {
    const j = this.job;
    if (!j || m.job !== j.id) return;
    if (m.type === 'progress') return;
    this.job = null;
    if (m.type === 'done') {
      const ok = matchesReplay(j.e, m.genomes);
      this.vcache[j.e.key] = ok ? 'ok' : 'bad';
      const keys = Object.keys(this.vcache);
      if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete this.vcache[k];
      jset(VKEY, this.vcache);
    } else this.vstate.set(j.e.key, 'skip');
    if (this.ch === j.ch) { this.renderBoard(); if (j.e === this.mine) this.renderInfo(); this.startVerify(); }
  }
  stopVerify() {
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    if (this.job) { this.vstate.delete(this.job.e.key); this.job = null; }
  }

  // ─── 勝負 (レース) ───
  /** opp: ランキングの記録 (なければ動画の生物)。mineId: 自分の挑戦 (なければいちばん速い挑戦) */
  raceWith(opp, mineId) {
    const ch = this.ch;
    if (!ch) return;
    opp = opp || this.official || measureEntry(ch, officialEntry(ch));
    const mine = this.mineFor(mineId);
    if (!mine && opp.official) { this.playOfficial(ch.record.gen); toast(tr('まず進化させて、自分の生物をつくろう', 'Evolve a creature of your own first')); return; }
    const env = envOf(ch.settings), flag = ch.goal * 100;
    const lane = (bp, g, gen, label, hue) => {
      const L = brainLayout(bp, ch.settings), r = runToFlag(bp, L, g, env, flag);
      return { lane: { bp, layout: L, genome: g, env, label, hue, flagCm: flag, flagLabel: `${ch.goal} m`, score: u => (r.cross != null && u.t / FPS >= r.cross ? `🏁 ${fmtT(r.cross)}` : `${fmtM(nose(u))} · ${(u.t / FPS).toFixed(1)} s`) }, r };
    };
    const oppName = opp.official ? tr(`${tagOf(ch)} (動画)`, `${tagOf(ch)} (video)`) : opp.user ? `@${opp.user}` : tr('名無し', 'anonymous');
    const B = lane(opp.bp, opp.best.g, opp.best.gen, `${oppName} · ${genLabel(opp.best.gen)}`, 330);
    const lanes = [], res = { opp: B.r, oppName };
    if (mine) { const A = lane(mine.bp, mine.rec.g, mine.rec.gen, `${tr('あなた', 'You')} · ${genLabel(mine.rec.gen)}`, 160); lanes.push(A.lane); res.mine = A.r; }
    lanes.push(B.lane);
    this.view = { kind: 'race', opp, mineId: mine ? mine.id : null };
    this.result = res;
    $('#ch-banner').classList.add('hidden');
    $$('#ch-gens button').forEach(b => b.classList.remove('active'));
    // 劇場の主役 (脳の記録・カメラの基準) は setRun に渡したレーン0 にそろえる。
    // 以前は最後のレーン (相手) が主役になり、相手の脳の方が大きいと (体の節点・筋肉の数が違う) 1歩目で例外になって固まった
    this.theater.setRun(lanes[0].bp, lanes[0].layout);
    this.theater.play({ kind: 'lanes', lanes, map: true, main: 0 });
    $('#ch-stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  mineFor(id) {
    let metas = attemptsOf(this.ch.id);
    if (id) metas = metas.filter(m => m.id === id);
    let best = null;
    for (const m of metas) {
      const d = store.loadRun(m.id), rec = attemptRecord(d, 'best');
      if (rec && (!best || fasterThan(rec, best.rec))) best = { id: m.id, bp: d.blueprint, rec };
    }
    return best;
  }
  showRaceResult() {
    const r = this.result, b = $('#ch-banner');
    if (!r) return;
    let head, sub = '';
    if (!r.mine) { head = r.opp.cross != null ? `🏁 ${fmtT(r.opp.cross)}` : fmtM(r.opp.dist); sub = r.oppName; }
    else {
      const a = r.mine, o = r.opp;
      if (a.cross != null && o.cross != null) {
        const d = o.cross - a.cross;
        if (Math.abs(d) < 1e-9) head = tr('同着！', 'Dead heat!');
        else head = d > 0 ? tr(`🏁 勝ち！ ${d.toFixed(2)} 秒速い`, `🏁 You win! ${d.toFixed(2)} s faster`) : tr(`負け… ${(-d).toFixed(2)} 秒遅い`, `You lose… ${(-d).toFixed(2)} s slower`);
        sub = `${tr('あなた', 'You')} ${fmtT(a.cross)} / ${r.oppName} ${fmtT(o.cross)}`;
      } else if (a.cross != null) { head = tr('🏁 勝ち！ 相手は旗に届かなかった', '🏁 You win! They never reached the flag'); sub = `${tr('あなた', 'You')} ${fmtT(a.cross)}`; }
      else {
        const short = this.ch.goal * 100 - a.dist;
        head = short <= 30 ? tr(`SO CLOSE… あと ${Math.max(1, Math.round(short))} cm`, `SO CLOSE… ${Math.max(1, Math.round(short))} cm short`) : tr(`まだ旗に届かない (あと ${fmtM(short)})`, `Not there yet: ${fmtM(short)} short`);
        sub = o.cross != null ? `${r.oppName} ${fmtT(o.cross)}` : `${tr('あなた', 'You')} ${fmtM(a.dist)} / ${r.oppName} ${fmtM(o.dist)}`;
      }
    }
    b.innerHTML = '';
    b.append(el('b', {}, head), el('small', {}, sub), el('div', { class: 'ch-banner-btns' },
      el('button', { class: 'btn ghost small', onclick: () => this.replay() }, tr('↺ もう一度', '↺ Again')),
      el('button', { class: 'btn ghost small', onclick: () => this.playOfficial(this.ch.record.gen) }, tr('✕ とじる', '✕ Close'))));
    b.classList.remove('hidden');
  }

  // ─── 記録を送る ───
  // 1つの端末から挑戦ごとに1件 (鍵 = 端末のID に PUT)。送り直すと置き換え、中身が変わっていなければ書き込まない
  sendDialog(runId) {
    const ch = this.ch;
    if (!ch) return;
    const d = store.loadRun(runId);
    const best = attemptRecord(d, 'best'), first = attemptRecord(d, 'first');
    if (!best) return toast(tr('まだ記録がありません。進化させてから送ろう', 'No record yet. Evolve first'));
    const key = online.myEntryKey();
    const prev = jget(HANDLE, { sns: '', user: '' });
    const reg = jget(REG, {})[ch.id] || null; // この端末が最後に送った登録 (サーバーを確かめられないときに比べる)
    const back = el('div', { class: 'modal-back' });
    let closed = false;
    const close = () => { closed = true; back.remove(); };
    const sns = el('select', { class: 'on-input' }, el('option', { value: '' }, tr('— なし —', '— none —')), ...SNS.map(k => el('option', { value: k }, SNS_NAME[k])));
    sns.value = SNS.includes(prev.sns) ? prev.sns : '';
    const user = el('input', { class: 'on-input', maxlength: 40, placeholder: tr('ユーザー名 (任意)', 'username (optional)'), autocapitalize: 'none', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false' });
    user.value = typeof prev.user === 'string' ? prev.user : '';
    const pack = r => r && { gen: r.gen, g: f32ToB64(r.g), cross: r.cross, dist: Math.round(r.dist) };
    const bodyOf = () => ({ ch: ch.id, bp: d.blueprint, seed: d.challenge.seed, best: pack(best), first: pack(first), sns: SNS.includes(sns.value) ? sns.value : '', user: normUser(user.value) });
    // サーバーの自分の登録: 'checking' → 'none' | 'has' (cur) | 'unknown' (読めない)
    let srv = 'checking', cur = null, sending = false;
    const err = el('p', { class: 'ch-send-err' });
    const status = el('p', { class: 'ch-send-status' });
    const ok = el('button', { class: 'btn primary', disabled: true }, tr('送る', 'Send'));
    const judge = () => {
      const b = bodyOf();
      if (!userOK(b.user)) return { block: tr('名前に使えない文字があります。使えるのは文字・数字と . _ - だけです (空白や記号は使えません)。', "The name has characters that can't be used. Use letters, numbers and . _ - only (no spaces or symbols).") };
      const e = key && checkEntry(ch, key, online.entryBody(b));
      if (!e) return { block: tr('この記録は送れません (体か脳が大きすぎます)。', "This record can't be sent (the body or brain is too large).") };
      const fp = entryPrint(e);
      // 以前の版で送った登録 (鍵が端末のIDでない) は、中身が同じでも1件にまとめ直せるように送れる
      const legacy = srv === 'has' && cur.id !== key;
      const curFp = srv === 'has' ? entryPrint(cur) : srv === 'unknown' && reg ? reg.fp : null;
      return { fp, legacy, same: !legacy && curFp === fp };
    };
    const update = () => {
      const j = judge();
      err.textContent = j.block || '';
      ok.disabled = sending || srv === 'checking' || !!j.block || !!j.same;
      ok.textContent = sending ? tr('送信中…', 'Sending…') : srv === 'has' && !j.same ? tr('置き換える', 'Replace') : tr('送る', 'Send');
      status.innerHTML = '';
      if (srv === 'checking') status.append(tr('いまの登録を確かめています…', 'Checking your current entry…'));
      else if (j.same) status.append(el('b', {}, tr('✓ この内容で登録済みです (変更がないので送りません)', '✓ Already on the ranking exactly like this (nothing to send)')));
      else if (srv === 'has') {
        const c = cur, now = `⚡ ${fmtRec(c.best)} (${genLabel(c.best.gen)})${c.first ? ` · 🧬 ${firstLabel(c.first.gen)}` : ''}${c.user ? ` · @${c.user}` : ''}`;
        status.append(tr(`いまの登録: ${now} → この内容に置き換わります`, `Current entry: ${now} → it will be replaced`));
      } else if (srv === 'unknown') status.append(tr('いまの登録を確かめられませんでした (オフライン？)。', "Couldn't check your current entry (offline?)."));
    };
    user.addEventListener('input', update);
    sns.addEventListener('change', update);
    ok.addEventListener('click', async () => {
      const j = judge();
      if (sending || closed || srv === 'checking' || j.block || j.same) return; // 変わっていなければ書き込まない
      sending = true; update();
      const b = bodyOf();
      try {
        await online.putEntry(ch.id, b);
        track('s'); // どのリンクから来た人が送ったか (匿名)
        jset(HANDLE, { sns: b.sns, user: b.user });
        const all = jget(REG, {}); all[ch.id] = { runId, best: best.gen, first: first ? first.gen : null, fp: j.fp, at: Date.now() }; jset(REG, all);
        toast(srv === 'has' ? tr('📤 ランキングの登録を置き換えました', '📤 Your ranking entry was replaced') : tr('📤 ランキングに送りました', '📤 Sent to the ranking'));
        close(); this.loadBoard(); // 以前の版の古い登録は、読み込みのときに消える (cleanupLegacy)
      } catch (e) { toast(e.message); sending = false; update(); }
    });
    back.append(el('div', { class: 'modal' },
      el('h3', {}, tr(`📤 ${tagOf(ch)} のランキングに送る`, `📤 Send to the ${tagOf(ch)} ranking`)),
      el('p', {}, `⚡ ${tr('速さのボード', 'Fastest board')}: ${fmtRec(best)} (${genLabel(best.gen)})`),
      el('p', {}, `🧬 ${tr('最少GENのボード', 'Fewest-gens board')}: ${first ? tr(`${firstLabel(first.gen)} (旗に初めて届いた世代で並びます)`, `${firstLabel(first.gen)} (ranked by the first generation that reached the flag)`) : tr('まだ旗に届いていないので載りません', "not listed (it hasn't reached the flag yet)")}`),
      el('label', { class: 'on-field' }, el('span', {}, 'SNS'), sns),
      el('label', { class: 'on-field' }, el('span', {}, tr('名前', 'Name')), user),
      err, status,
      el('p', { class: 'dim ch-send-note' }, tr(
        'ランキングに載るのは、1つの端末から挑戦ごとに1件だけです。送り直すと前の登録と置き換わります。自分の行の「🗑 消す」で消せます。',
        'Each device has one entry per challenge. Sending again replaces it, and 🗑 Remove on your row deletes it.')),
      el('p', { class: 'dim ch-send-note' }, tr(
        '公開されるもの: SNS とユーザー名 (入れた場合)・体・進化の種・この2つの世代の脳。だれでも走らせ直して記録を確かめられます。ログインはありません。',
        "What becomes public: the SNS and username (if you enter them), your body, the evolution seed and the brains of these two generations, so anyone can re-run and check the record. There's no login.")),
      el('div', { class: 'modal-actions' }, el('button', { class: 'btn ghost', onclick: close }, tr('やめる', 'Cancel')), ok)));
    back.addEventListener('pointerdown', e => { if (e.target === back) close(); });
    document.body.append(back);
    update();
    // サーバーの自分の登録を確かめる。端末のIDの鍵になければ、以前の版で送った登録 (ランキングの自分の行) を「いまの登録」に
    online.fetchMyEntry(ch).then(e => {
      if (closed) return;
      cur = e ? measureEntry(ch, e) : this.ch === ch && this.mine ? this.mine : null;
      srv = cur ? 'has' : 'none';
      update();
    }).catch(() => { if (!closed) { srv = 'unknown'; update(); } });
  }

  /** 自分の登録をランキングから消す (この端末の挑戦はそのまま。あとで送り直せる) */
  async deleteMine() {
    const ch = this.ch;
    if (!ch) return;
    const yes = await confirmDialog(
      tr(`🗑 ${tagOf(ch)} のランキングから消す`, `🗑 Remove from the ${tagOf(ch)} ranking`),
      tr('ランキングから自分の登録を消します。この端末の挑戦 (生物と進化) は残るので、あとで送り直せます。', 'This removes your entry from the ranking. Your attempt stays on this device, so you can send it again later.'),
      tr('消す', 'Remove'), true);
    if (!yes || this.ch !== ch) return;
    // 端末のIDの鍵 + 以前の版で同じ端末から送った記録 (ランキングにあるもの・この端末が覚えている ID)
    const me = online.profile().id, key = online.myEntryKey();
    const ids = new Set((this.raw || []).filter(e => e.ownerId === me).map(e => e.id));
    if (key) ids.add(key);
    const sent = jget(SENT, {}), runs = new Set(attemptsOf(ch.id).map(m => m.id));
    for (const [runId, s] of Object.entries(sent)) if (runs.has(runId)) { if (s && typeof s.id === 'string') ids.add(s.id); delete sent[runId]; }
    try {
      await Promise.all([...ids].map(id => online.deleteEntry(ch.id, id)));
      jset(SENT, sent);
      const all = jget(REG, {}); delete all[ch.id]; jset(REG, all);
      toast(tr('🗑 ランキングから消しました', '🗑 Removed from the ranking'));
    } catch (e) { toast(e.message); }
    if (this.ch === ch) this.loadBoard();
  }
}

/** 挑戦のカード (ホームと一覧) */
export function challengeCard(c, onOpen, beaten) {
  const cv = el('canvas', { class: 'ch-card-thumb' });
  const isNew = Date.now() - Date.parse(c.release) < 36 * 3600 * 1000;
  const card = el('button', { class: `ch-card${beaten ? ' beat' : ''}`, onclick: onOpen },
    cv,
    el('span', { class: 'ch-card-tag' }, `#${c.id}`, isNew ? el('i', { class: 'ch-new' }, 'NEW') : null),
    el('span', { class: 'ch-card-goal' }, (terrainOf(c) === 'flat' ? '' : `${TERRAINS[terrainOf(c)].icon} `) + tr(`${c.goal} m の旗・${fmtT(c.record.cross)}`, `${c.goal} m flag · ${fmtT(c.record.cross)}`)),
    el('span', { class: 'ch-card-sub' }, beaten ? tr('✓ 勝った', '✓ beaten') : subOf(c) || genLabel(c.record.gen)));
  requestAnimationFrame(() => drawThumb(cv, c.blueprint));
  return card;
}
