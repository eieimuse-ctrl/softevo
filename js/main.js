/* =====================================================================
   SoftEvo — main.js
   1本の道: ホーム (今週の Race Day) → 名前 → 育てる (48体の影) → 🏁 エントリー → ランキング → シェア
   ---------------------------------------------------------------------
   ・毎週、ランキングの上位50体が Race Day の動画で走る (締め切りと公開は season.js)
   ・同じ名前なら、だれの端末でも同じ体・同じ進化 (name-core.js)。保存はこの端末の localStorage (softevo/v2)
   ===================================================================== */
import { creatureFromName, nameOK, normName, nameKey } from './name-core.js';
import { $, $$, el, toast, infoDialog, PAL } from './ui.js';
import { tr, isEn, genLabel, rankLabel, applyStaticText, setLang } from './i18n.js';
import { initTrack, track } from './track.js';
import { currentRace, countdown, whenJST, raceTitle, TOP } from './season.js';
import { loadBoard, enter, timeText, rowName, rankFor, gapText } from './board.js';
import { Grow, MAX_GEN } from './grow.js';
import { Lanes } from './lanes.js';
import { makeCard, CARD_FOOT } from './card.js';
import { f32ToB64, b64ToF32, envOf, normUser, userOK, SNS, fasterThan } from './challenge-core.js';
import { fetchMyRaceEntry } from './online.js';
import { raceSettings, measureRacer } from './race-core.js';
import { brainLayout } from './sim.js';
import { drawThumb } from './world.js';
import { randomName } from './store.js';
import { WORLD } from './season.js';

const SHARE_BASE = 'https://eieimuse-ctrl.github.io/softevo/';
const KEY = 'softevo/v2';

// ─── 保存 (この端末だけ) ───
function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch { return {}; } }
const db = Object.assign({ creatures: {}, me: null }, load());
function persist() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { console.warn('[softevo] save', e); } }
function thin(h) { if (h.length <= 240) return h; const k = Math.ceil(h.length / 200); return h.filter((_, i) => i % k === 0 || i === h.length - 1); }
function saveCreature(c, st) {
  db.creatures[c.key] = { name: c.name, gen: st.gen, best: st.best ? { gen: st.best.gen, cross: st.best.cross, dist: st.best.dist, g: f32ToB64(st.best.g) } : null, hist: thin(st.hist || []), at: Date.now() };
  persist();
}
function savedOf(key) {
  const d = db.creatures[key];
  if (!d) return null;
  try { return { gen: d.gen, best: d.best ? { ...d.best, g: b64ToF32(d.best.g) } : null, hist: d.hist || [] }; } catch { return null; }
}

// ─── いまの回とランキング ───
let race = currentRace();
let board = null, mine = null, boardBusy = false;
async function refreshBoard(force = false) {
  if (boardBusy) return;
  boardBusy = true;
  try {
    board = await loadBoard(race, { force });
    const r = board.rows.find(x => x.mine);
    mine = r ? { name: r.name, gen: r.gen, cross: r.cross, dist: r.dist, rank: r.rank } : null;
    if (!r) {
      const e = await fetchMyRaceEntry(race.id, raceSettings(race)).catch(() => null);
      if (e) { const m = measureRacer(race, e.bp, raceSettings(race), e.best.g); mine = { name: e.name, gen: e.best.gen, cross: m.cross, dist: m.dist, rank: null }; }
    }
  } catch (e) { console.warn('[softevo] board', e); }
  boardBusy = false;
  renderHome(); renderBoard(); if (grow.active) grow.renderEntry();
}

// ─── 画面 ───
let screen = 'home';
function show(name) {
  if (screen === 'grow' && name !== 'grow') grow.close();
  screen = name;
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === `screen-${name}`));
  document.body.dataset.screen = name;
  window.scrollTo(0, 0);
}
function setURL(q) { try { history.replaceState(null, '', q ? `?${q}` : location.pathname); } catch { /* ignore */ } }

