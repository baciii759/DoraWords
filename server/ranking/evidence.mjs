// Contrast a guess with the target's cues and the rest of the static lexicon.
// No player identifiers, previously submitted words or example scores are inputs.
import data from "../../data.js";
const entries = new Map(data.lexicon.map(e => [e.w,e]));
const groups = new Map();
const uses = new Map();
for (const e of data.lexicon) {
  if (!groups.has(e.c)) groups.set(e.c, new Set());
  groups.get(e.c).add(e.w);
  for (const t of new Set(e.t)) uses.set(t,(uses.get(t)||0)+1);
}
const dot = (a,b) => {
  let x=0;
  for (let i=0;i<a.length;i++) x+=a[i]*b[i];
  return x;
};
const average = v => v.length?v.reduce((a,b)=>a+b,0)/v.length:0;
const peak = v => v.length?Math.max(...v):0;
const common = (a,b) => [...new Set(a)].filter(c=>b.includes(c)).length;
function stats(v) {
  const ordered = v.slice().sort((a,b)=>b-a);
  return [peak(v),average(ordered.slice(0,3)),average(v),ordered.length>1 ? ordered[0]-ordered[1] : 0];
}

// The same ordered blocks are used in training and inference.
const statsNames = (name) => ['peak','best3','mean','margin'].map(s=>name+'_'+s);
const contrastNames = (name) => ['z','logrank','gap','group','specific'].map(s=>name+'_'+s);
export const evidenceNames = [
  't_length','g_length','has_tag','tag_frequency','tag_position','number_of_cues',
  'tag_contains','guess_contains_tag','tag_char_fraction','tag_char_max','tag_char_other','in_definition',
  'definition_char_fraction','in_domain','has_reverse','same_theme','overlap_cues','overlap_domains',
  'reverse_tag','reverse_definition','symmetric_scene','symmetric_tags',
  ...statsNames('combined_tag'), ...statsNames('discriminative_tag'),
  ...statsNames('no_form_tag'),'best_unshared_word','best_unshared_bge','strongest_joint',
  'shared_peak','tag_theme_delta','word_theme_delta','desc_delta','combined_contrast',
  ...contrastNames('direct_bge'), ...contrastNames('definition_bge'),
  ...contrastNames('context_bge'), ...contrastNames('context_word'), ...contrastNames('mixed')
];
function contrast(values, targetName, excluded) {
  const group = groups.get(entries.get(targetName).c);
  const own = values[targetName];
  let total=0, sum2=0, n=0, above=0, high=-1, inGroup=0, g=0, outGroup=0;
  for (const e of data.lexicon) {
    if (e.w===targetName||e.w===excluded) continue;
    const v=values[e.w];
    n++;total+=v;sum2+=v*v;
    if(v>own)above++;
    if(v>high)high=v;
    if(group.has(e.w)){inGroup+=v;g++;}
    else outGroup+=v;
  }
  const mu=total/n;
  const std=Math.sqrt(Math.max(0.0001,sum2/n-mu*mu));
  return [(own-mu)/std,Math.log1p(above),own-high,
    (inGroup/g-outGroup/(n-g))/std,(own-inGroup/g)/std];
}
export function makeEvidence(prepare, wordVec) {
  let references;
  async function getAll() {
    const all=[];
    for(const entry of data.lexicon) all.push([entry.w,await prepare(entry)]);
    return all;
  }
  return async (target,guess,f,b,profile,capture) => {
    const e=entries.get(target),other=entries.get(guess);
    const v=wordVec(guess).v;
    const wt=profile.tags.map(q=>dot(v,q));
    const bt=profile.bv.map(q=>dot(b,q));
    const joint=wt.map((w,i)=>(w+bt[i])/2);
    const overlap=e.t.map(t=>common(t,guess));
    const unshared=joint.map((x,i)=>i).filter(i=>!overlap[i]);
    const discriminative=joint.map((x,i)=>x/(1+.10*Math.log2(uses.get(e.t[i])||1)));
    const present=e.t.includes(guess);
    const others=other?await prepare(other):null;
    const rest=[...new Set(guess)].filter(c=>!target.includes(c));
    const all=await (references??=getAll());
    const sim=Array.from({length:5},()=>Object.create(null));
    for (const [w,p] of all) {
      const a=dot(b,p.bge), d=dot(b,p.desc), s=dot(b,p.scene), c=dot(v,p.topic);
      sim[0][w]=a;sim[1][w]=d;sim[2][w]=s;sim[3][w]=c;
      sim[4][w]=(a+d+s+c+dot(v,p.w.v))/5;
    }
    if(capture)capture.sim=sim;
    const out=[
      target.length,guess.length,+present,Math.log1p(uses.get(guess)||0),
      present?1/(e.t.indexOf(guess)+1):0,e.t.length,
      +e.t.some(t=>t!==guess&&t.includes(guess)),+e.t.some(t=>t!==guess&&guess.includes(t)),
      common(e.t.join(''),guess)/guess.length,peak(overlap)/guess.length,
      common(e.t.join(''),rest)/Math.max(rest.length,1),+e.description.includes(guess),
      common(e.description,guess)/guess.length,+e.d.includes(guess),+!!other,+(other?.c===e.c),
      other?common(other.t,e.t):0,other?common(other.d,e.d):0,
      +(other?.t.includes(target)??false),+(other?.description.includes(target)??false),
      others?dot(profile.scene,others.scene):0,others?dot(profile.topic,others.topic):0,
      ...stats(joint),...stats(discriminative),...stats(unshared.map(i=>joint[i])),
      peak(unshared.map(i=>wt[i])),peak(unshared.map(i=>bt[i])),
      peak(joint.map((x,i)=>Math.min(wt[i],bt[i]))),
      +(wt.indexOf(peak(wt))===bt.indexOf(peak(bt))),
      f[2]-f[10],f[0]-f[10],f[14]-f[13],peak(joint)-(f[13]+f[0])/2,
      ...sim.flatMap(values=>contrast(values,target,guess))
    ];
    if(out.length!==evidenceNames.length||!out.every(Number.isFinite))throw Error('Invalid contrast features');
    return out;
  };
}
