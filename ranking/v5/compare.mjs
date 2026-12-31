// Local diagnostic command. Does not start an HTTP service or look up any saved answer.
import data from "../../data.js";
import { engines } from "../../server/engines.mjs";
import { isWord } from "../../server/scoring.mjs";
const [target,...words]=process.argv.slice(2);
const targetId=data.lexicon.findIndex(r=>r.w===target);
if(targetId<0 || !words.length || !words.every(isWord)){
 console.error("用法示例　node ranking/v5/compare.mjs 春节 年夜饭 全家吃年夜饭");
 process.exitCode=1;
}else{
 const {learnedScore,fifthScore}=await engines({full:true,learned:true,v5:true});
 const result=[];
 for(const word of words){
   const input={word,targetId};
   const [a,b]=await Promise.all([learnedScore(input),fifthScore(input)]);
   if(a.exact!==b.exact)throw Error("Exact-match contract changed");
   result.push({target,word,v4:a.score.toFixed(2),v5:b.score.toFixed(2),exact:b.exact});
 }
 console.log(JSON.stringify(result,null,2));
}