const grow = new Grow({
  race: () => race,
  board: () => board,
  myEntry: () => mine,
  save: saveCreature,
  asked: () => !!db.me,
  enter: async (c, best, form, auto = false) => {
    if (!auto) {
      const user = normUser(form.user ?? (db.me && db.me.user) ?? '');
      if (!userOK(user)) throw new Error(tr('ユーザー名に使えない文字があります (文字・数字と . _ - だけ)', 'That username has characters we can\'t use (letters, numbers, . _ - only)'));
      db.me = { user, sns: SNS.includes(form.sns) ? form.sns : (db.me && db.me.sns) || '' }; persist();
    }
    const before = mine && mine.name === c.name ? mine.rank : null;
    await enter(race, c, best, db.me || {});
    if (!auto) track('n');
    mine = { name: c.name, gen: best.gen, cross: best.cross, dist: best.dist, rank: null };
    await refreshBoard(true);
    const now = mine && mine.rank;
    if (auto) { if (now && before && now < before) toast(tr(`📈 記録を更新: ${rankLabel(before)} → ${rankLabel(now)}`, `📈 New time: rank ${before} → ${now}`)); }
    else toast(now ? tr(`🏁 エントリーしました！ いま ${rankLabel(now)}`, `🏁 You're in! Rank ${now} right now`) : tr('🏁 エントリーしました！', '🏁 You\'re in!'));
  },
  share: (c, best) => share(c, best),
  openBoard: () => openBoard(),
  back: () => goHome(),
});
const homeLanes = new Lanes($('#hm-lanes'));
const boardLanes = new Lanes($('#bd-lanes'));
let boardSel = null, hello = null;

/** 名前から育てる (マイ生物にあれば続きから) */
function nameErr(t) { if (screen === 'home') $('#hm-err').textContent = t; else toast(t); return false; }
function openName(raw) {
  const name = normName(raw);
  if (!nameOK(name)) return nameErr(tr('名前は文字・数字・空白と \' - . だけ、20文字まで', "Use letters, numbers, spaces and ' - . only (up to 20)"));
  const c = creatureFromName(name);
  if (!c) return nameErr(tr('この名前では体が作れませんでした。ほかの名前で', "Couldn't grow a body from that name. Try another"));
  $('#hm-err').textContent = '';
  const saved = savedOf(c.key);
  if (!saved) track('m');
  show('grow'); setURL(`name=${encodeURIComponent(c.name)}`);
  $('#hm-name').value = '';
  try { document.fonts.load('12px "DotGothic16"', c.name); } catch { /* ignore */ }
  grow.open(c, saved);
  if (!board) refreshBoard();
  return true;
}
function goHome() { show('home'); setURL(''); renderHome(); refreshBoard(); }
function openBoard(o = {}) {
  hello = o.hello || null; boardSel = o.sel || null;
  show('board'); setURL(o.see ? `see=${encodeURIComponent(o.see)}` : '');
  track('r');
  renderBoard(); refreshBoard(true);
}

// ─── ホーム ───
function lineup(rows, extra) {
  const top = rows.slice(0, 5);
  if (extra && !top.includes(extra)) top[Math.min(4, top.length)] = extra;
  return top.filter(Boolean);
}
function renderHome() {
  $('#hm-title').textContent = raceTitle(race);
  $('#hm-lead').textContent = tr(`ランキングの上位${TOP}体が、${whenJST(race.release)} の動画で走る！`, `The top ${TOP} in the ranking race in the video on ${whenJST(race.release)}!`);
  const st = $('#hm-stat');
  if (board && board.rows.length) {
    const first = board.rows[0];
    st.textContent = tr(`エントリー ${board.players}体 + 動画の生き物 ${board.rows.length - board.players}体 · 1位 ${rowName(first)} ${timeText(first)}`, `${board.players} entries + ${board.rows.length - board.players} from the videos · #1 ${rowName(first)} ${timeText(first)}`);
    homeLanes.set(race, lineup(board.rows, board.rows.find(r => r.mine)));
  } else st.textContent = board && board.offline ? tr('ランキングを読み込めません (オフライン)', "Couldn't load the ranking (offline)") : tr('ランキングを読み込んでいます…', 'Loading the ranking…');
  // マイ生物
  const list = Object.entries(db.creatures).sort((a, b) => b[1].at - a[1].at);
  $('#hm-mine').classList.toggle('hidden', !list.length);
  const box = $('#hm-list'); box.innerHTML = '';
  for (const [key, d] of list.slice(0, 12)) {
    const c = creatureFromName(d.name);
    if (!c) continue;
    const cv = el('canvas', { class: 'mc-thumb' });
    const best = d.best, entered = mine && mine.name === d.name;
    const rk = best && board ? rankFor(board.rows, best) : null;
    const card = el('button', { class: `mc${entered ? ' on' : ''}`, type: 'button', onclick: () => openName(d.name) },
      cv,
      el('span', { class: 'mc-txt' },
        el('b', {}, d.name, entered ? el('i', { class: 'mc-in' }, tr('エントリー中', 'Entered')) : null),
        el('small', {}, `${genLabel(Math.max(0, d.gen))}${d.gen >= MAX_GEN ? tr(' (完成)', ' (complete)') : ''}${best ? ` · ${timeText(best)}` : ''}${rk ? ` · ${rankLabel(rk)}` : ''}`)));
    box.append(card);
    requestAnimationFrame(() => drawThumb(cv, c.bp, { pad: 10, tint: 45 }));
  }
}

