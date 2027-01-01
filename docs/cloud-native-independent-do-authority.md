# DB-independent authority transport and single-survivor acceptance

## Actual implementation boundary

`server/relay-scheduler-worker/native-independent-authority-do.mjs` is a
separate, unbound Cloudflare Worker entry + SQLite DO class. The existing
scheduler's wrangler.toml, Worker, routes, bindings, secrets and production
relay are unchanged. No D1/Neon/Supabase/Turso binding, background task,
alarm, automatic initialization or network call on construction. Default
Worker and DO deny unless explicitly enabled and completely pinned.
This is native transport for committed/pending **authority** history only,
not an active owner grant, logical per-operation acceptance, election
policy, ACK, production route or hosted qualification.

The exact client accepts independently pinned configuration:
- endpointUrl fixed HTTPS /v1/native-independent-authority (no parameters,
  credentials, port, redirects or fallback), namespace, generation,
  deploymentDigest, objectId from actual DO namespace, genesisDigest of
  independently retained exact retired journal genesis, endpointDigest,
  verifierDigest of independent Ed25519 transition public key, distinct
  floorVerifierDigest of external-floor public key, and budgetDigest.
- distinct 32-byte purpose-separated HMAC READ/CAS keys; do not use room
  token, scheduler key, provider SQL token, journal encryption key or root
  escrow secret. Independent pinned Ed25519 public key (never private key)
  for each exact CAS signed transition proof and a separate pinned verifier
  for external retained floor proof. HMAC proves trusted caller,
  not independent candidate/fence correctness. No production signer or
  key creation included.
- retainedFloor {sequence,digest} from independently retained durable
  evidence and mandatory callback readExternalFloorProof for a fresh signed
  exact latest external floor before each explicit call (callback with bounded
  5s abort-signal deadline; actual external source must enforce separate reserve). No learning a cold floor
  from server reply; preserve the latest accepted external floor separately.
  The signer must actually verify independent monotonic high-water and
  native restore controls; a signature by itself cannot prove that service
  did its job. Secret material and new external storage are not provisioned.
- explicit actual account capacity reserve callback, no optional fake
  allowance, one request per explicit method; fixed local deadline,
  no redirect/retry/auto-select.

`createNativeDoAuthorityClient({endpointUrl,pin,role,key,floor,reserve,
verificationKey,floorVerificationKey,readExternalFloorProof,fetchImpl})` performs no transport on construction.
`read()` obtains diagnostic exact latest observed journal bytes;
`readCommittedAuthority()` rejects unanchored newer native head and journal
preclaim not finalized, and returned authority body may itself be
pending/active/sealed, never grants authority. The external-floor envelope
uses exact fields version,kind=native-authority-external-floor-v1,pinDigest,
sequence,digest,restoreControlDigest,issuedAt,expiresAt; distinct pinned key,
fresh <=60s; native and client both verify. Status distinguishes observed
versus independently retained floor; transient confirmation expires with
proof and is cleared after a failed new attempt or clock rollback. CAS cannot proceed unless the exact
independent floor equals native current predecessor; new successful CAS
remains unanchored until the independent source retains it. CAS role alone exposes
`cas(beforeJournalRaw,afterJournalRaw,proof:{body,signature})`, using exact
adjacent original checkJournalCas and pinned signed transition evidence.
Proof body fields (exact canonical ordering):
version,kind=native-authority-transition-proof-v1,pinDigest,beforeDigest,
afterDigest,evidenceDigest,issuedAt,expiresAt. Fresh proof <=5min; historical
proof verification does not reopen a lease. Evidence digest describes
independent proof, does not establish the missing deployed issuer.
Same proof envelope is persisted with actual previous digest in immutable
history. Native unique sequence insert and exact readback occur in one
transactionSync; no external await or I/O inside. Outer Worker
authenticates exact canonical request, role and both signed proofs before
mandatory fixed-key Workers Rate Limiting binding and forwarding to sole
pinned object. Inner first durably reserves budget and consumes nonce in
a separate admission transaction before any history lookup. Duplicate
nonce, known nonce-cap rejection or later invalid floor/history now consumes
conservative allowance; invalid HMAC/proof rejected before DO. Exact schema
and marker reads precede admission, so denied-after-cap traffic still incurs
minimal native reads and invocation. Inner validates retired genesis,
pinned external floor, all contiguous records to native head at most16
advances, previous digests, exact adjacent checkJournalCas and independent
stored signatures; larger gap blocks. Unanchored suffix is diagnostic only. Native output gate handles storage commit before reply.
Reply HMAC binds role/object/deployment/pin/request nonce/operation/record.
Lost CAS ACK poisons mutation in same client; later exact readback only.
Unknown floor/missing row/schema conflict/expiry/replay/key mismatch fail
closed. No generic SQL/CAS from read key, no fallback, no reinitialization.
History is append-only in this runtime; independently signed and actually
retained latest floor/restore controls mandatory before hosted eligibility.
A valid but stale external signer proof still cannot establish latest
state; observed suffix cannot grant authority or CAS until independently
anchored. No full genesis-to-current recomputation on every call, only
complete bounded externally pinned floor-to-head suffix. No independently
qualified external floor issuer/retention yet.

