'use strict';
// Isolated prototype only. Never installed by application configuration.
// Journal hints are NOT checkpoint proof, replication authority or a fence.
const {schemas,schemaVersion,canonicalKey}=require('./cloud-portable');
const {planHints}=require('./cloud-checkpoint-cost');
const {randomUUID}=require('node:crypto');
const MAX_EVENTS=1024, MAX_EVENT_BYTES=4096, MAX_BYTES=256*1024;
const MAX=9223372036854775807n;
const rev=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=MAX;
const ident=s=>'"'+s+'"';
const scope=s=>{if(typeof s!=='string'||!/^ytmr_journal_fixture_[a-f0-9]{32}$/.test(s))throw Error('Synthetic fixture only');return ident(s);};
const cursorOK=c=>c&&['Neon','Supabase'].includes(c.provider)&&rev(c.epoch)&&c.epoch!=='0'&&rev(c.revision)&&typeof c.generation==='string'&&/^[0-9a-f-]{36}$/.test(c.generation);
function ddl(schema,generation=randomUUID()){
  const ns=scope(schema);
  if(!/^[0-9a-f-]{36}$/.test(generation))throw Error('Invalid generation');
  const q=n=>ns+'.'+ident(n),literal=s=>"'"+s+"'";
  const state=q('journal_state'),events=q('journal_events'),append=q('journal_append');
  // Ring slots are replaced transactionally. Counters are ordinary UPDATEs,
  // not sequences, hence aborted transactions cannot produce revision gaps.
  const sql=[
    'CREATE TABLE '+state+' (id integer PRIMARY KEY CHECK(id=1),generation uuid NOT NULL,revision bigint NOT NULL CHECK(revision>=0))',
    "INSERT INTO "+state+" VALUES(1,'"+generation+"',0)",
    'CREATE TABLE '+events+' (slot integer PRIMARY KEY CHECK(slot>=0 AND slot<1024),revision bigint NOT NULL CHECK(revision>0),table_name text NOT NULL,keys jsonb, CHECK(keys IS NULL OR octet_length(keys::text)<=4096))',
    `CREATE FUNCTION ${append}(table_id text, event_keys jsonb) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE next_revision bigint;
BEGIN
 UPDATE ${state} SET revision=revision+1 WHERE id=1 RETURNING revision INTO STRICT next_revision;
 IF event_keys IS NOT NULL AND octet_length(event_keys::text)>${MAX_EVENT_BYTES} THEN event_keys:=NULL; END IF;
 INSERT INTO ${events}(slot,revision,table_name,keys) VALUES((next_revision % ${MAX_EVENTS})::integer,next_revision,table_id,event_keys)
 ON CONFLICT(slot) DO UPDATE SET revision=excluded.revision,table_name=excluded.table_name,keys=excluded.keys;
END; $$`
  ];
  for(const [name,table] of Object.entries(schemas)){
    function key(row){
      return 'jsonb_build_object('+table.keys.flatMap(k=>{
        const type=table.columns[k].replace(/\?$/,'');
        if(!['text','uuid','date','int16','int32','int64'].includes(type))throw Error('Unsupported fixture key');
        const field=row+'.'+ident(k);
        return [literal(k),type==='int16'||type==='int32'?field:field+'::text'];
      }).join(',')+')';
    }
    const trigger=q('journal_'+name),target=q(name),old=key('OLD'),fresh=key('NEW');
    sql.push(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='TRUNCATE' THEN PERFORM ${append}(${literal(name)},NULL); RETURN NULL; END IF;
 IF TG_OP='DELETE' THEN PERFORM ${append}(${literal(name)},jsonb_build_array(${old})); RETURN NULL; END IF;
 IF TG_OP='INSERT' THEN PERFORM ${append}(${literal(name)},jsonb_build_array(${fresh})); RETURN NULL; END IF;
 IF OLD IS NOT DISTINCT FROM NEW THEN RETURN NULL; END IF;
 IF ${old}=${fresh} THEN PERFORM ${append}(${literal(name)},jsonb_build_array(${fresh}));
 ELSE PERFORM ${append}(${literal(name)},jsonb_build_array(${old},${fresh})); END IF;
 RETURN NULL;
END; $$`,
      'CREATE TRIGGER journal_row AFTER INSERT OR UPDATE OR DELETE ON '+target+' FOR EACH ROW EXECUTE FUNCTION '+trigger+'()',
      'CREATE TRIGGER journal_truncate AFTER TRUNCATE ON '+target+' FOR EACH STATEMENT EXECUTE FUNCTION '+trigger+'()');
  }
  return {generation,sql};
}
// Caller supplies a trusted transaction-scoped q and validated fence callback.
// This function cannot verify ownership itself. Caller must read actual source
// digest in the same fenced transaction and fully verify target after copying.
async function hints({schema,q,guard,provider,epoch,base,changed=[]}){
  const ns=scope(schema),fallback=reason=>({method:'full',eligible:false,reason});
  if(typeof q!=='function'||typeof guard!=='function'||!await guard())return fallback('fence_unconfirmed');
  const [s]=await q('SELECT generation::text AS generation,revision::text AS revision FROM '+ns+'.journal_state WHERE id=1 FOR SHARE');
  const current={provider,epoch,generation:s?.generation,revision:s?.revision};
  if(!cursorOK(current))return fallback('invalid_cursor');
  if(!cursorOK(base)||base.provider!==provider||base.epoch!==epoch||base.generation!==current.generation)return {...fallback('source_changed'),current};
  const count=BigInt(current.revision)-BigInt(base.revision);
  if(count<0n||count>BigInt(MAX_EVENTS))return {...fallback('gap'),current};
  if(count===0n)return {...fallback('no_change_hint'),current};
  const rows=await q('SELECT revision::text AS revision,table_name,keys::text AS keys FROM '+ns+'.journal_events WHERE revision>$1::bigint AND revision<=$2::bigint ORDER BY revision LIMIT 1025',[base.revision,current.revision]);
  if(!Array.isArray(rows)||rows.length!==Number(count))return {...fallback('gap'),current};
  let at=BigInt(base.revision),bytes=0;const journal=[];
  try{for(const row of rows){
    if(!rev(row.revision)||BigInt(row.revision)!==++at||!Object.hasOwn(schemas,row.table_name)||typeof row.keys!=='string'||Buffer.byteLength(row.keys)>MAX_EVENT_BYTES)return {...fallback('invalidated'),current};
    bytes+=Buffer.byteLength(row.keys);if(bytes>MAX_BYTES)return {...fallback('capacity'),current};
    const keys=JSON.parse(row.keys);
    if(!Array.isArray(keys)||!keys.length||keys.length>2)return {...fallback('invalidated'),current};
    journal.push({schema:schemaVersion,revision:row.revision,keys:keys.map(key=>({table:row.table_name,key:canonicalKey(row.table_name,key)}))});
  }}catch{return {...fallback('invalidated'),current};}
  if(!await guard())return fallback('fence_unconfirmed');
  const candidates=planHints({base:base.revision,current:current.revision,journal,changed});
  if(!candidates)return {...fallback('comparison_required'),current};
  return {method:'hints',eligible:false,current,journal,candidates,bytes};
}
module.exports={ddl,hints,MAX_EVENTS};
