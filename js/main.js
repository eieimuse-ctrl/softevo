/* =====================================================================
   SoftEvo — main.js
   1本の道: ホーム (今週の Race Day) → 名前 → 育てる (48体の影) → 🏁 エントリー → ランキング → シェア
   ・名前のかわりに ✏ 体を0から設計してもよい (buildscreen.js)。そのあとは同じ道
   ・育てる画面から 🧠 脳を見る (brainpanel.js): どの感覚が、どの細胞を通って、どの筋肉を動かすか
   ---------------------------------------------------------------------
   ・毎週、ランキングの上位50体が Race Day の動画で走る (締め切りと公開は season.js)
   ・同じ名前なら、だれの端末でも同じ体・同じ進化 (name-core.js)。保存はこの端末の localStorage (softevo/v2)
   ===================================================================== */
import { creatureFromName, nameOK, normName, nameKey, displayName } from './name-core.js';
import { $, $$, el, toast, infoDialog, PAL } from './ui.js';
import { tr, isEn, genLabel, rankLabel, applyStaticText, setLang } from './i18n.js';
import { initTrack, track } from './track.js';
import { currentRace, countdown, whenJST, raceTitle, TOP } from './season.js';
import { loadBoard, enter, timeText, rowName, rankFor, gapText, cidOf } from './board.js';
import { Grow, MAX_GEN } from './grow.js';
import { Lanes } from './lanes.js';
import { makeCard, CARD_FOOT } from './card.js';
import { f32ToB64, b64ToF32, envOf, normUser, userOK, SNS, fasterThan, cleanBlueprint } from './challenge-core.js';
import { BuildScreen } from './buildscreen.js';
import { BrainPanel } from './brainpanel.js';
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
/** 設計した体は { design: 1, bp, seed } もいっしょに (鍵は 'd:種'。名前には : が使えないので名前の鍵とまざらない) */
function saveCreature(c, st) {
  db.creatures[c.key] = { name: c.name, ...(c.design ? { design: 1, bp: c.bp, seed: c.evoSeed } : {}), gen: st.gen, best: st.best ? { gen: st.best.gen, cross: st.best.cross, dist: st.best.dist, g: f32ToB64(st.best.g) } : null, hist: thin(st.hist || []), at: Date.now() };
  persist();
}
function savedOf(key) {
  const d = db.creatures[key];
  if (!d || !(d.gen >= 0)) return null;
  try { return { gen: d.gen, best: d.best ? { ...d.best, g: b64ToF32(d.best.g) } : null, hist: d.hist || [] }; } catch { return null; }
}
const withCid = c => (c ? Object.assign(c, { cid: cidOf(c.bp, c.evoSeed) }) : null);
const made = new Map(); // 鍵 → 生き物 (体は鍵で決まるので作り直さない)
/** 保存した生き物 → { name, key, bp, evoSeed, cid, design? } (作れなければ null) */
function creatureOf(key, d = db.creatures[key]) {
  if (!d) return null;
  if (made.has(key)) return made.get(key);
  let c = null;
  if (!d.design) c = withCid(creatureFromName(d.name));
  else { const bp = cleanBlueprint(d.bp); if (bp && Number.isInteger(d.seed)) c = withCid({ name: d.name, key, bp, evoSeed: d.seed, design: true }); }
  made.set(key, c);
  return c;
}
const isMine = c => !!(mine && c && mine.cid === c.cid);

// ─── いまの回とランキング ───
let race = currentRace();
let board = null, mine = null, refreshing = null, again = false;
let entrySeq = 0; // エントリーを送るたびに (送る前と後で) 増やす
/**
 * ランキングを読み直す。読んでいる途中で呼ばれたら、終わってからもう一度読む (同じ Promise を返す)。
 * 読み始めたあとにエントリーを送っていたら、そのランキングは古いので「あなた」(mine) は上書きせずに読み直す
 * (上書きすると、自動で更新した記録が古い記録に戻り、同じ記録をもう一度送ってしまう)
 */
