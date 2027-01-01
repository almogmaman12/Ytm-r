// Isolated grouped-only native response metering. No extra native SQL,
// provider call or quota rebate. Cloudflare retries read-only execution up
// to two extra times: https://developers.cloudflare.com/d1/best-practices/retry-queries/
import atomic from './cloud-atomic.js';
const nat=x=>Number.isSafeInteger(x)&&x>=0,positive=x=>nat(x)&&x>0;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const ensure=x=>{if(!x)throw Error('Grouped D1 metering unconfirmed; no retry');};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const roles=['app','control','authority'],MAX_STORAGE=500000000,MAX_PROVIDER_ATTEMPTS=3;
const empty=()=>({nativeBatches:0,statements:0,rowsRead:0,rowsWritten:0,chargedRowsRead:0,chargedRowsWritten:0,observedAttemptCount:0,attemptsUnknownStatements:0,sizeAfterUnknownStatements:0,sizeAfterMaxByRole:Object.fromEntries(roles.map(r=>[r,null]))});
export function validateGroupedNativeCaps(x){
 ensure(hex(x?.budgetDigest)&&positive(x.maxRowsRead)&&x.maxRowsRead<=500000&&positive(x.maxRowsWritten)&&x.maxRowsWritten<=5000&&positive(x.initialStorageUpperBytes)&&x.initialStorageUpperBytes<=MAX_STORAGE&&positive(x.setupStorageBytes)&&x.setupStorageBytes<=MAX_STORAGE&&positive(x.maxStorageGrowthBytes)&&x.maxStorageGrowthBytes<=MAX_STORAGE);
 return {budgetDigest:x.budgetDigest,maxRowsRead:x.maxRowsRead,maxRowsWritten:x.maxRowsWritten,initialStorageUpperBytes:x.initialStorageUpperBytes,setupStorageBytes:x.setupStorageBytes,maxStorageGrowthBytes:x.maxStorageGrowthBytes};
}
const storageCeiling=(caps,ordinal)=>Math.min(MAX_STORAGE,caps.initialStorageUpperBytes+caps.setupStorageBytes+(ordinal+1)*caps.maxStorageGrowthBytes);
export function groupedNativeMeter(caps,phase){
 const fixed=validateGroupedNativeCaps(caps),sum=empty();let pending=null;
 ensure(phase&&nat(phase.ordinal)&&phase.ordinal<32&&typeof phase.id==='string');
 const storageLimit=storageCeiling(fixed,phase.ordinal);
 const oneRowGroup=phase.id==='group-5'&&Array.isArray(phase.operations)&&phase.operations.map(x=>x.name).join(',')==='saveLayoutIfCurrent,createShare,readShare';
 // Enforce the independently derived source envelope before dispatch, not
 // simply a measured local count. Any changed closed sequence that exceeds
 // these conservative maxima requires separate review, not an implicit cap.
 const named=phase.kind==='named_group',batchCaps={app:oneRowGroup?18:named?15:6,control:2,authority:named?32:4};
 const appStatementCap=oneRowGroup?11:named?15:29,appTotalCap=oneRowGroup?198:named?107:174;
 const roleBatches={app:0,control:0,authority:0};let appStatements=0;
 function before(role,ops){
  const n=ops.length;
  ensure(pending===null&&roles.includes(role)&&positive(n)&&n<=100&&sum.nativeBatches<32&&roleBatches[role]<batchCaps[role]);
  ensure(role==='app'?n<=appStatementCap&&appStatements+n<=appTotalCap:role==='control'?n<=3:n<=2);
  const mutating=ops.some(o=>!/^\s*SELECT\b/i.test(o.sql));
  // First statement is exact native scope/schema proof. Other statements
  // are closed synthetic operations and singleton native guards.
  const reads=ops.map((_,i)=>role==='app'?(i===0?256:128):role==='control'?(i===0?128:192):128);
  const read=reads.reduce((a,b)=>a+b,0)*MAX_PROVIDER_ATTEMPTS;
  // Even if a provider retry classification rolls back unexpected writes,
  // don't assume rolled-back work is free. Charge three times the static
  // mutation bound. Group-5 has only two one-row writes + writer tickets.
  const write=(mutating?(role==='app'?(oneRowGroup?28:63):role==='control'?14:0):0)*MAX_PROVIDER_ATTEMPTS;
  ensure(!mutating||role!=='authority');
  ensure(sum.chargedRowsRead+read<=fixed.maxRowsRead&&sum.chargedRowsWritten+write<=fixed.maxRowsWritten);
  pending={role,n,reads,read,write};
 }
 function after(role,n,response){
  ensure(pending&&pending.role===role&&pending.n===n&&atomic.denseArray(response)&&response.length===n);
  let reads=0,writes=0,chargedRead=0,knownAttempts=0,unknownAttempts=0,unknownSize=0,sizeMax=sum.sizeAfterMaxByRole[role];
  for(let i=0;i<response.length;i++){
   const m=response[i]?.meta;
   ensure(m&&Object.hasOwn(m,'rows_read')&&Object.hasOwn(m,'rows_written')&&nat(m.rows_read)&&nat(m.rows_written));
   let attempts=MAX_PROVIDER_ATTEMPTS;
   if(Object.hasOwn(m,'total_attempts')){
    ensure(positive(m.total_attempts)&&m.total_attempts<=MAX_PROVIDER_ATTEMPTS);attempts=m.total_attempts;knownAttempts+=attempts;
   }else unknownAttempts++;
   // Metadata may count only successful execution, not failed attempts.
   // Use full static per-statement bound x actual attempts, or worst 3 if
   // attempts absent. Never infer zero or subtract observed counters.
   const statementCeiling=pending.reads[i]*attempts;
   ensure(m.rows_read<=statementCeiling);
   chargedRead+=statementCeiling;reads+=m.rows_read;writes+=m.rows_written;
   ensure(nat(reads)&&nat(writes)&&chargedRead<=pending.read&&writes<=pending.write);
   if(Object.hasOwn(m,'size_after')){
    ensure(positive(m.size_after)&&m.size_after<=storageLimit);
    sizeMax=sizeMax===null?m.size_after:Math.max(sizeMax,m.size_after);
   }else unknownSize++;
  }
  roleBatches[role]++;if(role==='app')appStatements+=n;sum.nativeBatches++;sum.statements+=n;sum.rowsRead+=reads;sum.rowsWritten+=writes;
  sum.chargedRowsRead+=chargedRead;sum.chargedRowsWritten+=pending.write;
  sum.observedAttemptCount+=knownAttempts;sum.attemptsUnknownStatements+=unknownAttempts;sum.sizeAfterUnknownStatements+=unknownSize;sum.sizeAfterMaxByRole[role]=sizeMax;
  ensure(nat(sum.rowsRead)&&nat(sum.rowsWritten)&&sum.rowsRead<=sum.chargedRowsRead&&sum.rowsWritten<=sum.chargedRowsWritten&&sum.chargedRowsRead<=fixed.maxRowsRead&&sum.chargedRowsWritten<=fixed.maxRowsWritten);
  pending=null;
 }
 function snapshot(){ensure(pending===null);return Object.freeze({version:2,...fixed,storageLimit,...sum,sizeAfterMaxByRole:Object.freeze({...sum.sizeAfterMaxByRole})});}
 return Object.freeze({before,after,snapshot});
}
export function meteredGroupedD1(binding,role,meter){
 ensure(typeof binding?.withSession==='function'&&meter&&typeof meter.before==='function'&&typeof meter.after==='function');
 return async batch=>{
  const ops=atomic.checked(batch),session=binding.withSession('first-primary');
  meter.before(role,ops);
  const response=await session.batch(ops.map(({sql,params})=>{const stmt=session.prepare(sql);return params.length?stmt.bind(...params):stmt;}));
  ensure(atomic.denseArray(response,item=>item?.success===true&&atomic.resultRows(item.results)&&item.results.every(row=>Object.values(row).every(v=>v===null||typeof v==='string'||typeof v==='number'&&Number.isFinite(v)&&(!Number.isInteger(v)||Number.isSafeInteger(v)))))&&response.length===ops.length);
  meter.after(role,ops.length,response);return response.map(r=>r.results);
 };
}
const meterFields=['version','budgetDigest','maxRowsRead','maxRowsWritten','initialStorageUpperBytes','setupStorageBytes','maxStorageGrowthBytes','storageLimit','nativeBatches','statements','rowsRead','rowsWritten','chargedRowsRead','chargedRowsWritten','observedAttemptCount','attemptsUnknownStatements','sizeAfterUnknownStatements','sizeAfterMaxByRole'];
export function checkGroupedNativeMeter(m,caps,phase,{complete=false}={}){
 const fixed=validateGroupedNativeCaps(caps),limit=phase.nativeLimit,storageLimit=storageCeiling(fixed,phase.ordinal);
 ensure(exact(m,meterFields)&&m.version===2&&Object.keys(fixed).every(k=>m[k]===fixed[k])&&m.storageLimit===storageLimit&&positive(m.nativeBatches)&&m.nativeBatches<=(complete?limit:limit-1)&&positive(m.statements)&&m.statements>=m.nativeBatches&&m.statements<=100*m.nativeBatches&&nat(m.rowsRead)&&nat(m.rowsWritten)&&nat(m.chargedRowsRead)&&nat(m.chargedRowsWritten)&&m.rowsRead<=m.chargedRowsRead&&m.rowsWritten<=m.chargedRowsWritten&&m.chargedRowsRead<=fixed.maxRowsRead&&m.chargedRowsWritten<=fixed.maxRowsWritten);
 ensure(nat(m.attemptsUnknownStatements)&&m.attemptsUnknownStatements<=m.statements&&nat(m.observedAttemptCount)&&m.observedAttemptCount>=m.statements-m.attemptsUnknownStatements&&m.observedAttemptCount<=MAX_PROVIDER_ATTEMPTS*(m.statements-m.attemptsUnknownStatements)&&nat(m.sizeAfterUnknownStatements)&&m.sizeAfterUnknownStatements<=m.statements&&exact(m.sizeAfterMaxByRole,roles)&&roles.every(r=>m.sizeAfterMaxByRole[r]===null||positive(m.sizeAfterMaxByRole[r])&&m.sizeAfterMaxByRole[r]<=storageLimit));
 ensure(m.sizeAfterUnknownStatements<m.statements||roles.every(r=>m.sizeAfterMaxByRole[r]===null));
 if(m.sizeAfterUnknownStatements<m.statements)ensure(roles.some(r=>positive(m.sizeAfterMaxByRole[r])));
 return m;
}
export function checkGroupedNativeCompletion(prefix,full,caps,phase){
 checkGroupedNativeMeter(prefix,caps,phase);checkGroupedNativeMeter(full,caps,phase,{complete:true});
 // Final receipt+state progression batch = scope guard + exactly 2 statements,
 // maximum three provider read attempts and conservative write charge.
 ensure(full.nativeBatches===prefix.nativeBatches+1&&full.statements===prefix.statements+3&&full.rowsRead>=prefix.rowsRead&&full.rowsRead-prefix.rowsRead<=1536&&full.rowsWritten>=prefix.rowsWritten&&full.rowsWritten-prefix.rowsWritten<=42&&full.chargedRowsRead-prefix.chargedRowsRead>=512&&full.chargedRowsRead-prefix.chargedRowsRead<=1536&&full.chargedRowsWritten===prefix.chargedRowsWritten+42);
 ensure(full.observedAttemptCount>=prefix.observedAttemptCount&&full.attemptsUnknownStatements>=prefix.attemptsUnknownStatements&&full.sizeAfterUnknownStatements>=prefix.sizeAfterUnknownStatements&&full.sizeAfterUnknownStatements-prefix.sizeAfterUnknownStatements<=3&&full.attemptsUnknownStatements-prefix.attemptsUnknownStatements<=3);
 const newKnown=3-(full.attemptsUnknownStatements-prefix.attemptsUnknownStatements),newAttempts=full.observedAttemptCount-prefix.observedAttemptCount;
 ensure(newAttempts>=newKnown&&newAttempts<=MAX_PROVIDER_ATTEMPTS*newKnown);
 if(full.sizeAfterUnknownStatements-prefix.sizeAfterUnknownStatements<3)ensure(positive(full.sizeAfterMaxByRole.control));
 ensure(['app','authority'].every(r=>full.sizeAfterMaxByRole[r]===prefix.sizeAfterMaxByRole[r])&&(prefix.sizeAfterMaxByRole.control===null||positive(full.sizeAfterMaxByRole.control)&&full.sizeAfterMaxByRole.control>=prefix.sizeAfterMaxByRole.control));
 return full;
}
