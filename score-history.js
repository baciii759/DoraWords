// Refresh only the scores of confirmed attempts on the current, unfinished
// board. Never use the normal submit endpoint or append to a player's history.
(function () {
  "use strict";
  const revision = document.documentElement.dataset.scoreRevision;
  if (revision !== "4" && revision !== "5") return;
  const reviewing = new WeakSet();
  const done = new WeakSet();
  const sleep = ms => new Promise(resolve => window.setTimeout(resolve,ms));

  function merge(storageKey, scope, scores) {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey));
      const session = scope.mode === "room" ? null : stored?.[scope.mode];
      if (scope.mode === "daily" && session?.date !== scope.date) return;
      if (scope.mode === "practice" && session?.roundId !== scope.roundId) return;
      const list = scope.mode === "room" ? stored : session?.guesses;
      if (!Array.isArray(list) || session?.won || list.some(g=>g.score===100)) return;
      let edited = false;
      for (const g of list) {
        if (!scores.has(g.w) || g.revision === revision) continue;
        g.score = scores.get(g.w);
        g.revision = revision;
        edited = true;
      }
      if (edited) localStorage.setItem(storageKey,JSON.stringify(stored));
    } catch { /* Storage can be disabled. The in-memory game is still usable. */ }
  }

  async function refresh(list, scope, storageKey, current, render) {
    if (!list.length || reviewing.has(list) || done.has(list) || !current()) return;
    const pending = list.filter(g=>g.revision!==revision && g.score<100);
    reviewing.add(list);
    try {
      const scores = new Map();
      for (let i=0; i<pending.length; i+=16) {
        const group = pending.slice(i,i+16);
        const body = JSON.stringify({...scope, words:group.map(g=>g.w)});
        let response;
        for (let attempt=0; attempt<3; attempt++) {
          if (!current()) return;
          response = await fetch("/api/history-scores", {
            method:"POST", headers:{"Content-Type":"application/json","X-DoraWords-Client":"4"},
            redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000),body
          });
          if (response.status!==429) break;
          await sleep(1000+Math.random()*450);
        }
        if (!response.ok || !current()) return;
        const data = await response.json();
        if (!Array.isArray(data.scores) || data.scores.length!==group.length) return;
        group.forEach((g,j)=>{
          const value=data.scores[j];
          if (Number.isFinite(value) && value>=0 && value<100) scores.set(g.w,value);
        });
        if (i+16<pending.length) await sleep(80);
      }
      if (!current()) return;
      done.add(list);
      if (!scores.size) return;
      for (const g of pending) {
        if (!scores.has(g.w)) continue;
        g.score=scores.get(g.w);
        g.revision=revision;
      }
      merge(storageKey,scope,scores);
      render();
    } catch { /* A missed refresh must not interrupt new guesses or clear old scores. */ }
    finally { reviewing.delete(list); }
  }
  window.DoraScoreHistory = { refresh, revision };
})();
