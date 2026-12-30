import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { wordHash } from "../server/ranking/wordvectors.mjs";

const location = path=>new URL('../models/'+path,import.meta.url);
const hash=buf=>createHash('sha256').update(buf).digest('hex');
await mkdir(location('training/'),{recursive:true});
const sources = {
 'light.bin':['https://huggingface.co/shibing624/text2vec-word2vec-tencent-chinese/resolve/b7b9fccfd5dd34cfc340607c58986ac2970e3a13/light_Tencent_AILab_ChineseEmbedding.bin',wordHash],
 'training/omw.zip':['https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/omw-1.4.zip','3b941e664852f3297b6040236626065796a2aaf7d7f9eec8779a3beaa1096c2d'],
 'training/wordnet.zip':['https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/wordnet.zip','cbda5ea6eef7f36a97a43d4a75f85e07fccbb4f23657d27b4ccbc93e2646ab59'],
 'training/cedict.zip':['https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.zip','80baf12fa58a09e08fdabc57e60a6c1f933edee5d3529bec8f39140ae66ab28d']
};
const requested=process.argv.includes('--dictionary') ? Object.keys(sources).slice(1):['light.bin'];
for (const path of requested) {
 const [url,expected]=sources[path];
 const file=location(path);
 let existing;
 try{existing=await readFile(file)}catch(e){if(e.code!=='ENOENT')throw e;}
 if(existing && hash(existing)===expected){console.log('Verified',path);continue;}
 if(existing) throw Error('Unexpected local file. Move it before downloading: '+path);
 const response=await fetch(url,{signal:AbortSignal.timeout(240000)});
 if(!response.ok)throw Error(path+' HTTP '+response.status);
 const bytes=Buffer.from(await response.arrayBuffer());
 if(hash(bytes)!==expected)throw Error('Upstream has changed; use the packaged concept index. SHA-256 mismatch: '+path);
 const tmp=location(path+'.'+process.pid+'.tmp');
 try{await writeFile(tmp,bytes);await rename(tmp,file);} finally{await rm(tmp,{force:true});}
 console.log('Verified',path);
}
