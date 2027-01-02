import fixture,{singleD1QualificationBindings} from './single-d1-qualification-worker.mjs';
import {wrapSingleD1RateEnv} from './single-d1-isolated-rate.mjs';
const observe='/qualification/single-d1/v1/observe-do';
export default {async fetch(req,env){
 try{
  const wrapped=wrapSingleD1RateEnv(env,singleD1QualificationBindings),res=await fixture.fetch(req,wrapped.env);
  if(new URL(req.url).pathname!==observe||res.status!==200)return res;
  const value=await res.json();
  if(JSON.stringify(value.rateKeyProof)!==JSON.stringify(wrapped.proof))throw Error();
  return new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }catch{return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});}
}};
