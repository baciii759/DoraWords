import { readFileSync } from "node:fs";
import * as ort from "onnxruntime-web";
import { fixedEncoder, joinFeatures, trainingNames, hash } from "./v4-inputs.mjs";
import { createFeatures } from "./features.mjs";
import { extraNames, backgroundNames, makeSignals } from "./v5-signals.mjs";
export const pairNames=[...trainingNames,...extraNames];
export {backgroundNames};
export const bytes=name=>readFileSync(new URL(name,import.meta.url));
export const cfg=name=>JSON.parse(bytes(name));
export async function makeExtractor(encode) {
  const origin=cfg("full.json"),meta=cfg("association-v4.json"),raw=bytes("full.onnx");
  if(hash(raw)!==origin.sha256||origin.sha256!==meta.baseHash)throw Error("Unexpected base");
  const encoder=fixedEncoder(encode,meta);
  const fn=createFeatures(encoder,{learned:true,signals:makeSignals});
  const network=await ort.InferenceSession.create(raw,{executionProviders:["wasm"]});
  return async function extract(t,g) {
    const {base,query,extra}=await fn(t,g,"v5");
    const x=Float32Array.from(origin.indices,i=>base[i]);
    const {out}=await network.run({features:new ort.Tensor("float32",x,[1,x.length])});
    const pair=joinFeatures(base,out.data).concat(extra);
    return {pair,query};
  };
}
