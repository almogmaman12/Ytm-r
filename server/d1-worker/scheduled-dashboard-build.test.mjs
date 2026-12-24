import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
test('single-file dashboard fixture is the exact reviewed Worker and scheduled harness with dashboard LF-only schema variant',()=>{
  const base=read('./worker.mjs').replace('export function createWorker(','function createWorker(').replace('export default createWorker();','return createWorker;');
  const scheduled=read('./scheduled.mjs').replace("import {createWorker} from './worker.mjs';","")
    .replace('].map(Object.freeze));',"].map(row=>Object.freeze([row[0],row[1],row[2],row[3].replace(/\\n/g,'')])));");
  const bundle="// Single-file synthetic dashboard fixture; no production API.\nconst createWorker=(()=>{\n"+base+"\n})();\n"+scheduled;
  assert.equal(read('./scheduled-dashboard.mjs'),bundle);
  const fixture=read('./scheduled-fixture/schema.sql').split('\n').filter(line=>!line.startsWith('--')).join('').trimEnd();
  assert.equal(read('./scheduled-fixture/dashboard-schema.sql'),fixture);
});
