// Aggregate the same static reference similarities computed for V4, without
// evaluating a neural scorer for every puzzle. No query or identity is cached.
import {cardNames,cardSimilarity} from "./v5-cards.mjs";
import data from "../../data.js";
import { readFileSync } from "node:fs";
const words=data.lexicon, byTerm=new Map(words.map((r,i)=>[r.w,i]));
const dot=(a,b)=>{let z=0;for(let i=0;i<a.length;i++)z+=a[i]*b[i];return z};
const average=a=>a.reduce((s,v)=>s+v,0)/Math.max(a.length,1);
const channels=['static','direct','definition','tags','domain','mix','gloss','example','keywords','joint'];
const summaries=['mean','sigma','p90','best','gap','tail'];
export const backgroundNames=[
  ...channels.flatMap(k=>summaries.map(m=>'distribution_'+k+'_'+m)),
  'length','whole','distinct','alpha','digit','phraseFreq','inList','inDictionary','wordCenter',
  'spanCount','spanCoverage','spanLogMass','spanAgreement','spanDominance','spanEnd','spanPeak'
];
export const extraNames=[
  'span_target','span_context','span_tag','span_gloss','span_direct_z','span_joint',
  'span_avg','span_best_margin','span_tag_hit','span_gloss_hit','span_definition_hit',
  'span_best_coverage','span_topic_gap','span_direct_share','span_concept',
  'part_to_descriptor','tag_to_part','shared_tag_content','evidence_density',
  'both_context_z','coherent_z','combined_z','centered_tags','centered_best',
  'tag_center_margin','word_bg_contrast','word_lex_center','contextual_hint',
  'specific_consensus','joint_tags_overlap','full_cue','full_term','similar_to_title',
  'tag_char_idf','gloss_char_idf','in_gloss_phrases','centered_consensus',...cardNames
];

