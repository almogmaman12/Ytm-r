import {SingleD1QualificationAuthority as NativeFixture,singleD1AuthorityBindings} from './single-d1-qualification-worker.mjs';
import {wrapSingleD1RateEnv} from './single-d1-isolated-rate.mjs';
const observe='/qualification/single-d1/v1/observe-do';
export class SingleD1QualificationAuthority extends NativeFixture{
 constructor(ctx,env){const wrapped=wrapSingleD1RateEnv(env,singleD1AuthorityBindings);super(ctx,wrapped.env);this.rateProof=wrapped.proof;}
 async fetch(req){
  const res=await super.fetch(req);if(new URL(req.url).pathname!==observe||res.status!==200)return res;
  try{return new Response(JSON.stringify({...await res.json(),rateKeyProof:this.rateProof}),{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}catch{return new Response(null,{status:404});}
 }
}
export default {fetch(){return new Response(null,{status:404});}};
