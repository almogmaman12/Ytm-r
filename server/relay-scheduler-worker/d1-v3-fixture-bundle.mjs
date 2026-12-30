import {createRequire,isBuiltin} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

// Local-only bundle via existing pinned Wrangler esbuild dependency. Worker
// ESM cannot rely on a Node global require; bridge static CJS builtin imports
// to actual nodejs_compat ESM imports. No shims emulate D1 or crypto.
const require=createRequire(import.meta.url);
const wranglerRequire=createRequire(require.resolve('wrangler/package.json'));
const esbuild=wranglerRequire('esbuild');
const builtinBridge={name:'ytmr-worker-node-builtin-esm',setup(build){
  build.onResolve({filter:/.*/},args=>{
    if(!isBuiltin(args.path)||args.kind!=='require-call')return;
    return {path:args.path.startsWith('node:')?args.path:'node:'+args.path,namespace:'ytmr-native-builtin'};
  });
  build.onLoad({filter:/.*/,namespace:'ytmr-native-builtin'},args=>{
    const id=JSON.stringify(args.path);
    return {contents:'import * as native from '+id+'; export * from '+id+'; export default native.default ?? native;',loader:'js'};
  });
}};
export async function buildD1V3FixtureBundle({journalRequired=false,journalStore=false,localTestEntry=null}={}){
  if(journalStore&&journalRequired||localTestEntry!==null&&(journalStore||journalRequired))throw Error('Ambiguous fixture bundle target');
  // This developer-only helper never deploys. A test entry is supplied only
  // by local fixtures; journal-required production substitute is not enabled.
  const contents=localTestEntry??(journalStore?"export { default, JournalFixture } from './relay-scheduler-worker/journal-do-fixture.mjs';":journalRequired?"export { default } from './cloud-d1-v3-journal-fixture-worker.mjs';":"export { default } from './cloud-d1-v3-fixture-worker.mjs';");
  const b=await esbuild.build({stdin:{contents,resolveDir:fileURLToPath(new URL('../',import.meta.url)),sourcefile:'d1-v3-worker-entry.mjs',loader:'js'},
    // Pin esbuild's file-label/module-ID basis; identical inputs must produce
    // identical bytes when invoked from the repository root or fixture directory.
    absWorkingDir:fileURLToPath(new URL('./',import.meta.url)),
    bundle:true,write:false,format:'esm',platform:'node',target:'es2022',plugins:[builtinBridge],
    // The existing CJS atomic module also contains dormant PG/Turso paths;
    // do not bring a PostgreSQL driver into this D1-only Worker. Calling an
    // external PG branch would fail; this test requires no such dependency.
    external:['pg','pg-native'],logLevel:'silent'});
  if(b.outputFiles.length!==1)throw Error('Unexpected fixture bundle outputs');
  const script=b.outputFiles[0].text;
  return Object.freeze({script,digest:createHash('sha256').update(script).digest('hex'),productionEligible:false});
}
