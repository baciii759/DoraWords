// The optional glosses are written once per target, without any candidate words
// or scores from the supervised datasets. The same computations serve all targets.
import data from "../../data.js";
import {readFileSync} from 'node:fs';
const dot=(a,b)=>{let x=0;for(let i=0;i<a.length;i++)x+=a[i]*b[i];return x;};
function centroid(vs) {
  const sum=new Float32Array(vs[0].length);
  for (const v of vs) for(let j=0;j<v.length;j++) sum[j]+=v[j];
  const n=Math.hypot(...sum)||1;
  return sum.map(x=>x/n);
}
function describe(scores) {
  const sorted=scores.slice().sort((a,b)=>b-a);
  return [sorted[0],sorted[0]-sorted[1],(sorted[0]+sorted[1]+sorted[2])/3,sorted.reduce((a,b)=>a+b)/sorted.length];
}
function relative(values,index,exclude){
  let sum=0,sq=0,count=0,above=0,closest=-1;
  const truth=values[index];
  for(let i=0;i<values.length;i++){
    if (i===index||i===exclude)continue;
    const v=values[i];
    sum+=v;sq+=v*v;count++;
    if(v>truth)above++;
    if(v>closest)closest=v;
  }
  const mean=sum/count;
  return [(truth-mean)/Math.sqrt(Math.max(.0001,sq/count-mean*mean)),Math.log1p(above),truth-closest];
}
const fields=name=>['top','gap','best3','mean'].map(s=>'gloss_'+name+'_'+s);
const rel=name=>['z','rank','margin'].map(s=>'gloss_'+name+'_'+s);
export const contextNames=[
  'def_bge','scene2_bge','concepts_bge','gloss_bge','gloss_word',
  'def_literal','scene_literal','cue_literal','cue_common','cue_has_part','has_cue_part',
  ...fields('bge'),...fields('word'),...fields('joint'),...fields('distinct'),
  'cue_agree','cue_both','cue_context','support_count',
  ...rel('definition'),...rel('situation'),...rel('topic'),...rel('both'),
  'reverse_gloss','two_glosses','common_gloss_tags','reverse_gloss_direct'
];
export function makeContexts(encode,vector){
 const words=new Map(data.lexicon.map((e,i)=>[e.w,i]));
 let ready;
 const uses=new Map();
 async function build(){
  const info=JSON.parse(readFileSync(new URL('./glosses.json',import.meta.url),'utf8'));
  const rows=[];
  for(const entry of data.lexicon){
    const [definition,example,tags]=info[entry.w];
    const b=await encode(definition), s=await encode(example),list=await encode(tags.join(' '));
    const cues=[],other=[];
    for(const w of tags){
      uses.set(w,(uses.get(w)||0)+1);
      cues.push(await encode(w));other.push(vector(w).v);
    }
    rows.push({definition,example,tags,b,s,list,cues,other,topic:centroid(other),center:centroid([b,s,list,...cues])});
  }
  return rows;
 }
 return async(target,guess,b,v,capture)=>{
   const rows=await(ready??=build()),id=words.get(target),user=words.get(guess),p=rows[id],q=rows[user];
   const a=p.cues.map(x=>dot(b,x)),c=p.other.map(x=>dot(v,x)),joint=a.map((x,i)=>(x+c[i])/2);
   const def=[],scene=[],topics=[],mixed=[];
   for(const r of rows){
     const d=dot(b,r.b),s=dot(b,r.s),u=dot(v,r.topic);
     def.push(d);scene.push(s);topics.push(u);mixed.push((d+s+u+dot(b,r.center))/4);
   }
   if(capture)capture.gloss=[def,scene,topics,mixed];
   const out=[
     def[id],scene[id],dot(b,p.list),dot(b,p.center),topics[id],
     +p.definition.includes(guess),+p.example.includes(guess),+p.tags.includes(guess),
     Math.log1p(uses.get(guess)||0),+p.tags.some(t=>t.includes(guess)),+p.tags.some(t=>guess.includes(t)),
     ...describe(a),...describe(c),...describe(joint),
     ...describe(joint.map((x,i)=>x/(1+.1*Math.log2(uses.get(p.tags[i])||1)))),
     +(a.indexOf(Math.max(...a))===c.indexOf(Math.max(...c))),
     Math.max(...a.map((x,i)=>Math.min(x,c[i]))),mixed[id],joint.filter(x=>x>.59).length,
     ...relative(def,id,user),...relative(scene,id,user),...relative(topics,id,user),...relative(mixed,id,user),
     q?dot(p.topic,q.topic):0,q?dot(p.center,q.center):0,q?p.tags.filter(t=>q.tags.includes(t)).length:0,
     q?+q.tags.includes(target):0
   ];
   if(out.length!==contextNames.length||!out.every(Number.isFinite))throw Error('Unexpected context features');
   return out;
 };
}
