/* =====================================================================
   SoftEvo — season.js  毎週の Race Day (いつ締め切って、いつ動画になるか)
   ---------------------------------------------------------------------
   ・見せる番号 (no) と中の番号 (num) は1つずれる (12/3 オーナー決定: 12/8 の最初のレース動画を #0、アプリのランキングを #1 から)
     num はエントリーの置き場所 (Firebase の races/002 …) と動画づくりの --race に使う。画面と動画に出すのは no = num - 1
   ・Race Day #1 (num 2) は 2026-12-13 (日) 23:59 JST に締め切り、12-15 (火) 10:00 JST に上位50体のレース動画
   ・そのあとは 7 日ごと (#2 は 12-20 締め切り・12-22 動画 …)。締め切った瞬間から次の回のエントリーが始まる
   ・コースはいつも平地・12秒・名前の生き物と同じ進化の設定。週ごとに変えるのは旗の距離だけ (COURSES)
     (進化の設定を変えると、同じ名前でも別の進化になるので、変えるときは決めてから)
   ===================================================================== */
import { DEFAULT_SETTINGS } from './sim.js';
import { tr } from './i18n.js';

const WEEK = 7 * 864e5;
const FIRST = 2; // 新しい Race Day (上位50体) の最初の回
const FIRST_CLOSE = Date.parse('2026-12-13T23:59:59+09:00');
const RELEASE_AFTER = 34 * 3600e3 + 1000; // 日曜 23:59:59 → 火曜 10:00:00
export const TOP = 50; // 動画に出る数
/** 回ごとの旗の距離 (m)。書いていない回は DEFAULT_DISTANCE */
const COURSES = { 2: 8 };
const DEFAULT_DISTANCE = 8;
/** 名前の生き物の進化と同じ設定 (平地)。レースもこの世界で走る */
export const WORLD = { ...DEFAULT_SETTINGS, terrain: 'flat' };

const pad3 = n => String(n).padStart(3, '0');
function raceOf(num) {
  const close = FIRST_CLOSE + (num - FIRST) * WEEK;
  return {
    num, no: num - 1, id: pad3(num), close, release: close + RELEASE_AFTER, opens: close - WEEK,
    distance: COURSES[num] ?? DEFAULT_DISTANCE, limit: 12, settings: {},
  };
}
/** 番号から回 (動画づくりの reel/race/make-top50.mjs も使う) */
export const raceNo = num => raceOf(num);
/** いまエントリーを受けつけている回 (締め切り前でいちばん近い回) */
export function currentRace(now = Date.now()) {
  const k = Math.max(0, Math.ceil((now - FIRST_CLOSE) / WEEK));
  return raceOf(FIRST + k);
}
/** 締め切ったばかりの回 (動画を待っている、または公開済み)。まだなければ null */
export function lastRace(now = Date.now()) {
  const c = currentRace(now);
  return c.num > FIRST ? raceOf(c.num - 1) : null;
}

/** 残り時間の文: 「3日 04:12:09」 */
export function countdown(ms) {
  if (ms <= 0) return tr('締め切り', 'Closed');
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60, sec = s % 60;
  const hms = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return d > 0 ? tr(`${d}日 ${hms}`, `${d}d ${hms}`) : hms;
}
/** 日時を短く (JST): 「12/15 (火) 10:00」 */
export function whenJST(ms) {
  const d = new Date(ms + 9 * 3600e3), wd = d.getUTCDay();
  const day = tr(['日', '月', '火', '水', '木', '金', '土'][wd], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][wd]);
  const hm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return tr(`${d.getUTCMonth() + 1}/${d.getUTCDate()} (${day}) ${hm}`, `${day} ${d.getUTCMonth() + 1}/${d.getUTCDate()} ${hm} JST`);
}
/** 画面と動画に出す名前 (見せる番号 no) */
export const raceTitle = r => `RACE DAY #${r.no}`;
