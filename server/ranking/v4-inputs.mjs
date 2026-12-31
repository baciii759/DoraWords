import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import data from '../../data.js';
import { featureNames } from './features.mjs';
import { evidenceNames } from './evidence.mjs';
import { contextNames } from './contexts.mjs';
import { phraseNames } from './phrases.mjs';

const fields=featureNames.concat(evidenceNames);
const logits=[...'NCFHS'].map(x=>'relation_'+x).concat('rank_v2');
export const trainingNames=fields.concat(logits,contextNames,phraseNames);
export function joinFeatures(extended,scores) {
  const row=extended.slice(0,fields.length).concat(Array.from(scores),extended.slice(fields.length));
  if (row.length!==trainingNames.length||!row.every(Number.isFinite)) throw Error('Unexpected learned model inputs');
  return row;
}

export const hash=buf=>createHash('sha256').update(buf).digest('hex');
export const local=name=>new URL(name,import.meta.url);
export function fixedTexts(){
  const gloss=JSON.parse(readFileSync(local('glosses.json'),'utf8'));
  const words=new Set();
  for(const e of data.lexicon){
    const [definition,example,tags]=gloss[e.w];
    for(const t of [e.w,e.description,e.t.join(' '),...e.t,definition,example,tags.join(' '),...tags]){
      if(t)words.add(t);
    }
  }
  return [...words];
}

// Only static words and glosses are pre-encoded. Free text always goes through
// the shared encoder and never extends this cache.
export function fixedEncoder(encode,meta) {
  const terms=fixedTexts();
  const bytes=readFileSync(local('references.f32'));
  if(hash(JSON.stringify(terms))!==meta.termsHash || hash(bytes)!==meta.referenceHash ||
     hash(JSON.stringify(data.lexicon))!==meta.lexiconHash || bytes.length!==terms.length*2048 ||
     hash(readFileSync(local('glosses.json')))!==meta.glossHash)throw Error('Static glossary mismatch');
  const table=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
  const index=new Map(terms.map((t,i)=>[t,table.subarray(i*512,(i+1)*512)]));
  return async word=>index.get(word)??encode(word);
}
