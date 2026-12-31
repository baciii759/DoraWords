// Isolated local preview. Existing state and gateway settings are never opened.
import {createApp} from '../../server/http.mjs';
import {engines,policyReader} from '../../server/engines.mjs';
import {fileURLToPath} from 'node:url';
const cfg=fileURLToPath(new URL('../../policy.v5.example.json',import.meta.url));
const rollout=policyReader(cfg);
if(rollout().version!=='association-v5')throw Error('V5 preview policy missing');
const models=await engines({full:true,learned:true,v5:true,preheat:true});
const app=createApp(models.legacyScore,{...models,rollout,gameProxy:null,dbPath:':memory:',accessFile:null});
app.listen(0,'127.0.0.1',()=>console.log('DoraWords V5 本地预览　http://127.0.0.1:'+app.address().port+'/'));
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>{app.close(()=>process.exit(0));app.endWatches()});
