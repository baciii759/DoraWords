import { readFileSync } from "node:fs";
import data from "../../data.js";
import { makePhrases } from "./phrases.mjs";
import { makeContexts } from "./contexts.mjs";
import { makeEvidence } from "./evidence.mjs";
import { loadWords } from "./wordvectors.mjs";
const dot = (a,b) => {let s=0; for(let i=0;i<a.length;i++) s+=a[i]*b[i]; return s;};
const avg = a => a.reduce((s,x)=>s+x,0)/Math.max(a.length,1);
const byWord = new Map(data.lexicon.map(e=>[e.w,e]));
const terms = new Set(data.lexicon.flatMap(e=>[e.w,...e.t,...e.d]));
function setSimilarity(a,b) {
  const sa=new Set(a), sb=new Set(b);
  const shared=[...sa].filter(c=>sb.has(c)).length;
  return shared/Math.max(1,sa.size+sb.size-shared);
}
function stats(v, refs) {
  const values=refs.map(x=>dot(v,x)).sort((a,b)=>b-a);
  return [values[0], avg(values.slice(0,3)),avg(values)];
}
function vectorAvg(arr, unit) {
  const out = new Float32Array(arr[0].length);
  for (const v of arr) for (let i=0;i<v.length;i++) out[i]+=v[i];
  return unit(out);
}
function subtract(v,m,unit) {
  return unit(v.map((x,i)=>x-m[i]));
}
function localInfo(x, self, other, similarity, refs) {
  let sum=0, sq=0, count=0, above=0, near=-1;
  for (const [w,vec] of refs) {
    if (w===self || w===other) continue;
    const s=dot(x,vec);
    if (s>similarity) above++;
    if (s>near) near=s;
    sum+=s; sq+=s*s; count++;
  }
  const m=sum/count;
  return [(similarity-m)/Math.sqrt(Math.max(0.001,sq/count-m*m)),Math.log1p(above),similarity-near];
}

function conceptLookup() {
  const {senses,parents,lemmas,extended}=JSON.parse(readFileSync(new URL("../../models/concepts.json",import.meta.url),"utf8"));
  const list=(table,key)=> Object.hasOwn(table,key) ? table[key] : [];
  const up=ids=>ids.flatMap(id=>list(parents,id));
  const common=(a,b)=>+a.some(s=>b.includes(s));
  return (a,b)=>{
    const sa=list(senses,a), sb=list(senses,b);
    const pa=up(sa), pb=up(sb);
    const alias=common(sa,sb);
    const hierarchy=common(pa,sb)||common(pb,sa);
    const indirect=common(up(pa),sb)||common(up(pb),sa);
    const sibling=common(pa,pb);
    const la=list(lemmas,a),lb=list(lemmas,b);
    const direct=common(la,lb);
    const tokenShare=common(la.flatMap(t=>t.split(" ")),lb.flatMap(t=>t.split(" ")));
    const ea=list(extended,a),eb=list(extended,b);
    const p1=up(ea),p2=up(eb);
    const translatedAlias=common(ea,eb), translatedHyper=common(ea,p2)||common(eb,p1);
    const translatedFar=common(up(p1),eb)||common(up(p2),ea);
    return [alias,hierarchy,indirect,sibling,Math.max(alias,hierarchy,indirect),
      direct, tokenShare, translatedAlias, translatedHyper, translatedFar, common(p1,p2),
      Math.max(alias,direct,translatedAlias,hierarchy,translatedHyper)];
  };
}

export const featureNames=[
  'word','centered','word_topic','word_mean','word_top','word_top3','word_tag_mean',
  'near_z','near_logrank','near_gap','guess_to_domain','guess_knows','target_knows',
  'bge','bge_desc','bge_scene','bge_peak','bge_top3','bge_mean',
  'overlap','containment','length_ratio','shared_first','shared_last',
  'lexical_gap','scene_gap','topic_disagreement','consensus','contextual_match',
  'alias','hierarchy','indirect','sibling','concept','lemma','lemma_part','syn_translated','hyp_translated','hyp2_translated',
  'siblings_translated','combined','head','modifier','word_extra','same_tail_ratio','cross_pos','same_first','prefix_contains'
];