function refreshBoard(force = false) {
  if (refreshing) { again = true; return refreshing; }
  refreshing = (async () => {
    let f = force;
    do {
      again = false;
      const seq = entrySeq, R = race;
      try {
        const B = await loadBoard(R, { force: f });
        if (R !== race) { again = true; continue; } // 読んでいる間に次の回になった
        board = B;
        const r = B.rows.find(x => x.mine);
        let m = r ? { name: r.name || r.dname, design: !r.name && !!r.dname, cid: r.cid, gen: r.gen, cross: r.cross, dist: r.dist, rank: r.rank } : null;
        if (!r && seq === entrySeq) {
          const e = await fetchMyRaceEntry(R.id, raceSettings(R)).catch(() => null);
          if (e) { const x = measureRacer(R, e.bp, raceSettings(R), e.best.g); m = { name: e.name || e.dname, design: !e.name && !!e.dname, cid: cidOf(e.bp, e.seed), gen: e.best.gen, cross: x.cross, dist: x.dist, rank: null }; }
        }
        if (seq === entrySeq) mine = m; else again = true;
      } catch (e) { console.warn('[softevo] board', e); }
      f = true;
    } while (again);
    refreshing = null;
    renderHome(); renderBoard(); if (grow.active) grow.renderEntry();
  })();
  return refreshing;
}

