// The persisted puzzle version selects the engine, independently of the client.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import * as ort from "onnxruntime-web";
import data from "../../data.js";
import { createEmbedder } from "../embedding.mjs";
import { createFeatures, featureNames } from "./features.mjs";
import { isGuess } from "../scoring.mjs";

const publicTerms = new Set(data.lexicon.flatMap(e=>[e.w, e.description, e.t.join(" "), ...e.t]));
const file = path => new URL(path,import.meta.url);

export async function createRankScorer(variant="lite", {diagnostics=false, sharedEmbed}={}) {
  if (!["full","lite"].includes(variant)) throw Error("Unknown ranker");
  const meta=JSON.parse(await readFile(file(variant+".json"),"utf8"));
  if (!meta.indices.every((v,i)=>meta.features[i]===featureNames[v])) throw Error("Feature mismatch");
  const bytes=await readFile(file(variant+".onnx"));
  if (createHash("sha256").update(bytes).digest("hex")!==meta.sha256) throw Error("Unexpected weights");
  const embed=sharedEmbed ?? await createEmbedder(publicTerms);
  const features=createFeatures(embed,{lite:variant==="lite"});
  const model=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
  async function run({word,targetId}) {
    const target=data.lexicon[targetId].w;
    if (target.toLowerCase()===word.toLowerCase()) return {exact:true,score:100};
    const values=await features(target,word);
    const input=Float32Array.from(meta.indices,i=>values[i]);
    const {out}=await model.run({features:new ort.Tensor("float32",input,[1,input.length])});
    const logits=out.data;
    if(logits.length!==6 || !logits.every(Number.isFinite)) throw Error("Invalid ranker result");
    const strength=1/(1+Math.exp(-logits[5]));
    const result={exact:false,score:Math.min(99.99,Math.round(strength*10000)/100)};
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
  return function enqueue(guess) {
    if (!isGuess(guess)) return Promise.reject(new Error("Invalid guess"));
    if (pending>=64) return Promise.reject(new Error("Queue full"));
    pending++;
    const task=queue.then(()=>run(guess));
    const release=()=>{ pending--; };
    queue=task.then(release,release);
    return task;
  };
}