No app payload or plaintext encryption key goes into this authority log.
The future **separate operation namespace** in same serialized DO must
accept only exact encrypted typed request envelope under current validated
ACTIVE owner/epoch/head and predecessor event digest, stable UUID and
content digest. Acceptance/ordered append and authority epoch change
serialize in same atomic SQLite transaction, without remote I/O. No
external side effect before accepted proof; DBs are exact materialized
projections, not independent authorities. Old remote physical transaction
may still finish, but cannot obtain new accepted logical commit; quarantine
old copy until exact replay/reconcile. All public read paths and
acknowledged effects must be tied to accepted materialized prefix. Native
drain/fence proof is required before allowing physical owner handoff if
this projection discipline isn't fully established. A DO wall-clock lease
cannot alone impose absolute remote PG/D1/Turso commit deadline. Future
expired grants must never self-renew. The current code retains false
productionEligible/authorityGranted/applicationAck.

## Cap and free-plan safety

[Cloudflare official DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
and [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
currently document on Free: 100k requests/day, 13k GB-s/day, 5M rows
read/day,100k rows written/day, 5GB total SQLite storage, 1GB per object;
reset 00:00 UTC. Account read/write exhaustion can prevent any SQLite DO
cold start, including existing scheduler. Account-specific current
entitlement and headroom remain required, not inferred from public plan.
No upgrade or paid tier. No poll, wake, periodic refresh or alarms.

Budget digest pins exact configured {requests,reads,writes} daily
conservative caps, max allowed 2k/2M/20k (not actual entitlement or default).
Each structurally valid authenticated, externally signed admitted request
reserves 1 request,4096 read rows,64 write rows before inspecting history; nonce read/prune max16 expired/initial count <=256,
dedicated READ cap192/90s reserves writer capacity. Native marker persists
reservation totals by UTC day, rejects clock rollback/inconsistent counters
or exhausted cap, and resets only when native day advances. Client must
also acquire actual current account reserve before call. This is planning
bound not exact billed metrics or guarantee of provider duration. Invalid remote traffic may still consume Worker/DO request quota; no claim
of DoS-proof availability. Mandatory native front-door binding
NATIVE_AUTHORITY_RATE_LIMITER with one deployment-pinned key is separate
from scheduler. [Cloudflare's rate limiter](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
is approximate/local per POP, not exact global account enforcement. Actual
account reserve/safe scoped ingress and native budget verification remain
hosted qualification gates; no auto-provisioned binding or paid rule. Requests have 5s caller deadline, uncertainty
readback without retry. Authority history max8192 rows, each raw <=64 KiB,
proof <=8 KiB plus metadata/index; no silent truncation, no automatic
deletion or reset. Existing scheduler consumption must be measured first.
Cap exhaustion leaves protected, no paid prompt or alternative authority.
Future high-frequency operation log needs its own bounded batching and
durable independently verified archive/compaction design before admission;
never delete unproven acknowledged history to fit free tier.

## Four precise hosted application-database survivor scenarios

Logical DB outage (network credentials/transport disabled ONLY in isolated
test relay), not full supplier/control-plane outage. Each case requires
actual authorized hosted native candidate resources, same actual independent
DO and exact verifier/boot, **no other app DB request even attempted**:

| Sole reachable app DB | Other three fenced off in isolated test | Required |
|---|---|---|
| Neon | Supabase,D1,Turso | Native PG named adapter, no legacy standby/witness requirement |
| Supabase | Neon,D1,Turso | Restricted native PG adapter, no Neon wake |
| Cloudflare D1 | Neon,Supabase,Turso | Actual native primary binding and exact durable atomic batch, no D1 witness fallback dependency |
| Turso | Neon,Supabase,D1 | Actual supported exact native primary transaction; current PATCH400 hosted preparation unresolved |

For each, provision only previously approved exact isolated resources,
all synthetic data and scoped credentials, bounded actual free headroom.
No production DB service interruption, forced primary change or shared
tokens. Pin source SHA, provider IDs/adapter/hosted eligibility, actual
external retired genesis lineage, DO identity, owner/grant, journal
endpoint and full exact 18-table portable schema. Retain and verify
18 tables, full 68 named-operation inventory digest + 9 real service
families, all ordinary raw routes either admitted or blocked; canonical
typed mutations, wide INT64/JSON, auth scopes, document links, dedup and
exact read/write proofs. In isolated case perform:
1. Hosted native readback before start, authenticated same DO exact
   committed genesis/active grant, actual qualified survivor provider
   latest accepted checkpoint and ordered log. Record exact control-plane
   health and app-data transport mask separately; injected blocking
   must fail before dispatch including provider health/scheduler telemetry.
2. With only survivor, real relay starts all nine data services and
   exercises all 68 named operations with actual durable log+native
   materialization, exact before/after/rollback and independent readbacks;
   compare canonical table digests and data/permissions preservation.
   Normal writes do not call app DB election majority; no other app DB
   SQL, awake, write, failover probe or credential use.
3. Lost ACK after durable acceptance, before and after remote materialization,
   crash before native result, retry same UUID, duplicated/reordered request,
   concurrent old/new epochs and stale digest. Exact result or pending,
   no duplicate or false ACK. Capture actual native transaction/accepted
   sequence and no stale authority. Negative cases invalid role/scope
   should issue no mutation.
4. Cold **Render process** reconstruction: discard all in-memory state,
   ephemeral disk/cache and connections and restart with same independently
   retained latest floor and configured keys. Same sole survivor and DO;
   native exact readback, no bootstrap or two-DB startup. Verify 18/68/9
   again and durable ACKs through restart. Distinguish actual isolated
   Render reboot from GitHub-hosted Linux process restart; if no authorized
   no-cost isolated Render resource exists, explicitly leave actual Render
   reboot unverified; do not restart production for rehearsal. Actual
   existing safe rollout/maintenance could verify boot after separate
   authorization, never force outage or alter owner.
5. Bring peers back ONLY in isolated scope, verify monotonic log replay,
   correct copy/guard quarantine and no old write. Verify empty/failed
   coordinator, quota cap, expired lease, lost authoritative journal,
   conflicting retained floor protect without application ACK. Restore
   authorized test resource state and revoke scoped keys/deployments;
   independent exact cleanup and cost observation. No production mutation.

Native Workerd local test in this candidate has **no application database
bindings** and runs actual separate Worker route + SQLite DO, race exact
two candidates, persisted signed evidence, restart, replay, wrong
key/clock/proof, quota cap, unknown CAS ACK, rollback and unexpected
trigger. This verifies native local contract only, no hosted case above.

## Full supplier outage and GitHub

D1 and DO share Cloudflare supplier/platform. Logical D1 application DB
loss need not lose a separate DO; full Cloudflare outage can remove
both. A sole reachable Neon/Supabase/Turso with DO unavailable cannot
safely elect a new owner or accept new logical commits without another
intersecting qualified authority and recoverable journal. Previously
admitted owner continuity is bounded by independently proven unexpired
grant, accepted data/replay and native fence. No unilateral renewal or
indefinite ACK with absent journal. Do not equate full supplier outage
with four logical DB-only cases. Supabase/Turso supplier correlation is
also separately modeled; logical names don't prove physical independence.

GitHub GraphQL [createCommitOnBranch](https://docs.github.com/en/graphql/reference/commits)
supports exact expectedHeadOid and atomically advances a named branch.
[REST ref updates](https://docs.github.com/en/rest/git/refs) with force=false
are fast-forward rules, not general expected-old-head CAS. A GitHub state
branch would need a separate protected state namespace and scoped Contents
write credential, no force deletion/reset, monotonic retained anchor and
actual native qualification. Current main-only requirement precludes a
new branch, and writing the application's main would mutate source,
trigger CI/deploy and expose durable metadata in repo. No approved
runtime token, branch or state repo. GitHub Actions logs/artifacts alone
are historical receipts, not authority. No GitHub provider calls or
runtime fallback. A second independent unilateral election endpoint
without intersection creates split brain; not a safe substitute.
Potential GitHub signed hash-only immutable receipt/election anchor
requires separate explicit future approval and no app material/key.
