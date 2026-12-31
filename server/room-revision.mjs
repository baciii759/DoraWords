// Shared-room guesses are visible to members already. Rebuild a transient
// display map at cutover (or on restart) without touching the score ledger.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import data from "../data.js";
const index=new Map(data.lexicon.map((w,i)=>[w.w,i]));
export function reviewId(row) { return row.fingerprint + "." + row.created_at; }
export function roomCutoff(policyFile) {
  if (!policyFile) return;
  let text;
  try {text=readFileSync(policyFile+".v5-rooms","utf8").trim();}
  catch(e){if(e.code==="ENOENT")return;throw e;}
  const at=Number(text);
  if(!Number.isSafeInteger(at) || at<=0)throw Error("Invalid room upgrade time");
  return at;
}

export async function prepareRoomReview(dbPath, cutoff, score, previous=new Map(), now=Date.now()) {
  const view=new Map();
  if (!cutoff || !dbPath || dbPath===":memory:") return view;
  const db=new DatabaseSync(dbPath,{readOnly:true});
  let rows;
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=1200");
    rows=db.prepare(`
      SELECT g.fingerprint,g.created_at,g.word,r.word AS target
      FROM rooms r JOIN room_guesses g ON r.code=g.code AND r.round_no=g.round_no
      WHERE r.mode='shared' AND r.started_at<=? AND g.created_at<=?
        AND (r.status='racing' OR (r.status='finished' AND r.finished_at>?))
        AND g.exact=0 AND g.word IS NOT NULL AND r.updated_at>=?`).all(cutoff,cutoff,cutoff,now-86400000);
  } finally { db.close(); }
  for (const r of rows) {
    const key=reviewId(r);
    if(previous.has(key)) { view.set(key,previous.get(key)); continue; }
    const targetId=index.get(r.target);
    if(!Number.isSafeInteger(targetId))throw Error("Missing active room target");
    const result=await score({targetId,word:r.word});
    if(result.exact || !Number.isFinite(result.score) || result.score<0 || result.score>=100)
      throw Error("Inconsistent historical room score");
    view.set(key,result.score);
    await new Promise(resolve=>setImmediate(resolve));
  }
  return view;
}