// ─── ランキングの画面 ───
function renderBoard() {
  if (screen !== 'board') return;
  $('#bd-title').textContent = tr(`${raceTitle(race)} ランキング`, `${raceTitle(race)} ranking`);
  $('#bd-lead').textContent = tr(`上位${TOP}体が ${whenJST(race.release)} の動画で走る`, `The top ${TOP} race in the video on ${whenJST(race.release)}`);
  const hb = $('#bd-hello');
  hb.classList.toggle('hidden', !hello); if (hello) hb.textContent = hello;
  const list = $('#bd-list'), me = $('#bd-me');
  list.innerHTML = ''; me.innerHTML = '';
  if (!board) { list.append(el('li', { class: 'empty' }, tr('読み込んでいます…', 'Loading…'))); return; }
  const rows = board.rows;
  if (!rows.length) list.append(el('li', { class: 'empty' }, board.offline ? tr('ランキングを読み込めません (オフライン)', "Couldn't load the ranking (offline)") : tr('まだだれもいません。最初の1体になろう', 'Nobody yet. Be the first')));
  // あなた
  const my = rows.find(r => r.mine);
  if (my || mine) {
    const r = my || mine, inTop = my && my.rank <= TOP;
    me.append(el('b', {}, tr(`あなたの ${r.name || tr('生き物', 'creature')}`, `Your ${r.name || 'creature'}`)),
      el('span', { class: 'big' }, my ? rankLabel(my.rank) : '—'), el('span', {}, timeText(r)),
      el('span', { class: inTop ? 'in' : 'out' }, inTop ? tr('動画に出られる！', 'In the video!') : tr(`動画は上位${TOP}体`, `Top ${TOP} make the video`)));
    const gap = my ? gapText(rows, my) : null;
    if (gap) me.append(el('small', {}, gap));
    if (r.name && creatureFromName(r.name)) me.append(el('button', { class: 'btn primary', type: 'button', onclick: () => openName(r.name) }, tr(`▶ ${r.name} を育てて速くする`, `▶ Evolve ${r.name} to get faster`)));
  } else me.append(el('span', {}, tr('まだエントリーしていません。下の名前の欄から', "You haven't entered yet. Start with a name below")));
  const n = Math.max(100, my ? my.rank : 0);
  rows.slice(0, n).forEach(r => {
    if (r.rank === TOP + 1) list.append(el('li', { class: 'cut' }, tr(`━━ ここまでが動画に出る (上位${TOP}体) ━━`, `━━ the top ${TOP} make the video ━━`)));
    const li = el('li', { class: `row${r.mine ? ' mine' : ''}${r.kind === 'video' ? ' video' : ''}${boardSel === r.key ? ' sel' : ''}${r.rank <= TOP ? ' top' : ''}`, onclick: () => { boardSel = r.key; renderBoard(); } },
      el('span', { class: 'rk' }, String(r.rank)),
      el('i', { class: 'dot', style: `--h:${r.hue}` }),
      el('span', { class: 'nm' }, rowName(r), r.kind === 'video' ? el('em', {}, tr('🎬 動画', '🎬 video')) : null, r.mine ? el('em', { class: 'you' }, tr('あなた', 'you')) : null,
        el('small', {}, `${genLabel(r.gen)}${r.user ? ` · @${r.user}` : ''}${r.kind === 'video' && r.sub ? ` · ${r.sub}` : ''}`)),
      el('span', { class: 'tm' }, timeText(r)));
    list.append(li);
  });
  if (rows.length && rows.length <= TOP) list.append(el('li', { class: 'cut' }, tr(`いまは全員が動画に出られる (上位${TOP}体まで)`, `Everyone is in the video for now (top ${TOP})`)));
  const sel = rows.find(r => r.key === boardSel) || my;
  boardLanes.set(race, lineup(rows, sel));
}

