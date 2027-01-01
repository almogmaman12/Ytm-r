'use strict';
// Gated shadow replication only. No authority token or routing method is
// exposed. Source and target must be independently fenced by their caller.
const {createHash,randomUUID}=require('node:crypto');
const {schemas,canonicalRow,statements,schemaVersion,migration,sqliteBulkStatement}=require('./cloud-portable');
const names=Object.keys(schemas).sort();
const infrastructure=new Set(['ytmr_writer_v1','ytmr_monitor_v1','ytmr_layout_replica_v1','ytmr_outbox_v1','ytmr_portable_writer_guard_v1','ytmr_portable_writer_ticket_v1']);
function unknownShadowTable(name){return typeof name!=='string'||(/^ytmr_.*_v[0-9]/i.test(name)&&!names.includes(name)&&!infrastructure.has(name));}
const knownShadowTableSql=[...names,...infrastructure].map(name=>{if(!/^[a-z0-9_]+$/.test(name))throw Error('Invalid shadow schema name');return "'"+name+"'";}).join(',');
const hash=value=>createHash('sha256').update(value).digest('hex');
const marker='ytmr_shadow_checkpoint';
const key=(name,row)=>Object.fromEntries(schemas[name].keys.map(k=>[k,row[k]]));
const sql=(sql,...params)=>({sql,params});
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const tokenId=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const exactFields=(obj,list)=>obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===list.length&&list.every(key=>Object.hasOwn(obj,key));
const epoch=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
function provision(){
  // Explicit provisioning for an empty, isolated shadow only. Missing state
  // during synchronization must never be treated as an empty database.
  return [
    sql('CREATE TABLE '+marker+' (id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL,manifest TEXT NOT NULL)'),
    sql("INSERT INTO "+marker+" VALUES (1,'new','{}')")
  ];
}
// A verified shadow may share a database with unrelated archive/cache tables,
// but it must not be able to cascade deletes or trigger writes into those
// tables. Recheck this dependency fence in the very SAME atomic target
// batch as every mirror mutation; metadata from an earlier request alone
// is not sufficient. Reject writer-guard infrastructure on every target.
const shadowNames=[...names,marker],indexNames=Object.values(schemas).flatMap(t=>Object.keys(t.indexes||{}));
const guardedTargets=new WeakSet();
function sqliteShadowGuard(){
  const params=[...shadowNames,...shadowNames,...shadowNames,...shadowNames,...indexNames];
  let n=0;const list=a=>a.map(()=>'?'+(++n)).join(',');
  const sourceNames=list(shadowNames),foreignNames=list(shadowNames),triggers=list(shadowNames),indexTables=list(shadowNames),indexes=list(indexNames);
  return sql(`SELECT CASE WHEN
    (SELECT COUNT(*) FROM sqlite_schema WHERE type='table')>1000
    -- Each predicate constrains the same schema catalog; one EXISTS with
    -- an OR of the unchanged predicates avoids redundant catalog scans.
    OR EXISTS(SELECT 1 FROM sqlite_schema WHERE
      (type='table' AND lower(name) GLOB 'ytmr_*_v[0-9]*'
        AND name COLLATE BINARY NOT IN (${knownShadowTableSql}))
      -- The stale-token CAS depends on the provisioned NOT NULL constraint.
      OR (lower(name)='ytmr_shadow_checkpoint' AND (type<>'table' OR sql IS NOT ?${n+1}))
      OR lower(name) IN ('ytmr_portable_writer_guard_v1','ytmr_portable_writer_ticket_v1','portable_election_fixture_receipt','ytmr_writer_guard','ytmr_writer_v1')
      OR (type='trigger' AND lower(tbl_name) IN (${triggers}))
      OR (type='index' AND sql IS NOT NULL AND lower(tbl_name) IN (${indexTables}) AND lower(name) NOT IN (${indexes})))
    OR EXISTS(SELECT 1 FROM sqlite_schema s JOIN pragma_foreign_key_list(s.name) f
      WHERE s.type='table' AND (lower(s.name) IN (${sourceNames}) OR lower(f."table") IN (${foreignNames})))
    THEN json_extract('unsafe shadow dependencies','$') ELSE 1 END AS shadow_safe`,...params,provision()[0].sql);
}
function guardedShadowTarget(target){
  if(!target||!['d1','turso'].includes(target.provider)||guardedTargets.has(target))return target;
  const safe={...target,run:async ops=>{
    let result;
    try{result=await target.run([sqliteShadowGuard(),...ops]);}
    catch(e){throw e;}
    if(!Array.isArray(result)||result.length!==ops.length+1||result[0]?.length!==1||
      ![1,'1'].includes(result[0][0]?.shadow_safe))throw Error('Shadow dependency check unconfirmed');
    return result.slice(1);
  }};
  guardedTargets.add(safe);return safe;
}
// Verify the shadow DDL, not merely that known SELECTs happen to work.
// Unknown application tables fail closed until a portable schema version is
// explicitly added. The few infrastructure tables are never copied.

