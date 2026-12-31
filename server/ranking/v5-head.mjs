import * as ort from 'onnxruntime-web';
import {hash,joinFeatures} from './v4-inputs.mjs';
import {makeSignals} from './v5-signals.mjs';
import {pairNames,backgroundNames,cfg,bytes} from './v5-inputs.mjs';
import {makeUtteranceReader} from './utterance.mjs';


export async function createFifthHead() {
  const meta=cfg('association-v5.json'),network=bytes('association-v5.onnx');
  const names=[...pairNames,...backgroundNames];
  if(meta.version!=="association-v5" || meta.sha256!==hash(network) ||
     JSON.stringify(names)!==JSON.stringify(meta.features)) throw Error('Unexpected V5 network');
  for(const f of ['cards-v5.i8','cards-v5.json','utterance-v5.json','full.onnx','association-v4.json']){
    if(hash(bytes(f))!==meta.weights[f])throw Error('Invalid V5 component '+f);
  }
  const content=makeUtteranceReader(cfg('utterance-v5.json'));
  const model=await ort.InferenceSession.create(network,{executionProviders:['wasm']});
  async function score({base,extra,query},logits) {
    const v=Float32Array.from([...joinFeatures(base,logits),...extra,...query]);
    if(v.length!==names.length||!v.every(Number.isFinite))throw Error('Invalid V5 inputs');
    const {strength}=await model.run({features:new ort.Tensor('float32',v,[1,v.length])});
    const raw=strength.data[0];
    if(!Number.isFinite(raw)||raw<0||raw>1)throw Error('Invalid V5 output');
    return raw;
  }
  return {signals:makeSignals,content,score};
}