export function createFeatures(encode, { lite = false, learned = false, signals } = {}) {
  const {vector,mean,unit,lookup}= lite ? {} : loadWords();
  const concepts = conceptLookup();
  const cached=new Map();
  function wordVec(w) {
    if (cached.has(w)) return cached.get(w);
    const info=vector(w);
    if (terms.has(w)) cached.set(w,info);
    return info;
  }
  const refs = lite ? [] : data.lexicon.map(e=>[e.w,wordVec(e.w).v]);
  const profiles = new Map();
  async function prepare(e) {
    if (profiles.has(e.w)) return profiles.get(e.w);
    const extra = {};
    if (!lite) {
      const tags = e.t.map(t=>wordVec(t).v);
      const domains = e.d.map(t=>wordVec(t).v);
      Object.assign(extra,{w:wordVec(e.w),tags,topic:vectorAvg(tags,unit),domain:vectorAvg(domains,unit)});
    }
    const bge = await encode(e.w);
    const desc = await encode(e.description || e.w);
    const scene=await encode(e.t.join(" "));
    const bv=[];
    for(const t of e.t) bv.push(await encode(t));
    const ret={...extra,bge,desc,scene,bv};
    profiles.set(e.w,ret);
    return ret;
  }
  const evidence = lite ? null : makeEvidence(prepare, wordVec);
  const context = learned ? makeContexts(encode,wordVec) : null;
  const additional=signals?.({lookup,wordVec,refs,mean,unit,concepts});
  const phrases = learned ? makePhrases(prepare) : null;
  return async function features(target,guess, extended=false) {
    const profile = await prepare(byWord.get(target));
    const statics = new Array(13).fill(0);
    if (!lite) {
      const x=wordVec(guess), y=profile.w, v=x.v;
      const word=dot(v,y.v);
      const contextual=dot(v,profile.topic);
      const domain=dot(v,profile.domain);
      const centered=dot(subtract(v,mean,unit),subtract(y.v,mean,unit));
      const near=localInfo(v,guess,target,word,refs);
      statics.splice(0,13,word, centered, contextual, avg([contextual,domain]), ...stats(v,profile.tags),
        ...near, domain, x.known, y.known);
    }
    const [word,,contextual]=statics;
    const b=await encode(guess);
    const semantic=dot(b,profile.bge), scene=dot(b,profile.scene);
    const overlap=setSimilarity(target,guess);
    const containment=+(target.includes(guess)||guess.includes(target));
    const f = [
      ...statics,
      semantic, dot(b,profile.desc), scene, ...stats(b,profile.bv),
      overlap,containment, Math.min(target.length,guess.length)/Math.max(target.length,guess.length),
      +(target[0]===guess[0]), +(target.at(-1)===guess.at(-1)),
      semantic-word,semantic-scene, word-contextual, Math.min(semantic,word), Math.min(scene,contextual),
      ...concepts(target,guess), +(guess.endsWith(target)), +(guess.startsWith(target)),
      +(guess.length>target.length), +(target.at(-1)===guess.at(-1))*overlap,
      +(target[0]===guess.at(-1)||target.at(-1)===guess[0]),+(target[0]===guess[0])*overlap,
      +(guess.startsWith(target))*target.length/guess.length
    ];
    if (f.length!==featureNames.length || !f.every(Number.isFinite)) throw Error("Invalid scoring features");
    if (extended && learned) {
      const capture=additional && extended==="v5" ? {} : null;
      const clues=await evidence(target,guess,f,b,profile,capture);
      const situations=await context(target,guess,b,wordVec(guess).v,capture);
      const lexical=await phrases(target,guess);
      const base=f.concat(clues,situations,lexical);
      return capture ? {base,...additional(target,guess,profile,f,capture,lexical,b)} : base;
    }
    return f;
  };
}
