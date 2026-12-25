'use strict';

// Attribute order is part of the portable wire format. Definitions describe
// the application schema after existing PostgreSQL migrations have run.
const tables = {
  ytmr_ai_shares_v1: {
    columns: {id:'text',room:'text',secret_hash:'text?',slot:'int16?',config:'json',history:'json',synced:'int64?',
      requests:'int64',bytes:'int64',full_requests:'int64',change_requests:'int64',last_access:'int64?',
      failures:'int64',streak:'int32',saved_bytes:'int64'},
    keys:['id'], unique:[['secret_hash'],['room','slot']], checks:['"slot">=0 AND "slot"<10'],
    defaults:{history:"'[]'",requests:'0',bytes:'0',full_requests:'0',change_requests:'0',failures:'0',streak:'0',saved_bytes:'0'},
    indexes:{ytmr_ai_shares_room_v1:['room']}
  },
  ytmr_calendar_v1:{columns:{room_key:'text',at_ms:'int64',data:'json'},keys:['room_key']},
  ytmr_companion_backup_v1:{columns:{room:'text',envelope:'text',updated:'int64'},keys:['room']},
  ytmr_connections_v1:{
    columns:{id:'text',scope:'text',at_ms:'int64',kind:'text'},keys:['id'],
    indexes:{ytmr_connections_scope_at:['scope','-at_ms']}
  },
  ytmr_device_activity_v1:{
    columns:{id:'text',room_key:'text',at_ms:'int64',data:'json'},keys:['id'],
    indexes:{ytmr_activity_room_at_v1:['room_key','-at_ms']}
  },
  ytmr_devices_v1:{columns:{id:'text',data:'json'},keys:['id']},
  ytmr_listening_sessions_v1:{
    columns:{room:'text',id:'uuid',day:'date',track:'text',title:'text',artist:'text',site:'text',video_id:'text',
      duration:'int32',started:'int64',ended:'int64',listened:'int64',plays:'int32',short:'int32',art:'text'},
    keys:['room','id','day'],defaults:{art:"''"},indexes:{ytmr_listening_room_day_v1:['room','-day','-started']}
  },
  ytmr_listening_settings_v1:{columns:{room:'text',data:'json'},keys:['room']},
  ytmr_migrations_v1:{columns:{name:'text'},keys:['name']},
  ytmr_ops_events_v1:{
    columns:{id:'text',scope:'text',at_ms:'int64',kind:'text'},keys:['id'],
    indexes:{ytmr_ops_events_scope_at:['scope','-at_ms']}
  },
  ytmr_ops_latency_v1:{
    columns:{id:'text',scope:'text',at_ms:'int64',role:'text',ms:'int32'},keys:['id'],
    indexes:{ytmr_ops_latency_scope_at:['scope','-at_ms']}
  },
  ytmr_ops_metrics_v1:{
    columns:{boot:'text',day:'text',name:'text',calls:'int64',errors:'int64',ms:'int64'},keys:['boot','day','name']
  },
  ytmr_ops_prefs_v1:{columns:{scope:'text',data:'json'},keys:['scope']},
  ytmr_phone_layout_v1:{
    columns:{room:'text',layout:'json',updated:'int64',lease_until:'timestamp?'},keys:['room']
  },
  ytmr_private_config_v1:{columns:{name:'text',data:'json'},keys:['name']},
  ytmr_push_v1:{
    columns:{endpoint:'text',room_key:'text',key_id:'text',sent:'json',push_keys:'json?'},keys:['endpoint'],
    defaults:{sent:"'{}'"}
  },
  ytmr_relay_sessions_v1:{
    columns:{id:'text',started_ms:'int64',observed_ms:'int64',ended_ms:'int64?'},keys:['id']
  },
  ytmr_usage_v1:{columns:{boot:'text',day:'text',calls:'int64',errors:'int64',ms:'int64'},keys:['boot','day']}
};

