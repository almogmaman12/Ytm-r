// Local-only synthetic qualification; not a production handler.
import {createFixture} from './worker-dashboard.mjs';
const expectedSource='76ae6169bc5ba7adef59b9d2e91ea46a722d37309af79eda1f77a106a71ba854';
const validMinute=x=>typeof x==='string'&&/^[1-9][0-9]{12}$/.test(x)&&Number(x)%60000===0;
const validDb=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex,nofollow','Referrer-Policy':'no-referrer'};
const deny=()=>new Response(null,{status:404,headers});
const hex=x=>/^[0-9a-f]{64}$/.test(x||'');
function equal(a,b){let c=0;for(let i=0;i<32;i++)c|=a[i]^b[i];return c===0;}
export function createLocalFixture(clock=Date.now){
  const fixture=createFixture(clock);
  return {async fetch(req,env){
    let u;try{u=new URL(req.url)}catch{return deny();}
    if(req.method!=='POST'||u.pathname!=='/fixture/run'||u.search||req.body!==null||req.headers.has('transfer-encoding')||
      (req.headers.has('content-length')&&req.headers.get('content-length')!=='0')||
      (req.headers.get('content-type')!==null))return deny();
    const token=req.headers.get('authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1],digest=env?.CAPABILITY_AUTH_HASH;
    const raw=env?.CAPABILITY_TARGET_MINUTE,id=env?.CAPABILITY_DB_ID,at=clock();
    if(!hex(token)||!hex(digest)||env?.CAPABILITY_SOURCE_HASH!==expectedSource||
      !validDb(id)||!validMinute(raw)||!Number.isSafeInteger(at)||at<Number(raw)||at-Number(raw)>=60000)return deny();
    const a=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)));
    const b=Uint8Array.from(digest.match(/../g),v=>parseInt(v,16));
    if(!equal(a,b))return deny();
    // Existing fixture is immutable verified synthetic logic: marker CAS and
    // same primary session. No external parameters reach SQL; no auto retry.
    // Acknowledgement never claims success; only independent marker readback.
    await fixture.scheduled({scheduledTime:Number(raw)},env);
    return new Response(null,{status:204,headers});
  }};
}
export default createLocalFixture();
