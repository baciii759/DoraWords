import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import data from "../data.js";
import { createEmbedder } from "./embedding.mjs";
import { createScorer } from "./scoring.mjs";

// Version changes for existing puzzles require an explicit opt-in.
export function policyReader(file) {
  return function policy() {
    if (!file) return {};
    try {
      const {practice,dailyFrom,version,upgradeActive,rooms} = JSON.parse(readFileSync(file, "utf8"));
      return {practice: practice === true, dailyFrom, version, upgradeActive: upgradeActive === true, rooms: rooms === true};
    } catch {
      // Stop new assignments if the policy becomes unavailable. Existing games stay pinned.
      return {};
    }
  };
}

export async function engines({full=false,preheat=false,learned=false,v5=false}={}) {
  if (v5) learned=true;
  if (learned&&!full) throw Error("Full scorer needed for V4");
  if (!full) return {legacyScore: await createScorer()};
  const hash = createHash("sha256").update(readFileSync(new URL("../models/concepts.json",import.meta.url))).digest("hex");
  if (hash !== "e363f16cf13acd4c22878accefdfd9fad2f38ca711c3e9643b716f9a6410763c") throw Error("Unexpected concept index");
  const {createRankScorer}=await import("./ranking/scorer.mjs");
  const publicWords = new Set(data.lexicon.flatMap(e=>[e.w,e.description,e.t.join(" "),...e.t]));
  const sharedEmbed = await createEmbedder(publicWords);
  const v1 = await createScorer({sharedEmbed});
  const v2 = await createRankScorer("full",{sharedEmbed,learned,v5});
  if (learned) await v2({targetId:0,word:data.lexicon[1].w},{useLearned:true});
  if (v5) await v2({targetId:0,word:data.lexicon[1].w},{useFifth:true});
  if (preheat) {
    // Build all reference profiles before taking traffic. Never guesses from a player's save.
    for (const [targetId] of data.lexicon.entries()) {
      await v2({word:data.lexicon[(targetId+1)%data.lexicon.length].w,targetId});
      if (targetId%8===0) await new Promise(resolve=>setImmediate(resolve));
    }
  }
  // All scoring versions share the same ONNX session. Serialize calls without changing engine on error.
  let tail=Promise.resolve(), pending=0;
  const queue=fn=>args=>{
    if(pending>=64) return Promise.reject(new Error("Queue full"));
    pending++;
    const p=tail.then(()=>fn(args));
    const release=()=>{pending--;};
    tail=p.then(release,release);
    return p;
  };
  return {
    legacyScore:queue(v1),
    fullScore:queue(v2),
    associationScore:queue(guess=>v2(guess,{association:true})),
    ...(v5 ? {fifthScore:queue(guess=>v2(guess,{useFifth:true}))}:{}),
    ...(learned ? {
      learnedScore:queue(guess=>v2(guess,{useLearned:true})),
      compareScores:queue(guess=>v2(guess,{useLearned:true,compare:true}))
    } : {})
  };
}