// ─── シェア ───
async function share(c, best) {
  const rows = board ? board.rows : null, entered = mine && mine.name === c.name;
  const r = rows ? rankFor(rows, best) : null, total = rows ? rows.filter(x => !x.mine).length + 1 : null;
  const url = `${SHARE_BASE}?see=${encodeURIComponent(c.name)}&src=share`;
  const text = entered && r
    ? tr(`名前「${c.name}」の生き物が ${raceTitle(race)} で ${rankLabel(r)}！ あなたの名前は何位？`, `My name "${c.name}" grew a creature that's ranked ${r} in ${raceTitle(race)}! What rank is YOUR name?`)
    : tr(`名前「${c.name}」から生まれた生き物が、${race.distance} m を ${timeText(best)} で走った。あなたの名前は何位？`, `The creature born from the name "${c.name}" ran ${race.distance} m in ${timeText(best)}. What rank is YOUR name?`);
  let file = null;
  try {
    file = await makeCard({
      name: c.name, bp: c.bp, layout: brainLayout(c.bp, WORLD), g: best.g, env: envOf(WORLD), hue: 45, flagCm: race.distance * 100,
      head: raceTitle(race), big: r ? (entered ? tr(`${rankLabel(r)} / ${total}体`, `RANK ${r} / ${total}`) : tr(`いまなら ${rankLabel(r)}`, `RANK ${r} NOW`)) : '',
      sub: tr(`${race.distance} m の旗まで ${timeText(best)} · ${genLabel(best.gen)}`, `${race.distance} m flag in ${timeText(best)} · gen ${best.gen}`),
      foot: CARD_FOOT(), url: 'softevo.app',
    });
  } catch (e) { console.error(e); }
  const copy = async () => { await navigator.clipboard.writeText(`${text} ${url}`); toast(tr('📋 リンクつきの文をコピーしました', '📋 Copied the text with the link')); };
  try {
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], text: `${text} ${url}` });
    else if (navigator.share) await navigator.share({ text, url });
    else {
      await copy();
      if (file) { const a = el('a', { href: URL.createObjectURL(file), download: file.name }); document.body.append(a); a.click(); a.remove(); }
    }
    track('h');
  } catch (e) { if (e && e.name !== 'AbortError') { try { await copy(); } catch { toast(url); } } }
}

// ─── 遊び方・言語 ───
function showHelp() {
  infoDialog(tr('遊び方', 'How to play'), tr(`
    <ol class="help">
      <li><b>名前を打つ</b> — 名前から体が生まれます。同じ名前なら、だれがやっても同じ生き物。</li>
      <li><b>育てる</b> — 同じ体の48体 (脳だけちがう) が影になって同時に走り、遠くまで進んだ体ほど子どもを残します。これをくり返すと歩き方が育ち、旗までのタイムが縮みます (第${MAX_GEN}世代まで)。</li>
      <li><b>🏁 エントリー</b> — その週の Race Day のランキングへ。1人1体、何度でも記録を更新できます。動画の生き物 🎬 も同じコースで並んでいます。</li>
      <li><b>動画に出る</b> — 毎週日曜 23:59 に締め切り、上位${TOP}体が火曜 10:00 の Race Day の動画で走ります (@softevolab)。</li>
      <li><b>📤 シェア</b> — 順位の画像とリンク。開いた人はランキングであなたの生き物を見て、自分の名前で挑戦できます。</li>
    </ol>
    <p class="dim">記録はこの端末に保存されます。ランキングの数字は、どの端末でも体と脳を走らせ直して測ります (ごまかせません)。</p>`, `
    <ol class="help">
      <li><b>Type a name</b> — a body grows from it. Same name, same creature for everyone.</li>
      <li><b>Evolve</b> — 48 copies of the body (only the brains differ) run at once as shadows; the farther one gets, the more children it leaves. Repeat, and it learns to walk and gets faster to the flag (up to gen ${MAX_GEN}).</li>
      <li><b>🏁 Enter</b> — into this week's Race Day ranking. One creature per player; update your time any time. The creatures from the videos 🎬 are on the same course too.</li>
      <li><b>Be in the video</b> — entries close every Sunday 23:59 JST and the top ${TOP} race in the Race Day video on Tuesday 10:00 JST (@softevolab).</li>
      <li><b>📤 Share</b> — an image of your rank and a link. Whoever opens it sees your creature in the ranking and can try their own name.</li>
    </ol>
    <p class="dim">Your creatures are saved on this device. Ranking times are measured by re-running each body and brain on every device, so they can't be faked.</p>`));
}
function showLang() {
  infoDialog(tr('言語 / Language', 'Language / 言語'), `<div class="lang-row"><button class="btn${isEn ? ' primary' : ''}" data-l="en">English</button><button class="btn${!isEn ? ' primary' : ''}" data-l="ja">日本語</button></div>`);
  $$('.lang-row button').forEach(b => b.addEventListener('click', () => setLang(b.dataset.l)));
}

