// Isolated embedded-PG filesystem lifecycle only. A private, cooperative
// test-owned tmp directory is mandatory; no URL or production path accepted.
// A lost application ACK does not authorize initializing a native directory.
// This is not a crash/power-loss or adversarial-local-filesystem guarantee.
import {closeSync,fstatSync,lstatSync,mkdirSync,openSync,readdirSync,realpathSync,unlinkSync} from 'node:fs';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
const bad=()=>Error('Native persistent fixture unconfirmed');
function privateRoot(path){
 if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path||
   dirname(path)!==realpathSync(tmpdir())||!/^ytmr-v3-pglite-[A-Za-z0-9]{6}$/.test(basename(path)))throw bad();
 const s=lstatSync(path);
 if(!s.isDirectory()||s.isSymbolicLink()||realpathSync(path)!==path||(s.mode&0o077)!==0||
   (typeof process.getuid==='function'&&s.uid!==process.getuid()))throw bad();
}
function directory(path){const s=lstatSync(path);if(!s.isDirectory()||s.isSymbolicLink()||realpathSync(path)!==path)throw bad();}
function marker(path){const s=lstatSync(path);if(!s.isFile()||s.isSymbolicLink()||s.size<=0||realpathSync(path)!==path)throw bad();}
function existing(root){
 privateRoot(root);const data=join(root,'pgdata');directory(data);directory(join(data,'global'));
 // PGlite auto-initializes if PG_VERSION is missing, including when pointed
 // at an empty pre-existing directory. Reject before constructing PGlite.
 marker(join(data,'PG_VERSION'));marker(join(data,'global','pg_control'));return data;
}
export function acquireNativePgFixtureDirectory(root,mode){
 let fd,lock,identity;
 const release=()=>{
  if(fd===undefined)return;
  const owned=fd;fd=undefined;
  try{
   // Never remove someone else's replacement lock after a local fault.
   const s=lstatSync(lock);
   if(s.dev===identity.dev&&s.ino===identity.ino&&s.isFile()&&!s.isSymbolicLink())unlinkSync(lock);
  }catch{/* A missing/replaced lock does not authorize further writes. */}
  closeSync(owned);
 };
 try{
  if(mode!=='initialize'&&mode!=='reopen_read_only')throw bad();
  privateRoot(root);
  if(mode==='reopen_read_only')existing(root);
  else if(readdirSync(root).length!==0)throw bad();
  lock=join(root,'fixture.lock');fd=openSync(lock,'wx',0o600);identity=fstatSync(fd);
  privateRoot(root);
  let data;
  if(mode==='initialize'){
   if(readdirSync(root).join(',')!=='fixture.lock')throw bad();
   data=join(root,'pgdata');mkdirSync(data,{mode:0o700});directory(data);
  }else data=existing(root);
  return Object.freeze({directory:data,release,verify:()=>{try{
   if(fd===undefined)throw bad();
   const s=lstatSync(lock);
   if(!s.isFile()||s.isSymbolicLink()||s.dev!==identity.dev||s.ino!==identity.ino)throw bad();
   return existing(root)===data;
  }catch{throw bad();}}});
 }catch{release();throw bad();}
}
