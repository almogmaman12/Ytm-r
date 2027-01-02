'use strict';
// Portable lossless preference parser; no host services, routing or providers.
const {canonicalJson}=require('./cloud-portable');
// canonicalJson rejects duplicate keys at every depth and preserves exact
// JSON numerals. Split canonical object fields as raw values so a preference
// patch does not round or discard unknown data introduced by a future version.
function preferenceFields(input){
 const text=canonicalJson(input);
 if(text[0]!=='{')throw Error('Notification preference base cannot be merged safely');
 const fields=new Map();
 function stringEnd(i){for(i++;i<text.length;i++){if(text[i]==='\\')i++;else if(text[i]==='"')return i+1;}throw Error('Invalid preference field');}
 let at=1;
 while(at<text.length-1){
  const end=stringEnd(at),key=JSON.parse(text.slice(at,end));
  if(text[end]!==':')throw Error('Invalid preference field');
  const begin=end+1;let i=begin,depth=0;
  for(;i<text.length;i++){
   const c=text[i];
   if(c==='"'){i=stringEnd(i)-1;continue;}
   if(c==='{'||c==='['){depth++;continue;}
   if(c==='}'||c===']'){if(depth===0)break;depth--;continue;}
   if(c===','&&depth===0)break;
  }
  fields.set(key,text.slice(begin,i));at=i+1;
 }
 return fields;
}
function preferenceDocument(data){
 if(data===null)return {fields:new Map(),cloud:new Map(),view:{}};
 const canonical=canonicalJson(data),fields=preferenceFields(canonical),rawCloud=fields.get('cloud');
 const cloud=rawCloud===undefined||rawCloud==='null'?new Map():preferenceFields(rawCloud);
 // View is only used to derive known display/notification values. It is
 // never serialized back as the persisted predecessor.
 return {fields,cloud,view:JSON.parse(canonical)};
}
module.exports={preferenceDocument};
