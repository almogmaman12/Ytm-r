// Offline-only immutable qualification inputs. There is deliberately no
// deploy command, account ID, credential, provider fetch, binding, seeding or
// claim of hosted qualification. Never run these schemas on a live database.
import {createHash} from 'node:crypto';
import {buildD1V3FixtureBundle} from './d1-v3-fixture-bundle.mjs';
import {sqliteV3FixtureSchema} from '../cloud-sqlite-v3-fixture.mjs';
import {d1V3ControlFixtureDDL,d1V3AuthorityFixtureDDL} from '../cloud-d1-v3-fixture-worker.mjs';
import {nativeQualificationSchemaDigest} from '../cloud-native-qualification.mjs';
import {FIXTURE_DDL as JOURNAL_DDL} from './journal-do-fixture.mjs';
const digest=raw=>createHash('sha256').update(raw).digest('hex');
export async function buildD1V3QualificationArtifacts(){
  // Fixed default-only entrypoints: never include the local test-only
  // provisioning subclass or expose a substitution from request inputs.
  const [raw,journal,store]=await Promise.all([buildD1V3FixtureBundle(),buildD1V3FixtureBundle({journalRequired:true}),buildD1V3FixtureBundle({journalStore:true})]);
  const app=JSON.stringify(sqliteV3FixtureSchema('d1',{generationBound:true}));
  if(digest(app)!==nativeQualificationSchemaDigest('Cloudflare D1'))throw Error('Fixture schema fingerprint mismatch');
  const entries={
    'app-schema.json':app,
    'control-schema.json':JSON.stringify(d1V3ControlFixtureDDL),
    'authority-schema.json':JSON.stringify(d1V3AuthorityFixtureDDL),
    'journal-schema.json':JSON.stringify(JOURNAL_DDL),
    'raw-fixture-worker.mjs':raw.script,
    'journal-required-fixture-worker.mjs':journal.script,
    'journal-store-fixture-worker.mjs':store.script
  };
  const files=Object.freeze(Object.fromEntries(Object.entries(entries).map(([name,content])=>[name,Object.freeze({content,digest:digest(content),bytes:Buffer.byteLength(content)})])));
  const manifest=Object.freeze({version:1,kind:'offline-isolated-d1-v3-fixture-artifacts',provider:'Cloudflare D1',productionEligible:false,hostedCapabilityConfirmed:false,
    files:Object.freeze(Object.fromEntries(Object.entries(files).map(([name,{digest,bytes}])=>[name,Object.freeze({digest,bytes})]))) });
  return Object.freeze({manifest,files});
}
