import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,copyFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
test('hosted app scheduled fixture is exact generated current provider SQL',t=>{
  const tmp=mkdtempSync(join(tmpdir(),'ytmr-d1-app-fixture-'));t.after(()=>rmSync(tmp,{recursive:true,force:true}));
  for(const name of ['build.cjs','worker-template.mjs'])copyFileSync(fileURLToPath(new URL('./'+name,import.meta.url)),join(tmp,name));
  const source=fileURLToPath(new URL('../../',import.meta.url));
  const built=spawnSync(process.execPath,[join(tmp,'build.cjs'),source],{encoding:'utf8'});
  assert.equal(built.status,0,built.stderr);
  for(const name of ['worker.mjs','schema.sql'])assert.deepEqual(readFileSync(join(tmp,name)),readFileSync(new URL('./'+name,import.meta.url)),name);
});