function freeze(value) {
  for(const item of Object.values(value)) if(item && typeof item==='object') freeze(item);
  return Object.freeze(value);
}
const schemas=freeze(tables);
const schemaVersion=1;
const typeOf=type=>type.replace(/\?$/,'');
const int64Min=-(1n<<63n),int64Max=(1n<<63n)-1n;
const integer=/^(?:0|-?[1-9][0-9]{0,18})$/;
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const date=/^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const timestamp=/^([0-9-]{10})T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{6}Z$/;
const pgTypes={text:'text',int16:'smallint',int32:'integer',int64:'bigint',json:'jsonb',uuid:'uuid',date:'date',timestamp:'timestamptz',bytea:'bytea'};
const quoted=name=>'"'+name+'"';

function definition(name) {
  if(!Object.hasOwn(schemas,name)) throw Error('Unknown portable table');
  return schemas[name];
}

function validDate(value) {
  if(!date.test(value)) return false;
  const parsed=new Date(value+'T00:00:00Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0,10)===value;
}

function invalid() {
  throw Error('Invalid portable column value');
}

// Canonicalize JSON independently of each provider's rendering, without
// rounding any number through JavaScript's binary floating-point representation.
// Validate strings using PostgreSQL JSONB's stricter Unicode constraints.
function canonicalJson(input) {
  if(typeof input!=='string'||Buffer.byteLength(input)>2000000) return invalid();
  let at=0, nodes=0, output=0;
  const charge=text=>{output+=Buffer.byteLength(text);if(output>2000000)return invalid();return text;};
  const ws=()=>{while(at<input.length&&/[ \t\n\r]/.test(input[at]))at++;};
  function take(c){ws();if(input[at]===c){at++;return true;}return false;}
  function str(){
    ws();const start=at;if(input[at++]!=='"')return invalid();
    let closed=false;
    while(at<input.length){
      const c=input[at++];
      if(c==='"'){closed=true;break;}
      if(c==='\\'){at++;continue;}
      if(c.charCodeAt(0)<32)return invalid();
    }
    if(!closed)return invalid();
    let value;try{value=JSON.parse(input.slice(start,at));}catch{return invalid();}
    if(/[\uD800-\uDFFF]/u.test(value)||value.includes('\0'))return invalid();
    return value;
  }
  function number(){
    const re=/-?(?:0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?/y;
    re.lastIndex=at;const m=re.exec(input);if(!m)return invalid();at=re.lastIndex;
    const exp=m[2]||'0';
    // Bound exponent parsing as well as the effective PostgreSQL decimal
    // range before emitting an exact canonical number.
    if(exp.length>12||Math.abs(Number(exp))>2000000)return invalid();
    let power=Number(exp)-(m[1]?.length||0), digits=m[0].split(/[eE]/)[0].replace(/[.\-]/g,'').replace(/^0+/,'');
    if(!digits)return charge('0');
    const trimmed=digits.replace(/0+$/,'');power+=digits.length-trimmed.length;digits=trimmed;
    const point=digits.length+power;
    if(!Number.isSafeInteger(power)||point>131072||power< -16383)return invalid();
    let out;
    // Small ordinary quantities stay ordinary decimal numerals; very large
    // exponents use an exact scientific representation to bound allocation.
    if(point>0&&point<=256&&digits.length<=256){
      out=point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point)+'.'+digits.slice(point);
    }else if(point<=0&&digits.length-point<=256){
      out='0.'+'0'.repeat(-point)+digits;
    }else{
      out=digits[0]+(digits.length>1?'.'+digits.slice(1):'')+'e'+String(point-1);
    }
    return charge((m[0][0]==='-'?'-':'')+out);
  }
  function value(depth){
    if(depth>128||++nodes>200000)return invalid();
    ws();const c=input[at];
    if(c==='"')return charge(JSON.stringify(str()));
    if(take('{')){
      const fields=new Map();
      if(!take('}')){
        do{
          const name=str();if(fields.has(name)||!take(':'))return invalid();
          charge(JSON.stringify(name));charge(':,');fields.set(name,value(depth+1));
        }while(take(','));
        if(!take('}'))return invalid();
      }
      charge('{}');return '{'+[...fields.keys()].sort().map(k=>JSON.stringify(k)+':'+fields.get(k)).join(',')+'}';
    }
    if(take('[')){
      const fields=[];
      if(!take(']')){
        do{charge(',');fields.push(value(depth+1));}while(take(','));
        if(!take(']'))return invalid();
      }
      charge('[]');return '['+fields.join(',')+']';
    }
    for(const literal of ['true','false','null'])if(input.startsWith(literal,at)){at+=literal.length;return charge(literal);}
    return number();
  }
  const result=value(0);ws();
  if(at!==input.length||Buffer.byteLength(result)>2000000)return invalid();
  return result;
}

function encodeValue(type,value) {
  if(value===null && type.endsWith('?')) return null;
  switch(typeOf(type)) {
    case 'int64': {
      // JavaScript Number can lose bits before the codec sees it.
      const exact=typeof value==='bigint'?String(value):value;
      if(typeof exact!=='string' || !integer.test(exact)) return invalid();
      const n=BigInt(exact);
      if(n<int64Min || n>int64Max) return invalid();
      return exact;
    }
    case 'int16':
    case 'int32': {
      const base=typeOf(type)==='int16'?32768:2147483648;
      const n=typeof value==='string'&&integer.test(value)?Number(value):value;
      if(!Number.isInteger(n)||n< -base||n>=base) return invalid();
      return n;
    }
    case 'bytea': {
      // Binary text is safe across REST clients with different BLOB codecs.
      if(Buffer.isBuffer(value)) return value.toString('hex');
      if(typeof value!=='string'||!/^(?:[0-9a-f]{2})*$/.test(value)) return invalid();
      return value;
    }
  }
  if(typeof value!=='string'||/[\uD800-\uDFFF]/u.test(value)||value.includes('\0')) return invalid();
  switch(typeOf(type)) {
    case 'text': return value;
    case 'uuid': return uuid.test(value)?value:invalid();
    case 'date': return validDate(value)?value:invalid();
    case 'timestamp': return validDate(timestamp.exec(value)?.[1]||'')?value:invalid();
    case 'json':
      // Parse only to validate. The original number lexemes, including values
      // outside the JS floating-point range, remain in the returned string.
      canonicalJson(value);
      return value;
    default: throw Error('Unknown portable type');
  }
}

function canonicalFields(table,fields,row) {
  if(!row||typeof row!=='object'||Array.isArray(row)||
    Object.keys(row).length!==fields.length||!fields.every(field=>Object.hasOwn(row,field))){
    throw Error('Invalid portable row shape');
  }
  return Object.fromEntries(fields.map(field=>{
    const type=table.columns[field],value=row[field];
    return [field,typeOf(type)==='json'&&value!==null?canonicalJson(value):encodeValue(type,value)];
  }));
}
function canonicalRow(name,row) {
  const table=definition(name);
  return canonicalFields(table,Object.keys(table.columns),row);
}
function canonicalKey(name,key) {
  const table=definition(name);
  return canonicalFields(table,table.keys,key);
}
function sqliteColumn(name,type,defaults,provider) {
  const field=quoted(name),base=typeOf(type);
  const integral=base.startsWith('int');
  const checks=[`typeof(${field})='${integral?'integer':'text'}'`];
  if(base==='int16') checks.push(`${field} BETWEEN -32768 AND 32767`);
  if(base==='int32') checks.push(`${field} BETWEEN -2147483648 AND 2147483647`);
  if(base==='json') checks.push(`json_valid(${field})`);
  if(base==='date') checks.push(`${field} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(${field},'+0 days') IS ${field} AND substr(${field},1,4)<>'0000'`);
  if(base==='timestamp'){
    const calendar=`substr(${field},1,10)`;
    const clock=`substr(${field},11)`;
    checks.push(`date(${calendar},'+0 days') IS ${calendar} AND substr(${field},1,4)<>'0000'`);
    // Cloudflare D1 enforces a smaller LIKE/GLOB pattern limit than
    // upstream SQLite/libSQL. Split the exact same timestamp grammar into
    // two short anchored patterns; preserve every date/time constraint.
    if(provider==='d1')checks.push(`length(${field})=27 AND substr(${field},11,9) GLOB 'T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]' AND substr(${field},20) GLOB '.[0-9][0-9][0-9][0-9][0-9][0-9]Z' AND substr(${field},12,2)<='23'`);
    else checks.push(`${clock} GLOB 'T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9][0-9][0-9][0-9]Z' AND substr(${field},12,2)<='23'`);
  }
  if(base==='bytea') checks.push(`length(${field}) % 2=0 AND ${field} NOT GLOB '*[^0-9a-f]*'`);
  if(base==='uuid') checks.push(`length(${field})=36 AND length(replace(${field},'-',''))=32 AND replace(${field},'-','') NOT GLOB '*[^0-9a-f]*' AND substr(${field},9,1)='-' AND substr(${field},14,1)='-' AND substr(${field},19,1)='-' AND substr(${field},24,1)='-'`);
  const required=type.endsWith('?')?'':' NOT NULL';
  const fallback=Object.hasOwn(defaults,name)?' DEFAULT '+defaults[name]:'';
  return `${field} ${integral?'INTEGER':'TEXT'}${required}${fallback} CHECK(${required?'':field+' IS NULL OR ('}${checks.join(' AND ')}${required?'':')'})`;
}

// These statements are idempotent for a fresh portable replica. The caller
// owns the migration transaction and must verify its schema/checkpoint before
// applying data. The current production PostgreSQL schemas stay authoritative.
function migration(version=schemaVersion,provider='turso') {
  if(version!==schemaVersion) throw Error('Unknown portable schema version');
  if(!['d1','turso'].includes(provider))throw Error('Unknown portable schema dialect');
  return Object.entries(schemas).flatMap(([name,table])=>{
    const columns=Object.entries(table.columns).map(([field,type])=>sqliteColumn(field,type,table.defaults||{},provider));
    const primary='PRIMARY KEY('+table.keys.map(quoted).join(',')+')';
    const unique=(table.unique||[]).map(fields=>'UNIQUE('+fields.map(quoted).join(',')+')');
    const checks=(table.checks||[]).map(check=>'CHECK('+check+')');
    const sql=`CREATE TABLE IF NOT EXISTS ${quoted(name)} (${[...columns,primary,...unique,...checks].join(',')}) WITHOUT ROWID`;
    return [{sql,params:[]},...Object.entries(table.indexes||{}).map(([index,fields])=>{
      const order=fields.map(field=>field.startsWith('-')?quoted(field.slice(1))+' DESC':quoted(field));
      return {sql:`CREATE INDEX IF NOT EXISTS ${quoted(index)} ON ${quoted(name)}(${order.join(',')})`,params:[]};
    })];
  });
}

function statements(provider,name) {
  if(!['postgres','d1','turso'].includes(provider)) throw Error('Unknown portable provider');
  const table=definition(name),postgres=provider==='postgres';
  const fields=Object.keys(table.columns),names=fields.map(quoted),keys=table.keys.map(quoted);
  const target=quoted(name);
  const param=i=>(postgres?'$':'?')+i;
  const arg=(field,i)=>{
    const type=typeOf(table.columns[field]),binding=param(i);
    if(postgres) return type==='bytea'?`decode(${binding},'hex')`:`${binding}::${pgTypes[type]}`;
    return type==='int64'?`CAST(${binding} AS INTEGER)`:binding;
  };
  const projection=fields.map(field=>{
    const col=quoted(field),type=typeOf(table.columns[field]);
    if(type==='int64'||postgres&&['json','uuid'].includes(type)) return `CAST(${col} AS TEXT) AS ${col}`;
    if(postgres&&type==='date') return `CASE WHEN ${col} BETWEEN DATE '0001-01-01' AND DATE '9999-12-31' THEN to_char(${col},'YYYY-MM-DD') ELSE CAST(${col} AS TEXT) END AS ${col}`;
    if(postgres&&type==='timestamp') return `CASE WHEN ${col}>=TIMESTAMPTZ '0001-01-01 00:00:00Z' AND ${col}<TIMESTAMPTZ '10000-01-01 00:00:00Z' THEN to_char(${col} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') ELSE CAST(${col} AS TEXT) END AS ${col}`;
    if(postgres&&type==='bytea') return `encode(${col},'hex') AS ${col}`;
    return col;
  }).join(',');
  const filter=keys.map((key,i)=>`${key}=${arg(table.keys[i],i+1)}`).join(' AND ');
  const mutate=fields.filter(field=>!table.keys.includes(field)).map(field=>`${quoted(field)}=excluded.${quoted(field)}`);
  const conflict=mutate.length?'UPDATE SET '+mutate.join(','):'NOTHING';
  const order=table.keys.map(key=>postgres&&typeOf(table.columns[key])==='text'?quoted(key)+' COLLATE "C"':quoted(key));
  return {
    upsert(row) {
      return {
        sql:`INSERT INTO ${target}(${names.join(',')}) VALUES (${fields.map((field,i)=>arg(field,i+1)).join(',')}) ON CONFLICT(${keys.join(',')}) DO ${conflict}`,
        params:Object.values(canonicalRow(name,row))
      };
    },
    remove(key) {
      return {sql:`DELETE FROM ${target} WHERE ${filter}`,params:Object.values(canonicalKey(name,key))};
    },
    read(key) {
      return {sql:`SELECT ${projection} FROM ${target} WHERE ${filter}`,params:Object.values(canonicalKey(name,key))};
    },
    page(afterKey,limit) {
      if(!Number.isSafeInteger(limit)||limit<1||limit>512) throw Error('Invalid portable page limit');
      const params=afterKey===null?[]:Object.values(canonicalKey(name,afterKey));
      const boundary=afterKey===null?'':` WHERE (${order.join(',')})>(${table.keys.map((key,i)=>arg(key,i+1)).join(',')})`;
      return {
        sql:`SELECT ${projection} FROM ${target}${boundary} ORDER BY ${order.join(',')} LIMIT ${param(params.length+1)}`,
        params:[...params,limit]
      };
    }
  };
}
// Explicit SQLite bulk transport for verified shadow copying only. JSON
// values in a canonical row are already lossless JSON *strings*. Binding the
// outer array as JSON and extracting those strings does not parse away their
// numeric lexemes. Signed 64-bit integers are decimal strings with explicit
// INTEGER casts, including for composite keys.
function sqliteBulkStatement(provider,name,kind,rows){
  if(!['d1','turso'].includes(provider)||!['upsert','remove'].includes(kind)||
    !Array.isArray(rows)||!rows.length||rows.length>256)throw Error('Invalid portable bulk operation');
  const table=definition(name),fields=Object.keys(table.columns),keys=table.keys;
  const target=quoted(name);
  const value=field=>{
    const extracted="json_extract(item.value,'$."+field+"')";
    return typeOf(table.columns[field])==='int64'?'CAST('+extracted+' AS INTEGER)':extracted;
  };
  const selected=kind==='upsert'?fields:keys;
  const rowsCanonical=rows.map(row=>kind==='upsert'?canonicalRow(name,row):canonicalKey(name,row));
  const payload=JSON.stringify(rowsCanonical);
  const projection=selected.map(value).join(',');
  if(kind==='remove'){
    const columns=keys.map(quoted).join(',');
    return {sql:'DELETE FROM '+target+' WHERE '+(keys.length===1?columns:'('+columns+')')+
      ' IN (SELECT '+projection+' FROM json_each(?1) AS item)',params:[payload]};
  }
  const updates=fields.filter(field=>!keys.includes(field)).map(field=>quoted(field)+'=excluded.'+quoted(field));
  return {sql:'INSERT INTO '+target+'('+fields.map(quoted).join(',')+') SELECT '+projection+
    ' FROM json_each(?1) AS item WHERE true ON CONFLICT('+keys.map(quoted).join(',')+') DO '+
    (updates.length?'UPDATE SET '+updates.join(','):'NOTHING'),params:[payload]};
}
module.exports={canonicalJson,schemas,schemaVersion,migration,canonicalKey,canonicalRow,encodeValue,statements,sqliteBulkStatement};
