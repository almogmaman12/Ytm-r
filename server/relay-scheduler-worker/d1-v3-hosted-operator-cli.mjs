// Explicit secure operator CLI. Not imported by app/CI by default. Use only
// on a persistent private workspace: an ephemeral CI-local claim does not
// constitute durable authorization across workflow reruns.
import {createHash} from 'node:crypto';
import {runD1HostedRehearsal} from './d1-v3-hosted-rehearsal.mjs';
import {readFile,open,realpath,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {readOperatorWorker,uploadOperatorWorker,invokeOperatorSetup,inspectBlankOperatorWorker,blankInspectionDiagnostic} from './d1-v3-hosted-operator.mjs';
let cliStage='arguments';
async function main(){
 const [action,planPath,approvalPath,privateDir,...rest]=process.argv.slice(2);
 if(!['inspect-blank','verify','upload','verify-setup','upload-setup','execute-setup','replace-setup','prepare-rehearsal','complete-rehearsal'].includes(action)||!planPath||!approvalPath||!privateDir||rest.length)throw Error();
 cliStage='private_directory';
 const dir=await realpath(privateDir),s=await stat(dir);if(!s.isDirectory()||(s.mode&0o077)!==0)throw Error();
 cliStage='input_parse';
 const parse=async path=>{const raw=await readFile(path,'utf8');if(raw.length>512*1024)throw Error();return JSON.parse(raw);};
 const plan=await parse(planPath),authorization=await parse(approvalPath);
 cliStage='plan_pin';
 if(!/^[a-f0-9]{64}$/.test(plan?.planDigest||'')||authorization?.planDigest!==plan.planDigest)throw Error();
 // On GitHub a newly created run must be specifically authorized after its
 // run ID exists. A rerun, different workflow, ref or run ID is refused.
 cliStage='run_pin';
 if(process.env.GITHUB_ACTIONS==='true'){
   if(process.env.GITHUB_EVENT_NAME!=='workflow_dispatch'||process.env.GITHUB_REF!=='refs/heads/main'||process.env.GITHUB_RUN_ATTEMPT!=='1'||!/^\d+$/.test(process.env.GITHUB_RUN_ID||'')||authorization.githubRunId!==process.env.GITHUB_RUN_ID||authorization.githubSha!==process.env.GITHUB_SHA||authorization.githubAction!==action||authorization.githubWorkflowRef!==process.env.GITHUB_WORKFLOW_REF)throw Error();
 }
 const token=process.env.YTMR_ISOLATED_WORKER_TOKEN,key=process.env.YTMR_ISOLATED_D1_HMAC;
 // Credentials remain only in the process environment/in-memory request.
 // Suppress all exception details, provider replies and request payloads.
 const args={plan,authorization,token,fetchImpl:globalThis.fetch};
 const claim=async proof=>{
   const handle=await open(join(dir,plan.planDigest+'.'+action+'.attempt'),'wx',0o600);
   try{await handle.writeFile(JSON.stringify(proof)+'\n');await handle.sync();}finally{await handle.close();}
   const directory=await open(dir,'r');try{await directory.sync();}finally{await directory.close();}
   return true;
 };
 cliStage='phase_pin';
 if(action==='replace-setup'&&authorization.replaceSetupVerified!==true||action!=='replace-setup'&&authorization.replaceSetupVerified===true)throw Error();
 const mode=action.endsWith('-setup')&&action!=='replace-setup'?'setup':'fixture';
 const runRehearsal=async()=>{
   const phase=action==='prepare-rehearsal'?'prepare':'complete',a=authorization,approved=a.rehearsalApproval,q=a.rehearsalQuota;
   const sha=x=>createHash('sha256').update(x).digest('hex'),same=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
   if(a.soleWriterVerified!==true||a.noRoutesOrTriggersVerified!==true||a.workerScopedTokenVerified!==true||a.freeOnly!==true||a.isolatedOnly!==true||!approved||!q||q.actualProviderMetrics!==true||q.planDigest!==plan.planDigest||q.accountDigest!==sha(a.account)||!same(q.databaseIds,a.dbIds)||!Number.isSafeInteger(q.observedAt)||Date.now()-q.observedAt>60000||q.observedAt>Date.now()||!Number.isSafeInteger(q.expiresAt)||q.expiresAt<Date.now()+30000||q.expiresAt>a.expiresAt||q.maxWorkerRequests!==32||q.maxNativeBatches!==1024||!['reservedRowsRead','reservedRowsWritten','reservedStorageBytes'].every(k=>Number.isSafeInteger(q[k])&&q[k]>0)||q.reservedRowsRead>500000||q.reservedRowsWritten>5000||q.reservedStorageBytes>50000000||!['RowsRead','RowsWritten','StorageBytes'].every(k=>Number.isSafeInteger(q['remaining'+k])&&q['remaining'+k]>=10*q['reserved'+k])||approved.rehearsalQuotaDigest!==sha(JSON.stringify(q)))throw Error();
   let costCount=phase==='complete'?a.pendingReceipt?.workerRequests:0;
   if(!Number.isSafeInteger(costCount)||costCount<0)throw Error();
   const readScope=async()=>{
      const w=await readOperatorWorker(args);
      if(w.deploymentDigest!==approved.deploymentDigest||w.url!==approved.url||w.accountDigest!==approved.accountDigest||!same(a.dbIds,approved.databaseIds)||Date.now()>=q.expiresAt)throw Error();
      if(!a.setupQuota||sha(JSON.stringify(a.setupQuota))!==approved.setupQuotaDigest||a.independentScopeVerified!==true)throw Error();
      return {...w,databases:Object.fromEntries(['app','control','authority'].map((role,i)=>[role,{id:a.dbIds[i],name:plan.descriptor.names[role]}])),startAt:a.startAt,endAt:a.endAt,observedAt:w.observedAt,setupDigest:plan.descriptor.setupDigest,setupQuota:a.setupQuota,isolated:a.isolatedOnly,freePlanVerified:a.freeOnly,scopeAuthorized:a.authorized,quotaReserveVerified:q.actualProviderMetrics,noUnrelatedBindings:w.verifiedWorkerArtifact,noProductionRoutes:a.noRoutesOrTriggersVerified};
   };
   return runD1HostedRehearsal({plan,approval:approved,key,readScope,phase,pendingReceipt:a.pendingReceipt,claimPhase:claim,
     fetchImpl:globalThis.fetch,now:Date.now,sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms)),
     reserve:async cost=>cost.workerRequests===1&&cost.nativeBatches===32&&Date.now()<q.expiresAt-15000&&++costCount<=q.maxWorkerRequests&&costCount*32<=q.maxNativeBatches,
     reserveActivation:async request=>{const r=a.activationQuota;if(!r||!Object.keys(request).every(k=>same(request[k],r[k])))throw Error();return r;}
   });
 };
 cliStage='provider_unclassified';
 const result=action==='inspect-blank'?await inspectBlankOperatorWorker(args):action.endsWith('-rehearsal')?await runRehearsal():action.startsWith('verify')?await readOperatorWorker({...args,mode}):action==='execute-setup'?await invokeOperatorSetup({...args,key,quota:authorization.quota,claimSetup:claim}):await uploadOperatorWorker({...args,key,mode,claimUpload:claim});
 cliStage='receipt_write';
 const output=await open(join(dir,plan.planDigest+'.'+action+'.receipt.json'),'wx',0o600);
 try{await output.writeFile(JSON.stringify(result)+'\n');await output.sync();}finally{await output.close();}
 const directory=await open(dir,'r');try{await directory.sync();}finally{await directory.close();}
 // Only non-secret receipt fields; never print authorization or provider errors.
 console.log(JSON.stringify(result));
}
main().catch(e=>{const diagnostic=blankInspectionDiagnostic(e);if(process.argv[2]==='inspect-blank')console.error('Isolated blank inspection: '+(diagnostic??'cli.'+cliStage));console.error('Isolated Worker operation unconfirmed. Do not retry; quarantine the exact temporary scope and inspect the retained attempt marker.');process.exitCode=1;});
