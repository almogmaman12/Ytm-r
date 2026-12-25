import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const here=dirname(fileURLToPath(import.meta.url));
test('fixed fencing fixture original and dashboard builds are reproducible and credential-free',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ytmr-fence-build-'));
  try{
    for(const name of ['build.cjs','worker-template.mjs'])await cp(join(here,name),join(dir,name));
    execFileSync(process.execPath,[join(dir,'build.cjs'),resolve(here,'../..')],{stdio:'ignore'});
    for(const name of ['schema.sql','schema-statements.json','worker.mjs','dashboard-schema.sql','dashboard-statements.json','worker-dashboard.mjs'])
      assert.deepEqual(await readFile(join(dir,name)),await readFile(join(here,name)),name);
  }finally{await rm(dir,{recursive:true,force:true});}
});
