// Isolated native SQLite v3 adapter: never imported by the live relay.
// Input is an injected synthetic atomic transport; no network or provisioning.
import {createHash} from 'node:crypto';
import portable from './cloud-portable.js';
import fencing from './cloud-sqlite-fence.js';
import registry from './cloud-operations.js';
import dispatch from './cloud-named-dispatch.js';
import atomic from './cloud-atomic.js';
import {isolatedTransportContract} from './cloud-witness-coordinator.mjs';
const {schemas,schemaVersion,migration,statements,canonicalRow}=portable;
const {GUARD,TICKET,fenceMigration,guardedBatch}=fencing;
const {operations}=registry;
const names=Object.keys(schemas).sort(),allowed=new Set(dispatch.methods);
const ID='ytmr_v3_fixture_identity',RECEIPT='ytmr_v3_fixture_receipt',GENERATION='ytmr_v3_fixture_generation';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const int=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),hash=x=>createHash('sha256').update(x).digest('hex');
const op=(sql,params=[])=>({sql,params});
const one=(rows,keys)=>atomic.resultRows(rows)&&rows.length===1&&exact(rows[0],keys);
const asserted=rows=>one(rows,['valid'])&&rows[0].valid===1;
const cpValid=p=>exact(p,['revision','digest','schema','tables'])&&int(p.revision)&&hex(p.digest)&&p.schema===schemaVersion&&p.tables===names.length;
// A caller-retained isolated test artifact, not authenticated durable history.
// Exact scope/claim/revision only; a later revision must obtain new evidence.
const prefTable='ytmr_ops_prefs_v1';
function pinnedRow(c,p){
  if(!exact(p,['namespace','provider','migrationId','transferId','epoch','checkpointDigest','revision','scope','rowDigest'])||p.namespace!==c.namespace||p.provider!==c.target||p.migrationId!==c.migrationId||p.transferId!==c.transferId||p.epoch!==c.epoch||p.checkpointDigest!==c.checkpoint.digest||!int(p.revision)||typeof p.scope!=='string'||!p.scope.length||Buffer.byteLength(p.scope)>256||p.scope.includes('\0')||!hex(p.rowDigest))throw Error('Pinned row unconfirmed');
  return Object.freeze({...p});
}
function observedPreference(rows,p){
  if(!atomic.resultRows(rows)||rows.length!==1||!exact(rows[0],['scope','data'])||rows[0].scope!==p.scope||typeof rows[0].data!=='string'||Buffer.byteLength(rows[0].data)>65536)throw Error('Pinned row unconfirmed');
  const row=canonicalRow(prefTable,rows[0]);
  if(hash(JSON.stringify(row))!==p.rowDigest)throw Error('Pinned row unconfirmed');
  return Object.freeze({status:'verified_fixture_row',row:Object.freeze(row),productionEligible:false,authorityGranted:false,applicationAck:false});
}
const receipt=c=>({namespace:c.namespace,migrationId:c.migrationId,epoch:c.epoch,transferId:c.transferId,target:c.target,priorEpoch:c.priorEpoch,checkpointDigest:c.checkpoint.digest,revision:c.checkpoint.revision});
const claim=s=>({namespace:s.namespace,migrationId:s.legacy?.migrationId,epoch:s.epoch,transferId:s.transfer?.id,target:s.owner,priorEpoch:s.transfer?.priorEpoch,checkpoint:s.transfer?.checkpoint});
const validClaim=(c,namespace,provider)=>exact(c,['namespace','migrationId','epoch','transferId','target','priorEpoch','checkpoint'])&&c.namespace===namespace&&hex(c.migrationId)&&int(c.epoch)&&hex(c.transferId)&&c.target===provider&&int(c.priorEpoch)&&BigInt(c.epoch)===BigInt(c.priorEpoch)+1n&&cpValid(c.checkpoint);
const identityDDL=op('CREATE TABLE '+ID+' (id INTEGER PRIMARY KEY CHECK(id=1),namespace TEXT NOT NULL,provider TEXT NOT NULL)');
const generationDDL=provider=>op('CREATE TABLE '+GENERATION+' (id INTEGER PRIMARY KEY CHECK(id=1),namespace TEXT NOT NULL,generation TEXT NOT NULL CHECK(length(generation)=64)'+(provider==='turso'?',database_digest TEXT NOT NULL CHECK(length(database_digest)=64)':'')+')');
const receiptDDL=op('CREATE TABLE '+RECEIPT+' (id INTEGER PRIMARY KEY CHECK(id=1),raw TEXT NOT NULL CHECK(json_valid(raw)))');
// Explicit synthetic schema bootstrap helper; not called by adapter.
// Grouped D1 console setup is an exact source-level one-line DDL profile.
// Never normalize schema SQL returned by a provider. Only these generated
// CREATE statements are converted before setup, with line breaks forbidden
// inside SQL literal/identifier values and no comment syntax permitted.
function groupedOneLineDDL(statement){
  const sql=statement.sql;
  if(!/^CREATE (?:TABLE|INDEX|TRIGGER)\b/.test(sql))return statement;
  if(/\r|\t|--|\/\*|\*\//.test(sql))throw Error('Unconfirmed grouped fixture DDL');
  let quote=null,output='';
  for(let i=0;i<sql.length;i++){
    const c=sql[i];
    if(quote){
      if(c==='\n')throw Error('Line break in grouped fixture literal');
      if(c===quote){if(sql[i+1]===quote){output+=c+sql[++i];continue;}quote=null;}
    }else if(c==="'"||c==='"')quote=c;
    else if(c==='\x60'||c==='['||c===']')throw Error('Unexpected grouped fixture quoting');
    output+=c==='\n'?' ':c;
  }
  if(quote)throw Error('Unclosed grouped fixture literal');
  return {...statement,sql:output};
}
export function sqliteV3FixtureSchema(provider,{generationBound=false,oneLineDDL=false}={}){
  if(!['d1','turso'].includes(provider)||typeof generationBound!=='boolean'||typeof oneLineDDL!=='boolean'||oneLineDDL&&(provider!=='d1'||!generationBound))throw Error('Invalid fixture provider');
  const statements=[...migration(schemaVersion,provider),...fenceMigration(),identityDDL,receiptDDL,...(generationBound?[generationDDL(provider)]:[])];
  return oneLineDDL?statements.map(groupedOneLineDDL):statements;
}
export function sqliteV3Fixture({namespace,provider,runAtomic,readAuthority,captureLimits={},fixtureGeneration=null,fixtureDatabaseDigest=null,oneLineDDL=false}={}){
  if(!hex(namespace)||!['Cloudflare D1','Turso'].includes(provider)||typeof runAtomic!=='function'||typeof readAuthority!=='function')throw Error('Isolated fixture dependencies required');
  const dialect=provider==='Cloudflare D1'?'d1':'turso';
  const generationBound=fixtureGeneration!==null;
  if(typeof oneLineDDL!=='boolean'||oneLineDDL&&(dialect!=='d1'||!generationBound))throw Error('Invalid fixture DDL profile');
  if(generationBound&&(!hex(fixtureGeneration)||fixtureGeneration===namespace)||generationBound&&dialect==='turso'&&!hex(fixtureDatabaseDigest)||(!generationBound||dialect!=='turso')&&fixtureDatabaseDigest!==null)throw Error('Invalid fixture generation or database identity');
  const {pageSize=128,maxPages=256,maxRows=32768,maxBytes=16*1024*1024,maxMs=30000,allowRead=()=>true,clock=()=>performance.now()}=captureLimits;
  if([[pageSize,512],[maxPages,256],[maxRows,32768],[maxBytes,16*1024*1024],[maxMs,30000]].some(([n,max])=>!Number.isSafeInteger(n)||n<1||n>max)||typeof allowRead!=='function'||typeof clock!=='function')throw Error('Invalid capture bounds');
  const schema=new Map(sqliteV3FixtureSchema(dialect,{generationBound,oneLineDDL}).filter(x=>x.sql.startsWith('CREATE ')).map(({sql})=>{
    const m=/^CREATE (?:TABLE|INDEX|TRIGGER)(?: IF NOT EXISTS)? (?:"([^"]+)"|([a-z0-9_]+))/i.exec(sql);return [m[1]||m[2],sql.replace(' IF NOT EXISTS','')];
  }));
  let tail=Promise.resolve(),observedFloor=null;
  const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p;};
  const run=async batch=>{
    if(generationBound&&batch.length>98)throw Error('Generation-bound batch limit');
    const bound=generationBound?[op("SELECT CASE WHEN EXISTS(SELECT 1 FROM "+GENERATION+" WHERE id=1 AND namespace=?1 AND generation=?2"+(dialect==='turso'?" AND database_digest=?3":"")+") THEN 1 ELSE json_extract('generation mismatch','$') END AS valid",[namespace,fixtureGeneration,...(dialect==='turso'?[fixtureDatabaseDigest]:[])]),...batch]:batch;
    const out=await runAtomic(atomic.checked(bound));
    if(!atomic.batchResults(out,bound.length)||generationBound&&!asserted(out[0]))throw Error('Atomic outcome unconfirmed');
    return generationBound?out.slice(1):out;
  };
  const guardQueries=[op('SELECT CAST(epoch AS TEXT) AS epoch,CAST(revision AS TEXT) AS revision,phase,digest FROM '+GUARD+' WHERE id=1'),op('SELECT CAST(count(*) AS TEXT) AS n FROM '+TICKET),op('SELECT raw FROM '+RECEIPT+' WHERE id=1'),op('SELECT namespace,provider FROM '+ID+' WHERE id=1')];
  function guard([g,t,r,i]){
    if(!one(g,['epoch','revision','phase','digest'])||!one(t,['n'])||t[0].n!=='0'||!atomic.resultRows(r)||r.length>1||r.length===1&&(!exact(r[0],['raw'])||typeof r[0].raw!=='string')||!one(i,['namespace','provider'])||i[0].namespace!==namespace||i[0].provider!==provider)throw Error('Fixture identity or fence mismatch');
    const v=g[0];if(!int(v.epoch)||v.epoch==='0'||!int(v.revision)||!['standby','active','frozen'].includes(v.phase)||!(v.digest===''||hex(v.digest))||v.phase==='active'&&v.digest!==''||v.phase==='frozen'&&!hex(v.digest))throw Error('Invalid guard');
    const value=r.length?JSON.parse(r[0].raw):null;
    if(r.length&&(!exact(value,['namespace','migrationId','epoch','transferId','target','priorEpoch','checkpointDigest','revision'])||JSON.stringify(value)!==r[0].raw||value.namespace!==namespace||value.target!==provider||!hex(value.migrationId)||!hex(value.transferId)||!hex(value.checkpointDigest)||!int(value.epoch)||!int(value.priorEpoch)||BigInt(value.priorEpoch)+1n!==BigInt(value.epoch)||!int(value.revision)||BigInt(value.epoch)>BigInt(v.epoch)||BigInt(value.revision)>BigInt(v.revision)))throw Error('Invalid receipt');
    if(v.phase!=='standby'&&(!value||value.epoch!==v.epoch))throw Error('Active/frozen receipt missing or mismatched');
    if(observedFloor&&(BigInt(v.epoch)<BigInt(observedFloor.epoch)||BigInt(v.revision)<BigInt(observedFloor.revision)))throw Error('Native revision rollback');
    observedFloor={epoch:v.epoch,revision:v.revision};
    return {epoch:v.epoch,phase:v.phase,revision:v.revision,digest:v.digest,receipt:value};
  }
  const inspect=async()=>guard(await run(guardQueries));
  const active=(g,c)=>{if(g.phase!=='active'||g.epoch!==c.epoch||BigInt(g.revision)<BigInt(c.checkpoint.revision)||!eq(g.receipt,receipt(c)))throw Error('Active receipt mismatch');};
  async function authority(c,phase){
    if(!validClaim(c,namespace,provider))throw Error('Invalid claim');
    const s=await readAuthority();
    if(s?.version!==3||s.namespace!==namespace||s.phase!==phase||!eq(claim(s),c))throw Error('Authority unavailable or mismatched');
  }
  // first-primary D1 may expose only these recognized provider-managed tables.
  const d1Metadata='CREATE TABLE _cf_METADATA (\n        key INTEGER PRIMARY KEY,\n        value BLOB\n      )';
  const schemaQuery=op("SELECT name,type,tbl_name,sql FROM sqlite_schema WHERE type IN ('table','index','trigger','view') AND name NOT GLOB 'sqlite_*'");
  function schemaCheck(rows){
    const seen=new Set();
    for(const r of rows){
      if(seen.has(r.name))throw Error('Duplicate schema object');seen.add(r.name);
      if(dialect==='d1'&&r.type==='table'&&r.name===r.tbl_name&&(r.name==='_cf_KV'||r.name==='_cf_METADATA'&&r.sql===d1Metadata))continue;
      if(schema.get(r.name)!==r.sql)throw Error('Fixture schema mismatch');
    }
    if([...schema.keys()].some(n=>!seen.has(n)))throw Error('Incomplete schema');
  }
  async function guardedRead(batch){
    if(!Array.isArray(batch)||batch.length>(generationBound?90:92))throw Error('Read batch limit');
    const rows=await run([...guardQueries,...batch,...guardQueries]),before=guard(rows.slice(0,4)),after=guard(rows.slice(-4));
    if(!eq(before,after))throw Error('Read fence changed');
    return {g:before,rows:rows.slice(4,-4)};
  }
  async function capture(){
    const started=clock();let anchor=null,pages=0,count=0,bytes=0,digests={};
    const time=()=>{const t=clock();if(!Number.isFinite(started)||!Number.isFinite(t)||t<started||t-started>maxMs)throw Error('Capture deadline');};
    async function read(batch){time();if(++pages>maxPages||allowRead()!==true)throw Error('Capture budget');const v=await guardedRead(batch);time();if(anchor&&!eq(v.g,anchor))throw Error('Capture guard changed');anchor=v.g;return v.rows;}
    const first=await read([schemaQuery,...names.map(n=>statements(dialect,n).page(null,pageSize))]);schemaCheck(first[0]);
    for(let j=0;j<names.length;j++){
      const n=names[j],keys=schemas[n].keys,t=statements(dialect,n),records=[];
      if(keys.some(k=>!['text','uuid','date'].includes(schemas[n].columns[k])))throw Error('Unsupported cursor');
      const compare=(a,b)=>{for(const k of keys){const v=Buffer.compare(Buffer.from(a[k]),Buffer.from(b[k]));if(v)return v;}return 0;};
      let page=first[j+1],last=null;
      for(;;){
        if(page.length>pageSize)throw Error('Capture page bound');
        for(const raw of page){const r=canonicalRow(n,raw),enc=JSON.stringify(r),k=Object.fromEntries(keys.map(c=>[c,r[c]]));if(++count>maxRows||(bytes+=Buffer.byteLength(enc))>maxBytes||last&&compare(last,k)>=0)throw Error('Capture bound');records.push([JSON.stringify(k),hash(enc)]);last=k;}
        if(page.length<pageSize)break;[page]=await read([t.page(last,pageSize)]);
      }
      records.sort(([a],[b])=>a<b?-1:a>b?1:0);digests[n]=hash(JSON.stringify(records));
    }
    schemaCheck((await read([schemaQuery]))[0]);time();
    return {g:anchor,p:{revision:anchor.revision,digest:hash(JSON.stringify([schemaVersion,digests])),schema:schemaVersion,tables:names.length}};
  }
  // Candidate guard CAS and receipt insertion are one native atomic batch.
  const sameGuard=(g,p,epoch)=>g.epoch===epoch&&g.revision===p.revision&&g.digest===p.digest&&['standby','frozen'].includes(g.phase);
  const identityMatch='EXISTS(SELECT 1 FROM '+ID+' WHERE id=1 AND namespace=?1 AND provider=?2)';
  const receiptMatch='EXISTS(SELECT 1 FROM '+RECEIPT+' WHERE id=1 AND raw=';
  const assertActive=c=>op("SELECT CASE WHEN "+identityMatch+" AND "+receiptMatch+"?3) AND EXISTS(SELECT 1 FROM "+GUARD+" WHERE id=1 AND phase='active' AND epoch=CAST(?4 AS INTEGER) AND revision>=CAST(?5 AS INTEGER)) AND NOT EXISTS(SELECT 1 FROM "+TICKET+") THEN 1 ELSE json_extract('invalid fixture guard','$') END AS valid",[namespace,provider,JSON.stringify(receipt(c)),c.epoch,observedFloor&&BigInt(observedFloor.revision)>BigInt(c.checkpoint.revision)?observedFloor.revision:c.checkpoint.revision]);
  async function activate(c){
    await authority(c,'pending');const current=await inspect();
    if(current.phase==='active'){active(current,c);await authority(c,'pending');return true;}
    const {g,p}=await capture();
    if(!sameGuard(g,c.checkpoint,c.priorEpoch)||!eq(p,c.checkpoint)||g.receipt&&BigInt(g.receipt.epoch)>=BigInt(c.epoch))throw Error('Candidate seal mismatch');
    await authority(c,'pending');
    const result=await run([
      op("UPDATE "+GUARD+" SET epoch=CAST(?1 AS INTEGER),phase='active',digest='' WHERE id=1 AND epoch=CAST(?2 AS INTEGER) AND revision=CAST(?3 AS INTEGER) AND phase=?4 AND digest=?5 AND NOT EXISTS(SELECT 1 FROM "+TICKET+") AND EXISTS(SELECT 1 FROM "+ID+" WHERE id=1 AND namespace=?6 AND provider=?7) AND (SELECT raw FROM "+RECEIPT+" WHERE id=1) IS ?8 RETURNING CAST(epoch AS TEXT) AS epoch",[c.epoch,g.epoch,g.revision,g.phase,g.digest,namespace,provider,g.receipt?JSON.stringify(g.receipt):null]),
      op("INSERT INTO "+RECEIPT+"(id,raw) VALUES(1,CASE WHEN changes()=1 THEN ?1 ELSE NULL END) ON CONFLICT(id) DO UPDATE SET raw=excluded.raw RETURNING raw",[JSON.stringify(receipt(c))])]);
    if(!one(result[0],['epoch'])||result[0][0].epoch!==c.epoch||!one(result[1],['raw'])||result[1][0].raw!==JSON.stringify(receipt(c)))throw Error('Activation unconfirmed');
    active(await inspect(),c);await authority(c,'pending');return true;
  }
  async function freeze(c){
    await authority(c,'active');const {g,p}=await capture();
    if(g.phase==='frozen'){if(g.epoch!==c.epoch||!eq(g.receipt,receipt(c))||g.digest!==p.digest)throw Error('Frozen proof mismatch');await authority(c,'active');return true;}
    active(g,c);await authority(c,'active');
    const [rows]=await run([op("UPDATE "+GUARD+" SET phase='frozen',digest=?1 WHERE id=1 AND epoch=CAST(?2 AS INTEGER) AND revision=CAST(?3 AS INTEGER) AND digest=?4 AND phase='active' AND NOT EXISTS(SELECT 1 FROM "+TICKET+") AND EXISTS(SELECT 1 FROM "+ID+" WHERE id=1 AND namespace=?5 AND provider=?6) AND "+receiptMatch+"?7) RETURNING phase",[p.digest,g.epoch,g.revision,g.digest,namespace,provider,JSON.stringify(g.receipt)])]);
    if(!one(rows,['phase'])||rows[0].phase!=='frozen')throw Error('Freeze unconfirmed');
    const final=await capture();if(!sameGuard(final.g,p,c.epoch)||final.g.phase!=='frozen'||!eq(final.g.receipt,receipt(c))||!eq(final.p,p))throw Error('Freeze proof mismatch');
    await authority(c,'active');return true;
  }
  async function invoke(c,name,args=[]){
    if(!allowed.has(name)||!Array.isArray(args))throw Error('Unknown named operation');
    await authority(c,'active');active(await inspect(),c);
    let count=0;
    const api=operations(provider,async batch=>{
      if(++count>(name==='createShare'?20:1))throw Error('Named operation batch limit');
      await authority(c,'active');
      if(batch.every(x=>/^\s*SELECT\b/i.test(x.sql)&&!/[;]|--|\/\*/.test(x.sql))){
        const v=await guardedRead(batch);active(v.g,c);await authority(c,'active');return v.rows;
      }
      // GuardedBatch opens and closes its own ticket. Our additional exact
      // identity/receipt assertion precedes ticket creation in the SAME batch.
      if(batch.length>(generationBound?94:96))throw Error('Mutation batch limit'); // 3 ticket statements plus one exact receipt assertion
      const wrapped=async b=>{const rows=await run([assertActive(c),...b]);if(!asserted(rows[0]))throw Error('Receipt assertion unconfirmed');return rows.slice(1);};
      const result=await guardedBatch({epoch:c.epoch,runAtomic:wrapped})(batch);
      active(await inspect(),c);await authority(c,'active');return result;
    });
    const result=await api[name](...args);await authority(c,'active');active(await inspect(),c);return result;
  }
  return Object.freeze({transport:isolatedTransportContract,productionEligible:false,inspect:()=>serial(inspect),
    verifySeal:(epoch,p)=>serial(async()=>{if(!cpValid(p))return false;const v=await capture();return sameGuard(v.g,p,epoch)&&eq(v.p,p);}),
    activate:c=>serial(()=>activate(c)),freeze:c=>serial(()=>freeze(c)),invoke:(c,n,args)=>serial(()=>invoke(c,n,args)),
    // Explicit diagnostic only. The bounded paginated capture is not a single atomic snapshot or a per-operation authority grant.
    verifyActiveDataFloor:(c,p)=>{if(!cpValid(p))return Promise.resolve(false);const expected={revision:p.revision,digest:p.digest,schema:p.schema,tables:p.tables};return serial(async()=>{await authority(c,'active');const v=await capture();active(v.g,c);await authority(c,'active');return eq(v.p,expected);});},
    readPinnedPreferencesFixture:async(c,pin)=>{
      const claim=structuredClone(c),raw=structuredClone(pin);
      if(!validClaim(claim,namespace,provider))throw Error('Invalid claim');
      const p=pinnedRow(claim,raw);
      return serial(async()=>{
        await authority(claim,'active');
        // Exactly ONE atomic batch: native guard, bounded fixed-key SELECT, native guard.
        const v=await guardedRead([op('SELECT scope,CASE WHEN length(CAST(data AS BLOB))<=65536 THEN data END AS data FROM ytmr_ops_prefs_v1 WHERE scope=?1',[p.scope])]);
        active(v.g,claim);if(v.g.revision!==p.revision)throw Error('Pinned row unconfirmed');
        const result=observedPreference(v.rows[0],p);await authority(claim,'active');return result;
      });
    },
    verifyActiveSchema:c=>serial(async()=>{await authority(c,'active');const v=await guardedRead([schemaQuery]);active(v.g,c);schemaCheck(v.rows[0]);await authority(c,'active');return true;}),
    // Read-only synthetic checkpoint bootstrap aid; caller must preseed and
    // explicitly set the seal in a disposable fixture before any activation.
    captureFixtureCheckpoint:()=>serial(capture)
  });
}

