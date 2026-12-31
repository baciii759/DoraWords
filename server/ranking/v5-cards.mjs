import {readFileSync} from 'node:fs';
import data from '../../data.js';
const publicFile=name=>readFileSync(new URL(name,import.meta.url));
const categories=['alias','purpose','setting'];
const fields=['hit','partial','contains','overlap','idf','embMax','vecMax','embMean','vecMean',
  'jointMax','joint3','jointMean','jointGap','jointClear','twoSources','peakSame','partJoint',
  'lexicalCue','inverse','z','rank','distance','summary','crossBge','crossW'];
export const cardNames=[...categories.flatMap(k=>fields.map(f=>'card_'+k+'_'+f)),
  'card_topMatch','card_topMargin','card_bothStrong','card_overallRank','card_overallZ','card_symmetric',
  'card_contrast','card_reverse','card_twoHop','card_supported'];
const dot=(a,b)=>{let s=0;for(let j=0;j<a.length;j++)s+=a[j]*b[j];return s;};
const avg=a=>a.reduce((x,y)=>x+y,0)/Math.max(a.length,1);
function unit(v){
 let ss=0;
 for(const x of v)ss+=x*x;
 const scale=1/(Math.sqrt(ss)||1);
 return v.map(x=>x*scale);
}
function center(vs) {
 const c=new Float32Array(vs[0].length);
 for (const a of vs)for(let k=0;k<c.length;k++)c[k]+=a[k];
 return unit(c);
}
function relative(values,id) {
 let n=0,s=0,sq=0,better=0,other=-1;
 const val=values[id];
 for(let j=0;j<values.length;j++){
  if(j===id)continue;
  const x=values[j];n++;s+=x;sq+=x*x;if(x>val)better++;other=Math.max(other,x);
 }
 return [(val-s/n)/Math.sqrt(Math.max(.0001,sq/n-(s/n)**2)), Math.log1p(better),val-other];
}
export function cardSimilarity(wordVec) {
 const profiles=JSON.parse(publicFile('cards-v5.json'));
 const raw=publicFile('cards-v5.i8');
 const lex=data.lexicon;
 const terms=[...new Set(lex.flatMap(e=>profiles[e.w].flat()))];
 if(raw.length!==terms.length*512)throw Error('Card table mismatch');
 const vectors=new Map(terms.map((s,i)=>[s,unit(Float32Array.from(new Int8Array(raw.buffer,raw.byteOffset+i*512,512)))]));
 const popularity=new Map(),owners=new Map();
 const idOf=new Map(lex.map((e,i)=>[e.w,i]));
 const rows=lex.map((e,id)=>{
  const lists=profiles[e.w];
  if(lists.length!==3||lists.some(l=>l.length<2))throw Error('Incomplete semantic cards');
  const all=new Set(lists.flat());
  for(const w of all){
    popularity.set(w,(popularity.get(w)||0)+1);
    if(!owners.has(w))owners.set(w,[]);
    owners.get(w).push(id);
  }
  const groups=lists.map(tags=>{
   const emb=tags.map(w=>vectors.get(w)),wv=tags.map(w=>wordVec(w).v);
   return {tags,emb,wv,b: center(emb),v:center(wv),chars:new Set(tags.join(''))};
  });
  return {all,groups};
 });
 return function similarities(target,guess,b,v,parts) {
  const id=idOf.get(target),peer=idOf.get(guess),row=rows[id],reciprocal=rows[peer];
  const values=[],tops=[],mixture=new Float64Array(rows.length);
  let common=0;
  for(let a=0;a<3;a++){
   const own=row.groups[a];
   const dist=new Float64Array(rows.length);
   let cb,cw;
   for(let i=0;i<rows.length;i++){
     const p=rows[i].groups[a];
     const bSim=dot(b,p.b),vSim=dot(v,p.v);
     if(i===id){cb=bSim;cw=vSim;}
     dist[i]=.6*bSim+.4*vSim;
     mixture[i]+=dist[i]/3;
   }
   const hit=own.tags.includes(guess);
   const part=own.tags.some(t=>t.length>=2&&t!==guess&&guess.includes(t));
   const contains=guess.length>=2&&own.tags.some(t=>t!==guess&&t.includes(guess));
   const overlap=[...new Set(guess)].filter(c=>own.chars.has(c)).length/guess.length;
   const bge=own.emb.map(x=>dot(x,b)),wrd=own.wv.map(x=>dot(x,v));
   const eb=Math.max(...bge),ew=Math.max(...wrd);
   const joint=bge.map((x,k)=>.54*x+.46*wrd[k]);
   const order=joint.slice().sort((a,b)=>b-a);
   const clear=joint.filter((_,k)=>![...own.tags[k]].some(x=>guess.includes(x)));
   const both=Math.max(...bge.map((x,k)=>Math.min(x,wrd[k])));
   const partScores=parts.flatMap(({w})=>own.wv.map(y=>dot(w,y)));
   let echoes=0;
   if(reciprocal)for(const tag of own.tags)if(reciprocal.all.has(tag))echoes++;
   common+=echoes;
   values.push(+hit,+part,+contains,overlap,hit?1/(popularity.get(guess)||1):0,
    eb,ew,avg(bge),avg(wrd),order[0],avg(order.slice(0,3)),avg(order),order[0]-order[1],
    clear.length?Math.max(...clear):0,both,+(bge.indexOf(eb)===wrd.indexOf(ew)),
    partScores.length?Math.max(...partScores):0,+own.tags.some(t=>t.length>1&&guess.endsWith(t)),
    +(reciprocal?.groups[a].tags.includes(target)??false),...relative(dist,id),dist[id],cb,cw);
   tops.push(order[0]);
  }
  const [z,rank]=relative(mixture,id);
  const sorted=tops.slice().sort((x,y)=>y-x);
  const alternatives=(owners.get(guess)||[]).filter(k=>k!==id).map(k=>dot(rows[k].groups[1].b,row.groups[1].b));
  values.push(sorted[0],sorted[0]-sorted[1],sorted[1],rank,z,common,
    sorted[0]-mixture[id],+(reciprocal?.all.has(target)??false),
    alternatives.length?Math.max(...alternatives):0,+row.all.has(guess));
  if (values.length!==cardNames.length || !values.every(Number.isFinite))throw Error("Invalid card signals");
  return values;
 };
}