const primaryTypes={text:'text',int16:'smallint',int32:'integer',int64:'bigint',json:'jsonb',uuid:'uuid',date:'date',timestamp:'timestamp with time zone',bytea:'bytea'};
async function verifySchema(adapter,budget) {
  if(!budget())throw Error('Replica budget reserved');
  if(adapter.provider==='postgres'){
    const [columns]=await adapter.run([sql(`SELECT table_name,column_name,data_type,is_nullable
      FROM information_schema.columns WHERE table_schema=current_schema() AND table_name ~* '^ytmr_[a-z0-9_]+_v[0-9]+$'`)]);
    if(!Array.isArray(columns)||columns.length>1000)throw Error('Invalid portable schema');
    for(const name of names){
      const fields=columns.filter(col=>col.table_name===name),expected=schemas[name].columns;
      if(fields.length!==Object.keys(expected).length||fields.some(col=>{
        const type=expected[col.column_name];
        return !type||primaryTypes[type.replace(/\?$/,'')]!==col.data_type||
          (type.endsWith('?')?'YES':'NO')!==col.is_nullable;
      }))throw Error('Invalid portable schema');
    }
    if(columns.some(col=>!names.includes(col.table_name)&&!infrastructure.has(col.table_name)))throw Error('Unknown application table');
  }else if(['d1','turso'].includes(adapter.provider)){
    const [rows]=await adapter.run([sql("SELECT name,tbl_name,type,sql FROM sqlite_schema WHERE lower(name) GLOB 'ytmr_*' AND type IN ('table','index')")]);
    if(!Array.isArray(rows)||rows.length>1000)throw Error('Invalid portable schema');
    for(const {sql:ddl} of migration(schemaVersion,adapter.provider)){
      const name=/^CREATE (?:TABLE|INDEX) IF NOT EXISTS "([^"]+)"/.exec(ddl)?.[1];
      const matches=rows.filter(row=>row.name===name);
      if(matches.length!==1||matches[0].sql!==ddl.replace(' IF NOT EXISTS',''))throw Error('Invalid portable schema');
    }
    if(rows.some(row=>row.type==='table'&&unknownShadowTable(row.name)))throw Error('Unknown application table');
  }else throw Error('Unknown portable provider');
}
function compareKeys(name,a,b){
  for(const k of schemas[name].keys){
    const delta=Buffer.compare(Buffer.from(String(a[k])),Buffer.from(String(b[k])));
    if(delta)return delta;
  }
  return 0;
}
const highVolumeTables=new Set(['ytmr_device_activity_v1','ytmr_listening_sessions_v1','ytmr_ops_events_v1',
  'ytmr_ops_latency_v1','ytmr_connections_v1','ytmr_ops_metrics_v1','ytmr_usage_v1','ytmr_relay_sessions_v1']);
