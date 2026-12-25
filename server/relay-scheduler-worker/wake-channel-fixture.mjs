// Isolated synthetic protocol fixture. NOT imported by the deployed Worker.
// No socket is opened, no network is used, and the default route is inaccessible.
const enc=new TextEncoder(),HEX=/^[a-f0-9]{32}$/,KEY=/^[a-f0-9]{64}$/,SIG=/^[a-f0-9]{128}$/;
const MAX_LEASE=24*60*60_000,MAX_NOTICE=120_000,CHALLENGE_TTL=30_000;
const fields=(o,names)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k));
const validTime=x=>Number.isSafeInteger(x)&&x>=0;
const fromHex=x=>Uint8Array.from(x.match(/../g),b=>parseInt(b,16));
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
const roleOk=x=>x==='native'||x==='agent';
const empty=()=>({leases:{},seen:{}});
const result=(status)=>({status});
const scopeOk=x=>HEX.test(x);
const safeScope=x=>typeof x==='string'&&scopeOk(x);
const secure=(o,names)=>fields(o,names);
export const domain=(type,scope,values)=>enc.encode(JSON.stringify(['YTM_WAKE_FIXTURE_V1',type,scope,...values]));
async function verify(key,sig,data){
  if(typeof key!=='string'||!KEY.test(key)||typeof sig!=='string'||!SIG.test(sig))return false;
  try{return await crypto.subtle.verify('Ed25519',await crypto.subtle.importKey('raw',fromHex(key),'Ed25519',false,['verify']),fromHex(sig),data);}catch{return false;}
}
const leaseFields=['scope','instance','role','publicKey','issuedAt','expiresAt','grantId','generation'];
export function grantPayload(g){return domain('grant',g.scope,[g.instance,g.role,g.publicKey,g.issuedAt,g.expiresAt,g.grantId,g.generation]);}
export function possessionPayload(g,c){return domain('possession',g.scope,[g.instance,g.role,g.grantId,g.generation,c]);}
export function controlPayload(c){return domain('control',c.scope,[c.action,c.instance,c.role,c.nonce,c.issuedAt,c.expiresAt,c.generation]);}
function validGrant(g,scope,now){
  return secure(g,leaseFields)&&g.scope===scope&&safeScope(g.instance)&&roleOk(g.role)&&typeof g.publicKey==='string'&&KEY.test(g.publicKey)&&
    safeScope(g.grantId)&&validTime(g.generation)&&g.generation>0&&validTime(g.issuedAt)&&validTime(g.expiresAt)&&g.issuedAt<=now&&
    g.expiresAt>now&&g.expiresAt-g.issuedAt<=MAX_LEASE;
}
function validControl(c,scope,now){
  return secure(c,['scope','action','instance','role','nonce','issuedAt','expiresAt','generation'])&&c.scope===scope&&
    ['wake','revoke'].includes(c.action)&&safeScope(c.instance)&&roleOk(c.role)&&safeScope(c.nonce)&&
    validTime(c.issuedAt)&&validTime(c.expiresAt)&&c.issuedAt<=now&&c.expiresAt>now&&c.expiresAt-c.issuedAt<=MAX_NOTICE&&
    validTime(c.generation)&&c.generation>0;
}
/**
 * The adapter is intentionally local/synthetic. transact must serialize and
 * atomically persist mutations. Missing state is initialized only by the
 * test fixture, never proposed as production anti-rollback authority.
 * Sockets/sinks are local to one runtime; losing them never queues work.
 */
