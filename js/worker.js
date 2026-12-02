/* =====================================================================
   SoftEvo — worker.js
   進化はバックグラウンドで回し続ける。画面はその「結果」を再生する。
   モード:
     pause … 停止
     watch … 観察: 画面の再生と歩調を合わせ、1世代ずつ進める
     fast  … 高速: 全力で世代を回す
   ===================================================================== */
import { Evolver } from './evo.js';
import { runToFlag } from './challenge-core.js';

let evo = null;
let flagCm = null; // 挑戦モード: 毎世代のチャンピオンを旗までのタイムで測る (動画と同じ鼻先の測り方)
let mode = 'pause';
let allowance = 0;
let timer = null;
let until = null; // この世代まで進めたら自分で止まる (生き物が生まれたときの第20世代の結果。先に進みすぎないように)

function tick() {
  timer = null;
  if (!evo) return;
  const canRun = mode === 'fast' || (mode === 'watch' && allowance > 0);
  if (!canRun) return;
  const t0 = performance.now();
  // 高速モードでは短時間にまとめて実行 (メッセージ受信の隙間は確保)
  do {
    const s = evo.runGeneration();
    if (flagCm != null) s.ch = runToFlag(evo.bp, evo.layout, s.champ.genome, evo.envOf(), flagCm);
    if (mode === 'watch') allowance--;
    const transfer = [s.champ.genome.buffer];
    if (s.champ.parentGenome) transfer.push(s.champ.parentGenome.buffer);
    for (const t of s.top) transfer.push(t.genome.buffer);
    if (s.pop) for (const p of s.pop) { transfer.push(p.g.buffer); if (p.pose) transfer.push(p.pose.x.buffer, p.pose.y.buffer); }
    postMessage({ type: 'gen', s }, transfer);
    if (until != null && s.gen >= until) { until = null; mode = 'pause'; postMessage({ type: 'mode', mode }); break; }
  } while (mode === 'fast' && performance.now() - t0 < 30);
  schedule();
}

function schedule() {
  if (!timer) timer = setTimeout(tick, 0);
}

onmessage = (ev) => {
  const m = ev.data;
  switch (m.type) {
    case 'init': {
      const o = m.opts || {};
      evo = new Evolver(m.blueprint, m.settings, o);
      flagCm = o.challenge != null ? o.challenge : null;
      evo.full = !!o.full; // 画面に「影」(集団の全員) を出すとき
      // 挑戦の続きから: 同じ種で第0世代からやり直して、保存した世代まで黙って進める (決定論なので同じ集団に戻る)。
      // こうすると「blueprint + 種」で記録をあとから確かめられる形のまま続けられる
      const n = o.replay | 0;
      for (let i = 0; i < n; i++) {
        evo.runGeneration();
        if (i % 5 === 4 || i === n - 1) postMessage({ type: 'replay', done: i + 1, total: n });
      }
      allowance = 1;
      postMessage({ type: 'ready', sizes: evo.layout.sizes });
      schedule();
      break;
    }
    case 'mode':
      mode = m.mode;
      if (mode === 'watch' && allowance < 1) allowance = 1;
      schedule();
      // 受け取ったと返す。これより前に計算していた世代の結果は、もう送り終わっている
      postMessage({ type: 'mode', mode });
      break;
    case 'full': // 集団の全員を送るか (影を見せている間だけ。高速で回すときは送らない)
      if (evo) evo.full = !!m.on;
      break;
    case 'until':
      until = m.gen == null ? null : m.gen;
      break;
    case 'grant':
      allowance = Math.min(2, allowance + 1);
      schedule();
      break;
    case 'env':
      // 挑戦の進化は条件を変えない (変えると「blueprint + 種」で記録を確かめられなくなる)
      if (evo && flagCm == null) evo.setEnv(m.env);
      break;
  }
};
