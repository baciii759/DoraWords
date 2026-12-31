// The persisted puzzle version selects the engine, independently of the client.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import * as ort from "onnxruntime-web";
import data from "../../data.js";
import { createEmbedder } from "../embedding.mjs";
import { createFeatures, featureNames } from "./features.mjs";
import { associationStrength } from "./association.mjs";
import { isGuess } from "../scoring.mjs";

const publicTerms = new Set(data.lexicon.flatMap(e=>[e.w, e.description, e.t.join(" "), ...e.t]));
const file = path => new URL(path,import.meta.url);

export async function createRankScorer(variant="lite", {diagnostics=false, sharedEmbed, learned=false, v5=false}={}) {
  if (!["full","lite"].includes(variant)) throw Error("Unknown ranker");
  const meta=JSON.parse(await readFile(file(variant+".json"),"utf8"));
  if (!meta.indices.every((v,i)=>meta.features[i]===featureNames[v])) throw Error("Feature mismatch");
  const bytes=await readFile(file(variant+".onnx"));
  if (createHash("sha256").update(bytes).digest("hex")!==meta.sha256) throw Error("Unexpected weights");
  const embed=sharedEmbed ?? await createEmbedder(publicTerms);
  if (learned && variant!=="full") throw Error("V4 requires the full base");
  const head=learned ? await (await import("./learned.mjs")).createLearnedHead(embed,meta) : null;
  if (v5 && !head) throw Error("V5 requires the shared full features");
  const next=v5 ? await (await import("./v5-head.mjs")).createFifthHead() : null;
  const features=createFeatures(head?.encoder??embed,{lite:variant==="lite",learned,signals:next?.signals});
  const model=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
  async function run({word,targetId}, association, useLearned, compare, useFifth) {
    const target=data.lexicon[targetId].w;
    if (target.toLowerCase()===word.toLowerCase()) {
      return compare ? {exact:true,score:100,previous:100,baseline:100} : {exact:true,score:100};
    }
    // Only the submitted word can finish a puzzle. An extracted span is evidence only.
    const view=useFifth ? next.content(word) : word;
    const packet=await features(target,view,useFifth?"v5":useLearned);
    const values=useFifth ? packet.base : packet;
    const input=Float32Array.from(meta.indices,i=>values[i]);
    const {out}=await model.run({features:new ort.Tensor("float32",input,[1,input.length])});
    const logits=out.data;
    if(logits.length!==6 || !logits.every(Number.isFinite)) throw Error("Invalid ranker result");
    const strength=useFifth ? await next.score(packet,logits)
      : useLearned ? await head.score(values,logits)
      : association ? associationStrength(logits,values) : 1/(1+Math.exp(-logits[5]));
    const display = x=>Math.min(99.99,Math.round(x*10000)/100);
    const result={exact:false,score:display(strength)};
    if (compare) return { ...result, previous:display(associationStrength(logits,values)),
      baseline:display(1/(1+Math.exp(-logits[5]))) };
    // Internal only. Raw similarity is needed for the old client's response check.
    result.cosine=values[featureNames.indexOf('bge')];
    if(diagnostics) {
      result.relation=meta.labels[logits.indexOf(Math.max(...logits.subarray(0,5)))];
      result.logit=logits[5];
    }
    return result;
  }
  let queue=Promise.resolve(),pending=0;
  await embed(data.lexicon[0].w);
  return function enqueue(guess, {association=false,useLearned=false,compare=false,useFifth=false}={}) {
    if (useFifth && (!next||association||compare||useLearned)) return Promise.reject(new Error("Invalid V5 configuration"));
    if (compare && !useLearned) return Promise.reject(new Error("V4 comparison unavailable"));
    if (useLearned && (!head||association)) return Promise.reject(new Error("Invalid V4 configuration"));
    if (association && variant!=="full") return Promise.reject(new Error("Full features required"));
    if (!isGuess(guess)) return Promise.reject(new Error("Invalid guess"));
    if (pending>=64) return Promise.reject(new Error("Queue full"));
    pending++;
    const task=queue.then(()=>run(guess,association,useLearned,compare,useFifth));
    const release=()=>{ pending--; };
    queue=task.then(release,release);
    return task;
  };
}