export class WakeFixture {
  constructor({scope,relayPublicKey,store,clock=Date.now,nonce=random}){
    if(!safeScope(scope)||typeof relayPublicKey!=='string'||!KEY.test(relayPublicKey)||!store?.transact)throw Error('invalid fixture');
    this.scope=scope;this.relayPublicKey=relayPublicKey;this.store=store;this.clock=clock;this.nonce=nonce;
    this.challenges=new Map();this.sinks=new Map();this.tail=Promise.resolve();
  }
  prune(now){for(const [k,c] of this.challenges)if(c.deadline<=now)this.challenges.delete(k);}
  async challenge(grant,signature){
    const now=this.clock();this.prune(now);
    if(!validGrant(grant,this.scope,now)||!await verify(this.relayPublicKey,signature,grantPayload(grant)))return result('denied');
    this.prune(this.clock());if(this.challenges.size>=32)return result('busy');
    const c=this.nonce();if(!safeScope(c)||this.challenges.has(c))return result('busy');
    this.challenges.set(c,{grant:structuredClone(grant),deadline:now+CHALLENGE_TTL});
    return {status:'challenge',challenge:c};
  }
  serial(work){const r=this.tail.then(work,work);this.tail=r.catch(()=>{});return r;}
  attach(challenge,proof,sink){return this.serial(()=>this.attachInner(challenge,proof,sink));}
  async attachInner(challenge,proof,sink){
    const now=this.clock();this.prune(now);
    if(!safeScope(challenge)||typeof sink!=='function')return result('denied');
    const item=this.challenges.get(challenge);if(!item)return result('denied');
    this.challenges.delete(challenge); // consumed even if proof fails
    const g=item.grant;
    if(!validGrant(g,this.scope,now)||!await verify(g.publicKey,proof,possessionPayload(g,challenge)))return result('denied');
    try{
      return await this.store.transact(this.scope,state=>{
        const at=this.clock();if(!validGrant(g,this.scope,at))return result('denied');
        // A durable per-instance revocation marker survives expiry; a
        // separately authorized newer grant generation is required to enroll.
        const old=state.leases[g.instance];
        if(old&&old.role!==g.role||old?.generation>g.generation||old?.revoked&&old.generation>=g.generation)return result('denied');
        if(old?.generation===g.generation&&(old.grantId!==g.grantId||old.publicKey!==g.publicKey||old.expiresAt!==g.expiresAt))return result('denied');
        if(!old&&Object.keys(state.leases).length>=16)return result('busy');
        state.leases[g.instance]={role:g.role,generation:g.generation,grantId:g.grantId,publicKey:g.publicKey,expiresAt:g.expiresAt,revoked:false};
        // Expose an attach record only after durable commit succeeds below.
        return result('attached');
      }).then(r=>{if(r.status==='attached')this.sinks.set(g.instance,{generation:g.generation,grantId:g.grantId,expiresAt:g.expiresAt,sink});return r;});
    }catch{return result('unavailable');}
  }
  control(c,signature){return this.serial(()=>this.controlInner(c,signature));}
  async controlInner(c,signature){
    const now=this.clock();
    if(!validControl(c,this.scope,now)||!await verify(this.relayPublicKey,signature,controlPayload(c)))return result('denied');
    let decision;
    try{
      decision=await this.store.transact(this.scope,state=>{
        const at=this.clock();if(!validControl(c,this.scope,at))return result('denied');
        for(const [nonce,x] of Object.entries(state.seen))if(x<=at)delete state.seen[nonce];
        if(Object.hasOwn(state.seen,c.nonce))return result('replay');
        if(Object.keys(state.seen).length>=64)return result('busy');
        const g=state.leases[c.instance];
        if(!g||g.role!==c.role||g.generation!==c.generation||g.revoked)return result('denied');
        state.seen[c.nonce]=c.expiresAt;
        if(c.action==='revoke'){g.revoked=true;return result('revoked');}
        if(g.expiresAt<=at)return result('expired');
        return {status:'notice',grantId:g.grantId};
      });
    }catch{return result('unavailable');}
    if(decision.status==='revoked'){this.sinks.delete(c.instance);return decision;}
    if(decision.status!=='notice')return decision;
    const s=this.sinks.get(c.instance);
    if(!s||s.generation!==c.generation||s.grantId!==decision.grantId||s.expiresAt<=this.clock()||c.expiresAt<=this.clock())return result('offline');
    // At-most-one attempt per durable accepted nonce; no user command and no
    // retry/queue if a socket is gone or delivery outcome is ambiguous.
    try{s.sink(Object.freeze({kind:'reconnect',nonce:c.nonce,generation:c.generation,expiresAt:c.expiresAt}));return result('notice_sent');}
    catch{return result('delivery_unknown');}
  }
}
export function memoryFixtureStore(){
  const states=new Map();let tail=Promise.resolve(),failed=false;
  return {fail(){failed=true;},recover(){failed=false;},transact(scope,work){
    if(!safeScope(scope))throw Error('fixture scope');
    const run=tail.then(()=>{if(failed)throw Error('fixture unavailable');const copy=structuredClone(states.get(scope)||empty()),r=work(copy);states.set(scope,copy);return r;});
    tail=run.catch(()=>{});return run;
  }};
}
export default {async fetch(){return new Response('not found',{status:404});}};
