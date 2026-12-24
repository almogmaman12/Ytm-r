'use strict';
// EXPERIMENTAL: journal hints are a cost optimization ONLY. Not a writer
// fence, checkpoint certificate, or authority to trust an incomplete replica.
// No production callers until a transactional journal and review are complete.
const {schemas,schemaVersion,canonicalKey,canonicalRow}=require('./cloud-portable');
const MAX_EVENTS=1024,MAX_KEYS=1024,MAX_BYTES=256*1024;
const maxCursor=(1n<<63n)-1n;
const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const cursor=value=>typeof value==='string'&&/^(0|[1-9]\d{0,18})$/.test(value)&&BigInt(value)<=maxCursor;
const exact=(v,fields)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));

// A revision gap, unknown table/schema, corrupt hint, bulk/truncate event,
// or excessive hint log disables this fast path. Exact string revision values
// avoid precision loss. Even a contiguous validated journal might omit rows:
// the final full target verification is mandatory regardless of hints.
function planHints({base,current,journal,changed}){
  try{
    if(!cursor(base)||!cursor(current)||BigInt(current)<=BigInt(base)||!Array.isArray(journal)||journal.length>MAX_EVENTS||
      BigInt(journal.length)!==BigInt(current)-BigInt(base)||!Array.isArray(changed)||
      changed.length>Object.keys(schemas).length||new Set(changed).size!==changed.length||changed.some(name=>!Object.hasOwn(schemas,name)))return null;
    const candidates=new Map(),changedSet=new Set(changed);let rev=BigInt(base),bytes=0,total=0;
    for(const entry of journal){
      if(!exact(entry,['schema','revision','keys'])||entry.schema!==schemaVersion||!cursor(entry.revision)||BigInt(entry.revision)!==++rev||
        !Array.isArray(entry.keys)||entry.keys.length>MAX_KEYS)return null;
      for(const item of entry.keys){
        if(!exact(item,['table','key'])||!Object.hasOwn(schemas,item.table)||++total>MAX_KEYS)return null;
        const key=canonicalKey(item.table,item.key),encoded=JSON.stringify([item.table,key]);
        bytes+=Buffer.byteLength(encoded);if(bytes>MAX_BYTES)return null;
        if(changedSet.has(item.table))candidates.set(encoded,Object.freeze({table:item.table,key:Object.freeze(key)}));
      }
    }
    if(changed.some(table=>![...candidates.values()].some(c=>c.table===table)))return null;
    return Object.freeze([...candidates.values()]);
  }catch{return null;}
}
function rowFor(table,key,row){
  if(row===null)return null;
  const value=canonicalRow(table,row);
  const got=canonicalKey(table,Object.fromEntries(schemas[table].keys.map(k=>[k,value[k]])));
  if(JSON.stringify(got)!==JSON.stringify(key))throw Error('Unexpected candidate row');
  return value;
}

// Integration contract: the caller already holds the source+target guard
// transactions, has computed full source/target proofs, and has fenced the
// target against application writes. withSavepoint must execute and roll back
// the entire work on a thrown error, and propagate rollback/transport errors
// distinctly. A failed or uncertain rollback MUST abort outer copy; we do
// not catch arbitrary DB errors or attempt a second write after a lost ACK.
// verifyTarget() must freshly compute the existing full target digest,
// including all schema/row checks, *inside* that savepoint (and ordinary copy
// uses that same verifier). Expected digest must be computed from the actual
// locked source transaction, never from the journal. No callback commits,
// elects, or publishes a proof. A positive result is evidence for the existing
// router to verify, not promotion eligibility.
async function copyWithHints({base,current,journal,changed,expectedDigest,readSource,readTarget,removeTarget,insertTarget,withSavepoint,verifyTarget,ordinaryCopy}){
  if(!digest(expectedDigest)||[readSource,readTarget,removeTarget,insertTarget,withSavepoint,verifyTarget,ordinaryCopy].some(fn=>typeof fn!=='function'))throw Error('Invalid checkpoint optimizer');
  const candidate=planHints({base,current,journal,changed});
  const incomplete=Error('Hint comparison mismatch');
  let stats={candidateReads:0,removed:0,inserted:0,fullVerifications:0};
  async function compare(){
    stats.fullVerifications++;
    return await verifyTarget()===expectedDigest;
  }
  if(candidate){
    try{
      let verified=false;
      await withSavepoint(async()=>{
        const delta=[];
        for(const {table,key} of candidate){
          const [source,target]=await Promise.all([readSource(table,key),readTarget(table,key)]);stats.candidateReads+=2;
          const from=rowFor(table,key,source),to=rowFor(table,key,target);
          if(JSON.stringify(from)!==JSON.stringify(to))delta.push({table,key,from,to});
        }
        // Remove all changed old keys first, so unique-key swaps cannot
        // cause an intermediate constraint violation on another changed row.
        for(const item of delta)if(item.to){await removeTarget(item.table,item.key);stats.removed++;}
        for(const item of delta)if(item.from){await insertTarget(item.table,item.from);stats.inserted++;}
        if(!await compare())throw incomplete;
        verified=true;
      });
      if(!verified)throw Error('Missing checkpoint verification');
      return {...stats,method:'hints',eligible:false};
    }catch(error){
      if(error!==incomplete)throw error; // fail closed on uncertainty
    }
  }
  await ordinaryCopy();
  if(!await compare())throw Error('Checkpoint verification failed');
  return {...stats,method:'ordinary',eligible:false};
}
module.exports={planHints,copyWithHints};
