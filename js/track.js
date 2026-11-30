/* =====================================================================
   Softevo — track.js  どのリンクから何人来たかを数える (匿名)
   ---------------------------------------------------------------------
   リンクに ?src=yt-ch のような「印」を付けておくと、印ごとに
     v … 来た人 / e … 進化を始めた人 / s … ランキングに送った人
   を Firebase の softevo9/v1/visits/{日付 (JST)}/{印}/{v|e|s} に数える (サーバー側で +1)。
   ・同じ端末・同じ日・同じ印・同じ種類は1回だけ数える (読み込み直しで増えない)
   ・印はその端末に7日間残る (来た日のあとで進化・送信しても、来たリンクの数に入る)
   ・印のないときは direct。個人を識別する情報は送らない。だれでも書ける場所なので、数は目安
   見る画面: stats.html
   ===================================================================== */
import { countVisit } from './online.js';

export const SRC_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const KEY = 'softevo9/track';
const KEEP_DAYS = 7;
/** JST の日付 'YYYY-MM-DD' (投稿は 10:00 JST なので、日本の日付で区切る) */
export const jstDay = (ms = Date.now()) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);

function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch { return {}; } }
function save(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* 数えられなくても遊べる */ } }

let current = 'direct';

/** ページを開いたときに1回。URL の ?src= を読み、来た人を数える */
export function initTrack(search = location.search) {
  let q = null;
  try { q = (new URLSearchParams(search).get('src') || '').toLowerCase(); } catch { /* ignore */ }
  const d = load(), now = Date.now();
  if (q && SRC_RE.test(q)) { d.src = q; d.at = now; }
  else if (!d.src || now - (d.at || 0) > KEEP_DAYS * 86400e3) { d.src = 'direct'; d.at = now; }
  current = d.src;
  save(d);
  if (q) { // URL から印を外す (人に送ったリンクで、別の人がこの印に数えられないように)
    try { const u = new URL(location.href); u.searchParams.delete('src'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } catch { /* ignore */ }
  }
  track('v');
  return current;
}

/** いまの印 (テスト・画面用) */
export const currentSrc = () => current;

/** ev: 'v' 来た / 'e' 進化を始めた / 's' 送った / 'r' レースを開いた。同じ日・印・種類は1回だけ */
export function track(ev) {
  if (!/^[a-z]$/.test(ev)) return;
  const d = load(), day = jstDay(), k = `${day}|${current}|${ev}`;
  d.seen = d.seen || {};
  if (d.seen[k]) return;
  d.seen[k] = 1;
  for (const key of Object.keys(d.seen)) if (key.slice(0, 10) < jstDay(Date.now() - 14 * 86400e3)) delete d.seen[key];
  save(d);
  countVisit(day, current, ev).catch(() => {
    // 送れなかったら次に数え直せるように戻す (オフラインなど)
    const d2 = load(); if (d2.seen) { delete d2.seen[k]; save(d2); }
  });
}