// ─── 毎コマ ───
let lastT = performance.now(), lastSec = 0;
function frame(t) {
  const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
  try {
    if (screen === 'home') { homeLanes.update(dt); homeLanes.render(); }
    else if (screen === 'grow') grow.frame(dt);
    else if (screen === 'board') { boardLanes.update(dt); boardLanes.render(); }
  } catch (e) { console.error('[softevo] frame', e); }
  if (t - lastSec > 1000) {
    lastSec = t;
    const now = Date.now(), r = currentRace(now);
    if (r.id !== race.id) { race = r; board = null; mine = null; refreshBoard(true); }
    const left = countdown(race.close - now);
    $('#hm-count').textContent = left; $('#bd-count').textContent = left;
  }
  requestAnimationFrame(frame);
}

// ─── はじまり ───
function init() {
  initTrack();
  applyStaticText();
  document.documentElement.classList.remove('i18n-wait');
  try { document.fonts.load('12px "DotGothic16"', '0123456789.:mMsS秒位体第世代残り選ばれる！いちばん子ども×名前から体ができていく点骨筋肉ゴール旗STARTRACEDAY#'); } catch { /* ignore */ }
  $('#hm-form').addEventListener('submit', e => { e.preventDefault(); openName($('#hm-name').value); });
  $('#hm-go').addEventListener('click', () => openName($('#hm-name').value));
  $('#hm-dice').addEventListener('click', () => { $('#hm-name').value = randomName(); $('#hm-err').textContent = ''; });
  $('#hm-board').addEventListener('click', () => openBoard());
  $('#bd-back').addEventListener('click', () => goHome());
  $('#bd-form').addEventListener('submit', e => { e.preventDefault(); if (openName($('#bd-name').value)) $('#bd-name').value = ''; });
  $('#btn-help').addEventListener('click', showHelp);
  $('#btn-lang').addEventListener('click', showLang);
  window.addEventListener('pagehide', () => grow.save());
  // リンク: ?name=OLIVER (その名前を育てる) / ?see=OLIVER (シェアされた生き物をランキングで) / それ以外 (?go=today など) はホーム
  const q = new URLSearchParams(location.search);
  const nm = q.get('name'), see = q.get('see');
  renderHome();
  if (nm && nameOK(normName(nm))) openName(nm);
  else if (see && nameOK(normName(see))) {
    const s = creatureFromName(see);
    openBoard({ see: s.name, hello: tr(`${s.name} の生き物がランキングで待っています。あなたの名前は何位？`, `${s.name}'s creature is in the ranking. What rank is YOUR name?`) });
    loadBoard(race).then(B => { const r = B.rows.find(x => x.name === s.name); if (r) { boardSel = r.key; hello = tr(`${s.name} は いま ${rankLabel(r.rank)}！ あなたの名前は何位？`, `${s.name} is ranked ${r.rank} right now! What rank is YOUR name?`); renderBoard(); } }).catch(() => {});
  } else setURL('');
  refreshBoard();
  setInterval(() => { if (screen !== 'grow' || !board || Date.now() - board.at > 60e3) refreshBoard(true); }, 45e3);
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !/^(localhost|127\.)/.test(location.hostname)) navigator.serviceWorker.register('./sw.js').catch(() => {});
  window.__app = { grow, db, get board() { return board; }, get mine() { return mine; }, get race() { return race; }, homeLanes, boardLanes, refreshBoard, openName, openBoard };
}
init();
