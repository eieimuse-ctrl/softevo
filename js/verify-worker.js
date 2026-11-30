/* =====================================================================
   SoftEvo — verify-worker.js
   ランキングの記録を裏で確かめる: blueprint + 進化の種 から進化をやり直して、
   記録にある世代のチャンピオンの遺伝子を作り直す (比べるのは画面の側)
   ===================================================================== */
import { replayChampions } from './challenge-core.js';

onmessage = ev => {
  const { job, bp, settings, seed, gens } = ev.data;
  try {
    const genomes = replayChampions(bp, settings, seed, gens, (done, total) => postMessage({ type: 'progress', job, done, total }));
    postMessage({ type: 'done', job, genomes });
  } catch (e) {
    postMessage({ type: 'error', job, message: String(e && e.message || e) });
  }
};
