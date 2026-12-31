import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import data from '../../data.js';

export const phraseSha='0042c11360729f78f7681dd223673e0309b4eb32adace9095649fdae20b3e4cc';
export const phraseNames=['target_freq','guess_freq','freq_delta','is_frequent','joined_frequent',
  'target_degree','together','as_compound','neighbors','other_count','share','place','specificity',
  'tag_count','related_tag_max','related_tag_avg','related_phrase_max','related_phrase_avg'].map(x=>'lex_'+x);
const targets = new Map(data.lexicon.map((e,i)=>[e.w,i]));
const cues=new Map();
for (const [i,e] of data.lexicon.entries()) {
  for (const t of new Set(e.t)) {
    if (!cues.has(t)) cues.set(t,[]);
    cues.get(t).push(i);
  }
}
function dot(a,b) {
  let n=0;
  for (let i=0;i<a.length;i++)n+=a[i]*b[i];
  return n;
}

export function makePhrases(prepare) {
  const bytes=readFileSync(new URL('../../models/phrases.bin',import.meta.url));
  if(createHash('sha256').update(bytes).digest('hex')!==phraseSha)throw Error("Unexpected word index");
  const n=bytes.readUInt32LE(4), m=bytes.readUInt32LE(8), len=bytes.readUInt32LE(12);
  if(bytes.toString('ascii',0,4)!=='DWP1'||m!==targets.size)throw Error('Bad word index header');
  const base=16+4*m, start=base+12*(n+1), blocks=start+len;
  function lookup(word) {
    const key=Buffer.from(word);
    let lo=0,hi=n-1;
    while(lo<=hi){
      const idx=(lo+hi)>>>1;
      const pos=base+idx*12;
      const a=start+bytes.readUInt32LE(pos);
      const b=start+bytes.readUInt32LE(pos+12);
      const order=bytes.compare(key,0,key.length,a,b);
      if(order===0)return pos;
      if(order<0)lo=idx+1;else hi=idx-1;
    }
    return -1;
  }
  const rank=offset=>offset<0?1000000:bytes.readUInt32LE(offset+8);
  const freq=i=>Math.log1p(rank(i))/14;
  return async function phrases(target,guess){
    const p=lookup(guess);
    const ix=targets.get(target);
    const zt=freq(lookup(target)),zg=freq(p);
    const others=[];
    let count=0,exact=0,total=0;
    if(p>=0) {
      const end=blocks+bytes.readUInt32LE(p+16);
      for(let k=blocks+bytes.readUInt32LE(p+4);k<end;k+=4) {
        const j=bytes.readUInt16LE(k),both=bytes.readUInt16LE(k+2);
        const hits=both & 32767;
        if(j===ix){count=Math.min(127,hits);exact=both>>>15}
        else {others.push([j,hits]);total+=hits}
      }
    }
    const better=others.filter(([,c])=>c>count).length;
    const related=others.sort((a,b)=>b[1]-a[1]).slice(0,5).map(([i])=>i);
    const terms=cues.get(guess)||[];
    async function profileStats(group) {
      const values=[];
      const a=await prepare(data.lexicon[ix]);
      for (const i of group) {
        if(i===ix)continue;
        const b=await prepare(data.lexicon[i]);
        values.push(.35*dot(a.bge,b.bge)+.4*dot(a.scene,b.scene)+.25*dot(a.desc,b.desc));
      }
      return [Math.max(0,...values),values.reduce((x,y)=>x+y,0)/Math.max(values.length,1)];
    }
    return [zt,zg,zt-zg,+(rank(p)<1000000),
      +(rank(lookup(target+guess))<1000000||rank(lookup(guess+target))<1000000),
      Math.log1p(bytes.readUInt32LE(16+4*ix)),Math.log1p(count),exact,
      Math.log1p(others.length+(count>0)),Math.log1p(total),count/(1+total),
      count?1/(1+better):0,Math.log1p(count)*zg,Math.log1p(terms.length),
      ...await profileStats(terms),...await profileStats(related)];
  };
}
