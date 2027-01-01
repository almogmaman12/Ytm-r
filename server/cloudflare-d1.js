'use strict';
const {d1NativeResourceDigests}=require('./cloudflare-preflight');
const endpoints=new WeakMap();
const d1EndpointIdentity=query=>endpoints.get(query)||null;
// Optional D1 transport. Explicit SQLite statements only; never forward PostgreSQL SQL.
function createD1(env=process.env,fetchImpl=globalThis.fetch,onUsage){
 const account=env.CLOUDFLARE_ACCOUNT_ID, database=env.CLOUDFLARE_D1_DATABASE_ID, token=env.CLOUDFLARE_API_TOKEN;
 if(!account&&!database&&!token)return null;
 if(!/^[a-f0-9]{32}$/i.test(account||'')||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(database||'')||!token)throw new Error('Invalid D1 configuration');
 const url='https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+database+'/query';
 const query=async(sql,params=[],requirePrimary=false)=>{
  try{
   const response=await fetchImpl(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({sql,params})});
   if(!response.ok)throw Object.assign(Error(),{status:response.status});
   const data=await response.json(), result=data.result?.[0];
   if(!data.success||!Array.isArray(data.result)||data.result.length!==1||!result?.success||!Array.isArray(result.results))throw Error();
   if(result.meta)onUsage?.(result.meta);
   if(requirePrimary&&result.meta?.served_by_primary!==true)return null;
   return result.results;
  }catch(e){throw Object.assign(new Error('D1 database request failed'),{status:e.status});}
 };
 // Private brand: resource identity only, not the token or a permission proof.
 endpoints.set(query,Object.freeze(d1NativeResourceDigests(account,database)));
 return query;
}
module.exports={createD1,d1EndpointIdentity};
