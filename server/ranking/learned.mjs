import { readFile } from "node:fs/promises";
import * as ort from "onnxruntime-web";
import { fixedEncoder, hash, local, trainingNames, joinFeatures } from "./v4-inputs.mjs";
import { phraseSha } from "./phrases.mjs";

export function calibrate(value, knots) {
  const score=100*value;
  for (let i=1;i<knots.length;i++) {
    const [right,hi]=knots[i];
    if (score>right) continue;
    const [left,lo]=knots[i-1];
    return (lo + (hi-lo)*(score-left)/(right-left))/100;
  }
  return value;
}

export async function createLearnedHead(encode,base) {
  const meta=JSON.parse(await readFile(local("association-v4.json"),"utf8"));
  const weights=await readFile(local("association-v4.onnx"));
  if(meta.version!=="association-v4" || meta.baseHash!==base.sha256 || base.labels!=="NCFHS" ||
     hash(weights)!==meta.sha256 || meta.phraseHash!==phraseSha ||
     JSON.stringify(meta.features)!==JSON.stringify(trainingNames)) throw Error("Incompatible V4 artifacts");
  const curve=meta.calibration;
  if (!Array.isArray(curve)||curve.length<2||curve[0][0]!==0||curve[0][1]!==0||
      curve.at(-1)[0]!==100||curve.at(-1)[1]!==100||
      curve.some(([x,y],i)=>!Number.isFinite(x+y)||(i>0&&(x<=curve[i-1][0]||y<=curve[i-1][1]))))
    throw Error("Invalid V4 calibration");
  const encoder=fixedEncoder(encode,meta);
  const model=await ort.InferenceSession.create(weights,{executionProviders:["wasm"]});
  async function score(fields,logits) {
    const features=Float32Array.from(joinFeatures(fields,logits));
    const {strength}=await model.run({features:new ort.Tensor("float32",features,[1,features.length])});
    const raw=strength.data[0];
    if (!Number.isFinite(raw)||raw<0||raw>1) throw Error("Invalid V4 prediction");
    return calibrate(raw,curve);
  }
  return {encoder,score};
}