// ─── 画面 ───
let screen = 'home';
function show(name) {
  if (brain.on) brain.close();
  if (screen === 'grow' && name !== 'grow') grow.close();
  if (screen === 'build' && name !== 'build') build.close();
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
    const before = isMine(c) ? mine.rank : null;
    entrySeq++;
    try { await enter(race, c, best, db.me || {}); } finally { entrySeq++; }
    if (!auto) track('n');
    mine = { name: c.name, design: !!c.design, cid: c.cid, gen: best.gen, cross: best.cross, dist: best.dist, rank: null };
    await refreshBoard(true);
    const now = mine && mine.rank;
    if (auto) { if (now && before && now < before) toast(tr(`📈 記録を更新: ${rankLabel(before)} → ${rankLabel(now)}`, `📈 New time: rank ${before} → ${now}`)); }
    else toast(now ? tr(`🏁 エントリーしました！ いま ${rankLabel(now)}`, `🏁 You're in! Rank ${now} right now`) : tr('🏁 エントリーしました！', '🏁 You\'re in!'));
  },
  share: (c, best) => share(c, best),
  openBoard: () => openBoard(),
  back: () => goHome(),
  openBrain: () => { track('b'); brain.open({ c: grow.c, layout: grow.layout, env: grow.env, flagCm: grow.flagCm, best: grow.best, hue: 45 }); },
  edit: c => openBuild(c.bp, c.name),
});
const brain = new BrainPanel({ latest: () => grow.best });
const build = new BuildScreen({
  back: () => goHome(),
  start: (bp, name) => {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
    const c = withCid({ name: displayName(name), key: `d:${seed}`, bp, evoSeed: seed, design: true });
    db.creatures[c.key] = { name: c.name, design: 1, bp, seed, gen: -1, best: null, hist: [], at: Date.now() }; persist();
    track('e');
    openCreature(c, null);
  },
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
  $('#hm-name').value = '';
  openCreature(withCid(c), saved);
  return true;
}
/** 名前の生き物も、設計した体も、ここから育てる画面へ */
function openCreature(c, saved) {
  show('grow'); setURL(c.design ? '' : `name=${encodeURIComponent(c.name)}`);
  try { document.fonts.load('12px "DotGothic16"', c.name); } catch { /* ignore */ }
  grow.open(c, saved);
  if (!board) refreshBoard();
}
function openSaved(key) {
  const c = creatureOf(key);
  if (!c) { toast(tr('この生き物は開けませんでした', "Couldn't open this creature")); return; }
  if (!c.design) { openName(c.name); return; }
  openCreature(c, savedOf(key));
}
/** ✏ 体を設計する (bp: 作りなおすときの体) */
function openBuild(bp = null, name = '') {
  show('build'); setURL('');
  build.open(bp, name);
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
    const c = creatureOf(key, d);
    if (!c) continue;
    const cv = el('canvas', { class: 'mc-thumb' });
    const best = d.best, entered = isMine(c);
    const rk = best && board ? rankFor(board.rows, best) : null;
    const card = el('button', { class: `mc${entered ? ' on' : ''}`, type: 'button', onclick: () => openSaved(key) },
      cv,
      el('span', { class: 'mc-txt' },
        el('b', {}, c.design ? `✏ ${d.name}` : d.name, entered ? el('i', { class: 'mc-in' }, tr('エントリー中', 'Entered')) : null),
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
    const plain = my ? my.name || my.dname : mine.name, design = my ? !my.name && !!my.dname : !!mine.design, cid = my ? my.cid : mine.cid;
    const nm = plain ? (design ? `✏ ${plain}` : plain) : '';
    me.append(el('b', {}, tr(`あなたの ${nm || tr('生き物', 'creature')}`, `Your ${nm || 'creature'}`)),
      el('span', { class: 'big' }, my ? rankLabel(my.rank) : '—'), el('span', {}, timeText(r)),
      el('span', { class: inTop ? 'in' : 'out' }, inTop ? tr('動画に出られる！', 'In the video!') : tr(`動画は上位${TOP}体`, `Top ${TOP} make the video`)));
    const gap = my ? gapText(rows, my) : null;
    if (gap) me.append(el('small', {}, gap));
    const key = cid ? Object.keys(db.creatures).find(k => { const c = creatureOf(k); return c && c.cid === cid; }) : null;
    const evolve = tr(`▶ ${nm} を育てて速くする`, `▶ Evolve ${nm} to get faster`);
    if (key) me.append(el('button', { class: 'btn primary', type: 'button', onclick: () => openSaved(key) }, evolve));
    else if (!design && plain && creatureFromName(plain)) me.append(el('button', { class: 'btn primary', type: 'button', onclick: () => openName(plain) }, evolve));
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
  const rows = board ? board.rows : null, entered = isMine(c);
  const r = rows ? rankFor(rows, best) : null, total = rows ? rows.filter(x => !x.mine).length + 1 : null;
  const url = `${SHARE_BASE}?see=${encodeURIComponent(c.name)}${c.design ? '&d=1' : ''}&src=share`;
  const text = c.design
    ? (entered && r
      ? tr(`自分で設計した生き物「${c.name}」が ${raceTitle(race)} で ${rankLabel(r)}！ あなたは何位？`, `The creature I designed, "${c.name}", is ranked ${r} in ${raceTitle(race)}! What rank are YOU?`)
      : tr(`自分で設計した生き物「${c.name}」が、${race.distance} m を ${timeText(best)} で走った。あなたは何位？`, `The creature I designed, "${c.name}", ran ${race.distance} m in ${timeText(best)}. What rank are YOU?`))
    : entered && r
      ? tr(`名前「${c.name}」の生き物が ${raceTitle(race)} で ${rankLabel(r)}！ あなたの名前は何位？`, `My name "${c.name}" grew a creature that's ranked ${r} in ${raceTitle(race)}! What rank is YOUR name?`)
      : tr(`名前「${c.name}」から生まれた生き物が、${race.distance} m を ${timeText(best)} で走った。あなたの名前は何位？`, `The creature born from the name "${c.name}" ran ${race.distance} m in ${timeText(best)}. What rank is YOUR name?`);
  let file = null;
  try {
    file = await makeCard({
      name: c.design ? `✏ ${c.name}` : c.name, bp: c.bp, layout: brainLayout(c.bp, WORLD), g: best.g, env: envOf(WORLD), hue: 45, flagCm: race.distance * 100,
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
      <li><b>名前を打つ</b> — 名前から体が生まれます。同じ名前なら、だれがやっても同じ生き物。<br>✏ 名前のかわりに、点・骨・筋肉で<b>体を0から設計</b>してもOK (ランキングでは ✏ つき)。</li>
      <li><b>育てる</b> — 同じ体の48体 (脳だけちがう) が影になって同時に走り、遠くまで進んだ体ほど子どもを残します。これをくり返すと歩き方が育ち、旗までのタイムが縮みます (第${MAX_GEN}世代まで)。<br>🧠 <b>脳を見る</b>で、どの感覚がどの筋肉を動かしているかが光って見えます。</li>
      <li><b>🏁 エントリー</b> — その週の Race Day のランキングへ。1人1体、何度でも記録を更新できます。動画の生き物 🎬 も同じコースで並んでいます。</li>
      <li><b>動画に出る</b> — 毎週日曜 23:59 に締め切り、上位${TOP}体が火曜 10:00 の Race Day の動画で走ります (@softevolab)。</li>
      <li><b>📤 シェア</b> — 順位の画像とリンク。開いた人はランキングであなたの生き物を見て、自分の名前で挑戦できます。</li>
    </ol>
    <p class="dim">記録はこの端末に保存されます。ランキングの数字は、どの端末でも体と脳を走らせ直して測ります (ごまかせません)。</p>`, `
    <ol class="help">
      <li><b>Type a name</b> — a body grows from it. Same name, same creature for everyone.<br>✏ Or <b>design a body from scratch</b> with points, bones and muscles (marked ✏ in the ranking).</li>
      <li><b>Evolve</b> — 48 copies of the body (only the brains differ) run at once as shadows; the farther one gets, the more children it leaves. Repeat, and it learns to walk and gets faster to the flag (up to gen ${MAX_GEN}).<br>🧠 <b>See the brain</b> to watch which senses drive which muscles.</li>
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
    else if (screen === 'grow') { if (brain.on) brain.frame(dt); else grow.frame(dt); }
    else if (screen === 'build') build.frame();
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
  $('#hm-build').addEventListener('click', () => openBuild());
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
  else if (see && nameOK(normName(see)) && q.get('d') === '1') {
    // 設計した生き物のシェア (名前からは体が作れないので、ランキングの設計の名前でさがす)
    const dn = displayName(see);
    openBoard({ see: dn, hello: tr(`✏ ${dn} (自分で設計された生き物) がランキングで待っています。あなたは何位？`, `✏ ${dn} (a designed creature) is in the ranking. What rank are YOU?`) });
    loadBoard(race).then(B => { const r = B.rows.find(x => x.dname === dn); if (r) { boardSel = r.key; hello = tr(`✏ ${dn} は いま ${rankLabel(r.rank)}！ あなたは何位？`, `✏ ${dn} is ranked ${r.rank} right now! What rank are YOU?`); renderBoard(); } }).catch(() => {});
  } else if (see && nameOK(normName(see))) {
    const s = creatureFromName(see);
    openBoard({ see: s.name, hello: tr(`${s.name} の生き物がランキングで待っています。あなたの名前は何位？`, `${s.name}'s creature is in the ranking. What rank is YOUR name?`) });
    loadBoard(race).then(B => { const r = B.rows.find(x => x.name === s.name); if (r) { boardSel = r.key; hello = tr(`${s.name} は いま ${rankLabel(r.rank)}！ あなたの名前は何位？`, `${s.name} is ranked ${r.rank} right now! What rank is YOUR name?`); renderBoard(); } }).catch(() => {});
  } else setURL('');
  refreshBoard();
  setInterval(() => { if (screen !== 'grow' || !board || Date.now() - board.at > 60e3) refreshBoard(true); }, 45e3);
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !/^(localhost|127\.)/.test(location.hostname)) navigator.serviceWorker.register('./sw.js').catch(() => {});
  window.__app = { grow, build, brain, db, get board() { return board; }, get mine() { return mine; }, get race() { return race; }, get screen() { return screen; }, homeLanes, boardLanes, refreshBoard, openName, openBoard, openBuild, openSaved };
}
init();