function describe(a, i) {
  let sum=0,sq=0;
  for(const x of a){sum+=x;sq+=x*x;}
  const m=sum/a.length,dev=Math.sqrt(Math.max(1e-4,sq/a.length-m*m));
  const sorted=Float64Array.from(a).sort();
  const top=sorted.at(-1),p90=sorted[Math.floor(.9*sorted.length)];
  return {z:(a[i]-m)/dev,center:a[i]-m,top,
    dist:[m,dev,p90,top,top-sorted.at(-2),top-p90]};
}
function matchFraction(text, pieces) {
  const covered=new Set();
  for(const term of pieces){
    if(term.length<2)continue;
    for(let i=text.indexOf(term);i>=0;i=text.indexOf(term,i+1))
      for(let j=i;j<i+term.length;j++)covered.add(j);
  }
  return covered.size/text.length;
}
export function makeSignals({lookup,wordVec,refs,mean,unit,concepts}) {
  const cards=cardSimilarity(wordVec);
  const gloss=JSON.parse(readFileSync(new URL('glosses.json',import.meta.url)));
  const charUse=new Map();
  const center=v=>unit(v.map((x,i)=>x-mean[i]));
  const refMean=new Float64Array(200);
  for(const [,v] of refs)for(let i=0;i<v.length;i++)refMean[i]+=v[i]/refs.length;
  const infos=words.map(e=>{
    const [def,ex,cues]=gloss[e.w];
    const all=new Set([...e.t,...cues]);
    const chars=new Set([...all].join('')+e.w);
    for(const c of chars)charUse.set(c,(charUse.get(c)||0)+1);
    const tokens=[...all].filter(t=>t.length>=2);
    const tagVectors=e.t.map(t=>wordVec(t).v);
    const extra=cues.map(t=>wordVec(t).v);
    const centered=[...tagVectors,...extra].map(center);
    return {e,tagVectors,extra,centered,tokens,all,chars,definition:e.description+def+ex,desc:def+ex};
  });
  function overlap(g,chars){
    const common=[...new Set(g)].filter(c=>chars.has(c));
    return common.reduce((s,c)=>s+Math.log((words.length+2)/(1+(charUse.get(c)||0))),0)/g.length;
  }
  return function signals(target,g,profile,fr,obs,lex,embedding) {
    const id=byTerm.get(target),p=infos[id],u=wordVec(g),v=u.v;
    const arrays=[refs.map(([,r])=>dot(r,v)),...obs.sim.map(m=>words.map(e=>m[e.w])),...obs.gloss];
    const desc=arrays.map(a=>describe(a,id));
    const [direct,bge,def,scene,topic,mix,meaning,example,tags,comp]=desc;
    const centered=center(v),cTags=p.centered.map(t=>dot(t,centered));
    // Multi-character spans are compared to the target, its context and cues.
    // A person's name never confers a bonus by itself.
    const parts=[];
    for(let i=0;i<g.length-1;i++){
      for(let k=g.length;k>=i+2;k--){
        if(i===0&&k===g.length)continue;
        const s=g.slice(i,k),w=lookup(s);
        if(!w)continue;
        if(!parts.some(other=>other.start<=i && other.end>=k))parts.push({s,w,start:i,end:k});
        break;
      }
    }
    let mass=0;
    const stats=parts.map(({s,w,start,end})=>{
      const d=dot(w,profile.w.v),c=dot(w,profile.topic);
      const tag=Math.max(...p.tagVectors.map(t=>dot(t,w))),gl=Math.max(...p.extra.map(t=>dot(t,w)));
      const val=.30*d+.30*c+.20*tag+.20*gl;
      const scale=s.length/g.length;
      mass+=s.length**3;
      return {s,start,end,scale,d,c,tag,gl,val,center:d-dot(w,refMean),
        match:+p.e.t.includes(s),cue:+p.all.has(s),inDef:+p.definition.includes(s),
        alias:concepts(s,target).at(-1),sim:dot(v,w)};
    });
    const peak=k=>stats.length?Math.max(...stats.map(s=>s[k])):0;
    const high=stats.slice().sort((a,b)=>b.val-a.val),best=high[0];
    const portions=matchFraction(g,p.tokens),inverse=average(p.tokens.map(w=>+(w.includes(g)&&w!==g)));
    const meanTag=average(cTags),maxTag=Math.max(...cTags);
    const jointChars=new Set(p.desc);
    const q=[
      ...desc.flatMap(s=>s.dist),g.length,u.known,new Set(g).size/g.length,
      +/[a-z]/i.test(g),+/[0-9]/.test(g),lex[1],lex[3],+byTerm.has(g),dot(v,refMean),
      parts.length,peak('scale'),Math.log1p(mass),average(stats.map(s=>s.sim)),peak('sim'),
      +parts.some(s=>s.end===g.length),peak('scale')**2
    ];
    const extra=[
      peak('d'),peak('c'),peak('tag'),peak('gl'),peak('center'),peak('val'),average(stats.map(s=>s.val)),
      best?best.val-(high[1]?.val??best.val):0,peak('match'),peak('cue'),peak('inDef'),
      best?.scale??0,peak('val')-fr[2],best?best.d*best.scale:0,peak('alias'),
      +p.definition.includes(g),inverse,portions,average(stats.map(s=>s.cue)),
      Math.min(comp.z,mix.z),Math.min(direct.z,bge.z),average([meaning.z,example.z,def.z,scene.z,tags.z,topic.z]),
      meanTag,maxTag,maxTag-meanTag,direct.center,fr[1]-direct.center,Math.max(meaning.z,example.z),
      Math.min(Math.max(bge.z,def.z,scene.z),Math.max(direct.z,topic.z,tags.z)),
      +p.all.has(g),+p.tokens.some(t=>g!==t&&g.endsWith(t)),+g.endsWith(target),+p.e.w.includes(g),
      overlap(g,p.chars),overlap(g,jointChars),+p.desc.includes(g),Math.min(bge.center,direct.center),...cards(target,g,embedding,v,parts)
    ];
    if(extra.length!==extraNames.length||q.length!==backgroundNames.length||
        !extra.every(Number.isFinite)||!q.every(Number.isFinite))throw Error("Invalid V5 signals");
    return {extra,query:q};
  };
}