async function inventory(adapter,budget=()=>true){
  const scanPageSize=adapter.scanPageSize??128;
  if(!Number.isSafeInteger(scanPageSize)||scanPageSize<128||scanPageSize>512)throw Error('Invalid portable scan page size');
  await verifySchema(adapter,budget);
  const rows=new Map(),digests={};
  let bytes=0,count=0;
  for(const name of names){
    const table=statements(adapter.provider,name),data=new Map();
    const pageSize=highVolumeTables.has(name)?scanPageSize:128;
    let after=null;
    do{
      if(!budget())throw Error('Replica budget reserved');
      const [page]=await adapter.run([table.page(after,pageSize)]);
      if(!Array.isArray(page)||page.length>pageSize)throw Error('Invalid page');
      for(const item of page){
        const value=canonicalRow(name,item),encoded=JSON.stringify(value);
        bytes+=Buffer.byteLength(encoded);
        if(bytes>32*1024*1024||++count>100000)throw Error('Shadow capacity exceeded');
        const next=key(name,value);
        if(after&&compareKeys(name,after,next)>=0)throw Error('Unordered portable page');
        after=next;
        const id=JSON.stringify(after);
        if(data.has(id))throw Error('Repeated primary key');
        data.set(id,{value,digest:hash(encoded)});
      }
      if(page.length<pageSize)break;
    }while(true);
    digests[name]=hash(JSON.stringify([...data].map(([id,r])=>[id,r.digest]).sort(([a],[b])=>a<b?-1:a>b?1:0)));
    rows.set(name,data);
  }
  return {rows,digests,digest:hash(JSON.stringify([schemaVersion,digests])),count};
}
// Re-validate a captured in-process inventory before any await or remote
// writes. The caller must capture it inside a source-owned sealed transaction;
// this structure and digest validation is not an ownership check.
function validateCaptured(captured){
  if(!exactFields(captured,['rows','digests','digest','count'])||!(captured.rows instanceof Map)||
    captured.rows.size!==names.length||!exactFields(captured.digests,names)||!digest(captured.digest)||
    !Number.isSafeInteger(captured.count)||captured.count<0||captured.count>100000)throw Error('Invalid captured inventory');
  const rows=new Map(),digests={};let count=0,bytes=0;
  for(const name of names){
    const incoming=captured.rows.get(name),data=new Map();
    if(!(incoming instanceof Map))throw Error('Invalid captured inventory');
    for(const [id,item] of incoming){
      if(!exactFields(item,['value','digest'])||!digest(item.digest))throw Error('Invalid captured inventory');
      const value=canonicalRow(name,item.value),encoded=JSON.stringify(value),h=hash(encoded);
      bytes+=Buffer.byteLength(encoded);
      if(bytes>32*1024*1024||++count>100000)throw Error('Shadow capacity exceeded');
      if(id!==JSON.stringify(key(name,value))||h!==item.digest)throw Error('Invalid captured inventory');
      data.set(id,{value,digest:h});
    }
    digests[name]=hash(JSON.stringify([...data].map(([id,r])=>[id,r.digest]).sort(([a],[b])=>a<b?-1:a>b?1:0)));
    if(digests[name]!==captured.digests[name])throw Error('Invalid captured inventory');
    rows.set(name,data);
  }
  const body=hash(JSON.stringify([schemaVersion,digests]));
  if(body!==captured.digest||count!==captured.count)throw Error('Invalid captured inventory');
  return {rows,digests,digest:body,count};
}
async function inspect(target){
  const [[r]]=await target.run([sql('SELECT token,manifest FROM '+marker+' WHERE id=1')]);
  if(!r)throw Error('Missing shadow checkpoint');
  if(typeof r.manifest!=='string'||Buffer.byteLength(r.manifest)>1024)throw Error('Invalid shadow checkpoint');
  let manifest;
  try{manifest=JSON.parse(r.manifest);}catch{throw Error('Invalid shadow checkpoint');}
  if(r.token==='new'){
    if(!exactFields(manifest,[]))throw Error('Invalid shadow checkpoint');
  }else if(!tokenId(r.token)||!exactFields(manifest,['epoch','cursor','schema','digest','phase'])||
    !epoch(manifest.epoch)||manifest.epoch==='0'||!epoch(manifest.cursor)||manifest.schema!==schemaVersion||
    !digest(manifest.digest)||!['copying','verified'].includes(manifest.phase))throw Error('Invalid shadow checkpoint');
  return {token:r.token,manifest};
}
async function mirror({source,sourceInventory,target,proof,confirm,budget=()=>true,progress=()=>{}}){
  if(!target||(!source&&!sourceInventory)||source===target||proof?.ready!==true||!epoch(proof.epoch)||proof.epoch==='0'||!epoch(proof.cursor)||!digest(proof.digest)||
    proof.schema!==schemaVersion||typeof confirm!=='function'||!budget())throw Error('Unverified source');
  target=guardedShadowTarget(target);
  // Snapshot caller-owned fields once; awaited callbacks cannot mutate the proof.
  proof=Object.freeze({ready:true,epoch:proof.epoch,cursor:proof.cursor,digest:proof.digest,schema:proof.schema});
  const captured=sourceInventory===undefined?null:validateCaptured(sourceInventory);
  const check=async()=>{if(await confirm(proof)!==true)throw Error('Seal changed');};
  await check();
  let {token,manifest}=await inspect(target);
  if(token!=='new'&&(BigInt(manifest.epoch)>BigInt(proof.epoch)||BigInt(manifest.cursor)>BigInt(proof.cursor)||
    (manifest.epoch===proof.epoch&&(manifest.cursor!==proof.cursor||manifest.digest!==proof.digest))))throw Error('Stale or conflicting seal');
  const from=captured||await inventory(source,budget);
  if(from.digest!==proof.digest)throw Error('Source mismatch');
  await check();
  const to=await inventory(target,budget);
  const stats={removed:0,inserted:0,batches:0,tables:names.length};
  const plan={epoch:proof.epoch,cursor:proof.cursor,digest:proof.digest,schema:schemaVersion};
  const pg=target.provider==='postgres',bulk=target.bulk===true;
  if(bulk&&pg)throw Error('SQLite bulk target required');
  const param=n=>pg?'$'+n:'?'+n;
  // The NOT NULL guard makes a stale token or absent marker abort the whole
  // SQL batch (including D1 binding batches). Never rely on affected-row counts
  // to roll back a batch that was already committed.
  function markerGuard(old,next,phase){
    const body=JSON.stringify({...plan,phase});
    return sql(`INSERT INTO ${marker}(id,token,manifest) VALUES (1,
      CASE WHEN EXISTS(SELECT 1 FROM ${marker} WHERE id=1 AND token=${param(1)}) THEN ${param(2)} ELSE NULL END,${param(3)})
      ON CONFLICT(id) DO UPDATE SET token=CASE WHEN ${marker}.token=${param(1)} THEN excluded.token ELSE NULL END,
      manifest=excluded.manifest`,old,next,body);
  }
  const MAX_BATCH_BYTES=512000,TRANSPORT_HEADROOM=4096;
  const operationBytes=op=>Buffer.byteLength(JSON.stringify(op));
  // Include the dependency assertion and worst-case marker identifiers in
  // the exact serialized operation envelope. Each opt-in bulk statement
  // is preflighted; bounded groups pack several into a single transaction.
  const reserved=bulk?operationBytes([sqliteShadowGuard(),markerGuard('x'.repeat(36),'x'.repeat(36),'copying')])+1+TRANSPORT_HEADROOM:0;
  async function commit(batch,phase,counts){
    if(!budget())throw Error('Replica budget reserved');
    await check();
    const next=randomUUID(),guard=markerGuard(token,next,phase);
    if(bulk&&operationBytes([sqliteShadowGuard(),guard,...batch])+TRANSPORT_HEADROOM>MAX_BATCH_BYTES)throw Error('Row exceeds shadow limit');
    await target.run([guard,...batch]);
    token=next;stats.batches++;
    if(counts){stats.removed+=counts.removed;stats.inserted+=counts.inserted;}
    progress({...stats,phase});
  }
  let batch=[],size=0;
  async function push(op){
    const bytes=Buffer.byteLength(JSON.stringify(op));
    if(bytes>512000)throw Error('Row exceeds shadow limit');
    if(size+bytes>512000||batch.length>=32){await commit(batch,'copying');batch=[];size=0;}
    batch.push(op);size+=bytes;
  }
  if(bulk){
    // The outer array payload is itself a bound SQL string. Its escaped
    // JSON serialized byte size can be accounted incrementally: each
    // additional canonical row adds its escaped bytes plus a comma.
    const escapedCost=row=>Buffer.byteLength(JSON.stringify(JSON.stringify(row)))-2;
    function* changes(kind,name){
      const left=kind==='remove'?to:from,right=kind==='remove'?from:to;
      if(left.digests[name]===right.digests[name])return;
      for(const [id,item] of left.rows.get(name)){
        if(right.rows.get(name).get(id)?.digest===item.digest)continue;
        yield kind==='remove'?key(name,item.value):item.value;
      }
    }
    function* chunks(kind,name){
      let values=[],bytes=0,base;
      const finish=()=>{
        const op=sqliteBulkStatement(target.provider,name,kind,values),n=values.length;
        if(operationBytes(op)+reserved>MAX_BATCH_BYTES)throw Error('Row exceeds shadow limit');
        return {op,n};
      };
      for(const value of changes(kind,name)){
        const cost=escapedCost(value);
        if(base===undefined)base=operationBytes(sqliteBulkStatement(target.provider,name,kind,[value]))-cost;
        if(base+cost+reserved>MAX_BATCH_BYTES)throw Error('Row exceeds shadow limit');
        if(values.length&&(values.length>=256||base+bytes+cost+1+reserved>MAX_BATCH_BYTES)){
          yield finish();values=[];bytes=0;
        }
        bytes+=cost+(values.length?1:0);values.push(value);
      }
      if(values.length)yield finish();
    }
    // Preflight all operation sizes before deleting anything. Rebuild the
    // bounded chunks rather than retaining a second full serialized copy.
    for(const kind of ['remove','upsert'])for(const name of names)for(const unused of chunks(kind,name))void unused;
    // Delete all divergent keys first, globally, preserving unique-value
    // moves, then insert the revised generation. Unknown ACK leaves a
    // quarantined copy which is re-diffed, never blindly replayed.
    // Several small bulk statements fit in one atomic HTTP transaction.
    // This keeps the target-request cap independent of row count while still
    // reserving exact serialized bytes for the dependency + marker guards.
    // Finish all deletes before beginning the upsert phase.
    for(const kind of ['remove','upsert']){
      let grouped=[],groupBytes=reserved,groupRows=0;
      async function flushGroup(){
        if(grouped.length)await commit(grouped,'copying',{removed:kind==='remove'?groupRows:0,inserted:kind==='upsert'?groupRows:0});
        grouped=[];groupBytes=reserved;groupRows=0;
      }
      for(const name of names)for(const {op,n} of chunks(kind,name)){
        const cost=operationBytes(op)+1;
        if(grouped.length&&(grouped.length>=8||groupBytes+cost>MAX_BATCH_BYTES))await flushGroup();
        grouped.push(op);groupBytes+=cost;groupRows+=n;
      }
      await flushGroup();
    }
  }else{
    // Preflight every row/operation size before changing an otherwise verified
    // target. A too-large row must not first delete the previous copy.
    for(const name of names){
      if(from.digests[name]===to.digests[name])continue;
      const table=statements(target.provider,name);
      for(const [id,old] of to.rows.get(name))if(from.rows.get(name).get(id)?.digest!==old.digest&&Buffer.byteLength(JSON.stringify(table.remove(key(name,old.value))))>512000)throw Error('Row exceeds shadow limit');
      for(const [id,item] of from.rows.get(name))if(to.rows.get(name).get(id)?.digest!==item.digest&&Buffer.byteLength(JSON.stringify(table.upsert(item.value)))>512000)throw Error('Row exceeds shadow limit');
    }
    // Delete every divergent old key before inserting any updated row.
    // A crash resumes by re-diffing the quarantined partial generation.
    for(const name of names){
      if(from.digests[name]===to.digests[name])continue;
      for(const [id,old] of to.rows.get(name)){
        if(from.rows.get(name).get(id)?.digest===old.digest)continue;
        await push(statements(target.provider,name).remove(key(name,old.value)));stats.removed++;
      }
    }
    for(const name of names){
      if(from.digests[name]===to.digests[name])continue;
      for(const [id,item] of from.rows.get(name)){
        if(to.rows.get(name).get(id)?.digest===item.digest)continue;
        await push(statements(target.provider,name).upsert(item.value));stats.inserted++;
      }
    }
    if(batch.length)await commit(batch,'copying');
  }
  const final=batch.length||stats.batches?await inventory(target,budget):to;
  if(final.digest!==proof.digest)throw Error('Target mismatch');
  await check();
  if(!stats.batches&&manifest.phase==='verified'&&manifest.epoch===plan.epoch){
    if((await inspect(target)).token!==token)throw Error('Checkpoint changed');
  }else await commit([],'verified');
  return {...stats,...plan,eligible:false};
}
module.exports={unknownShadowTable,validateCaptured,inventory,mirror,inspect,provision,sqliteShadowGuard,guardedShadowTarget};
