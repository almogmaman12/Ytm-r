'use strict';
// Candidate queue for existing Upstash. One key ensures scripts do not depend
// on cross-shard transactions. Redis replication is asynchronous and can be
// last-writer-wins across partitions. It is NOT an ownership witness.
// Never provision or reset this key at runtime (loss must surface as outage).
const {endpoint}=require('./cloud-probes');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATES=new Set(['queued','dispatching','uncertain','applied','conflict','revoked','expired']);
const INIT_EXPLICIT_ONLY=`
if redis.call('EXISTS',KEYS[1])~=0 then return redis.error_reply('queue already exists') end
redis.call('HSET',KEYS[1],'schema','1','active','0','completed','0')
return 1`;
const SCRIPT=`
local key=KEYS[1]
if redis.call('HGET',key,'schema')~='1' then return redis.error_reply('queue unavailable') end
local active=tonumber(redis.call('HGET',key,'active'))
local completed=tonumber(redis.call('HGET',key,'completed'))
if not active or not completed or active<0 or completed<0 or redis.call('HLEN',key)>1024 then
  return redis.error_reply('queue corrupt')
end
local action=ARGV[1]
local id=ARGV[2]
local field='op:'..id
local raw=redis.call('HGET',key,field)
if action=='get' then return raw end
if action=='put' then
  if raw then return 'existing' end
  if active>=tonumber(ARGV[4]) then return 'full' end
  redis.call('HSET',key,field,ARGV[3],'active',active+1)
  return 'inserted'
end
if not raw then return 0 end
local record=cjson.decode(raw)
if record.id~=id or record.ciphertext~=ARGV[3] then return 0 end
if action=='claim' then
  if record.status~='queued' or record.expiresAt<=tonumber(ARGV[4]) then return 0 end
  record.status='dispatching'
elseif action=='revoke' then
  if record.status~='queued' then return 0 end
  record.status='revoked'
elseif action=='settle' then
  if record.status~='uncertain' and record.status~='dispatching' then return 0 end
  record.status=ARGV[4]
else return redis.error_reply('invalid action') end
if record.status=='applied' then
  -- Only a verified authoritative receipt permits pruning successful history.
  -- Unresolved entries continue consuming capacity until explicitly resolved.
  if active<1 then return redis.error_reply('queue counter corrupt') end
  local n=completed+1
  local old
  if n>128 then
    old=redis.call('HGET',key,'done:'..(n-128))
    if not old then return redis.error_reply('queue history corrupt') end
    local oldrecord=redis.call('HGET',key,'op:'..old)
    if not oldrecord or cjson.decode(oldrecord).status~='applied' then return redis.error_reply('queue history corrupt') end
  end
  redis.call('HSET',key,field,cjson.encode(record),'completed',n,'active',active-1,'done:'..n,id)
  if old then redis.call('HDEL',key,'done:'..(n-128),'op:'..old) end
else
  redis.call('HSET',key,field,cjson.encode(record))
end
return 1`;

function redisOutboxStore({env=process.env,fetchImpl=globalThis.fetch,budget}={}){
  if(!budget?.configured||typeof budget.run!=='function'||!env.UPSTASH_REDIS_REST_TOKEN)throw Error('Cloud queue unavailable');
  const url=endpoint(env.UPSTASH_REDIS_REST_URL,'.upstash.io');
  async function execute(action,id,...args){
    if(typeof id!=='string'||!UUID.test(id))throw Error('Cloud queue invalid operation');
    return budget.run(async()=>{
      const response=await fetchImpl(url,{method:'POST',signal:AbortSignal.timeout(5000),redirect:'error',
        headers:{Authorization:'Bearer '+env.UPSTASH_REDIS_REST_TOKEN,'Content-Type':'application/json'},
        body:JSON.stringify(['EVAL',SCRIPT,'1','ytmr:outbox:v1',action,id,...args])});
      if(!response.ok)throw Object.assign(Error('Cloud queue unavailable'),{status:response.status});
      const data=await response.json();
      if(!data||data.error||!Object.hasOwn(data,'result'))throw Error('Cloud queue unavailable');
      return data.result;
    });
  }
  const validate=row=>row&&UUID.test(row.id)&&typeof row.ciphertext==='string'&&row.ciphertext.length<=4096&&
    Number.isSafeInteger(row.expiresAt)&&STATES.has(row.status);
  const changed=async(...args)=>{
    const v=await execute(...args);
    if(v!==0&&v!==1)throw Error('Cloud queue response invalid');
    return v===1;
  };
  return {
    // This candidate cannot be passed to enabled createCloudOutbox. Readback
    // alone does not prove durability under provider failure or partition.
    durable:false,
    async get(id){const raw=await execute('get',id);if(raw===null)return undefined;
      if(typeof raw!=='string'||raw.length>8192)throw Error('Cloud queue corrupt');
      const row=JSON.parse(raw);
      if(!validate(row)||row.id!==id)throw Error('Cloud queue corrupt');return row;},
    async putIfAbsent(row,_at,capacity){const record={...row,status:'queued'};
      if(!validate(record)||!Number.isSafeInteger(capacity)||capacity<1||capacity>128)throw Error('Cloud queue invalid operation');
      const r=await execute('put',row.id,JSON.stringify(record),String(capacity));
      if(!['existing','inserted','full'].includes(r))throw Error('Cloud queue response invalid');
      return r;},
    claim:(id,at,ciphertext)=>changed('claim',id,ciphertext,String(at)),
    revoke:(id,ciphertext)=>changed('revoke',id,ciphertext),
    settle:(id,status,ciphertext)=>{
      if(!['uncertain','applied','conflict','revoked','expired'].includes(status))throw Error('Cloud queue invalid outcome');
      return changed('settle',id,ciphertext,status);
    }
  };
}
module.exports={redisOutboxStore,INIT_EXPLICIT_ONLY,SCRIPT};
