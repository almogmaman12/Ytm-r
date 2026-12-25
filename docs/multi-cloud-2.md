# Multi-Cloud 2.0 — staged resilience

This release preserves the existing PostgreSQL data plane and adds audited
preparation for portable shadow databases. **A connected provider, a backup,
an adapter unit test, or a shadow checkpoint is not a writer election.** D1 and
Turso must not be presented as production primary databases until the entire
application has passed live adapter, migration, checkpoint, and fencing tests
using isolated data and credentials.

## Current architecture

```text
Owner phone / existing Companion and extension
                    |
                 Render relay
                    |
            D1 CAS ownership witness
                    |
             Neon <----> Supabase
          sealed/fenced PostgreSQL pair
                    |
        sealed read-only portable export
                    |
           Turso shadow (gated, read-only)
                    |
         D1 binding adapter (isolated tests only)

Upstash Redis + Cloudflare KV + D1/Turso layout cache
Supabase encrypted rotating backups + Turso verified fallback/copy
```

The active PostgreSQL owner is selected by the existing D1 witness; writes are
guarded by the exact witness epoch and the database's native transaction fence.
The checkpoint consists of all supported application tables plus typed indexes,
keys, constraints, revisions and cryptographic digest. There are currently 18
application tables. New portable tables require an explicit versioned manifest
and adapter coverage. Unsupported schema or data does not silently disappear.

## Ownership and failover

- A missing ownership record is not a new installation. Runtime initialization
  cannot recreate epoch 1; a genuinely existing sealed epoch 1 is valid.
- Cold startup compares both PostgreSQL database guards and the witness.
  If either guard cannot be observed, the relay stays in a protected startup
  state rather than risk accepting a restored, stale ownership record. A
  previously verified running relay can still fail over using the exact sealed
  checkpoint. A restored witness must not be trusted as a backup.
- No independent Redis/KV fallback lock. D1 is still the single ownership
  authority and failure domain. D1 outage can block writes even if PG is healthy.
- Existing owner sessions may retain a bounded live playback control path in
  degraded mode. New sessions, guest commands and protected data operations
  fail closed when database authorization is unavailable. Unconfirmed writes
  are not replayed. Fresh guest permission checks are bounded by the existing
  request limit and one concurrent lookup per socket.
- Cold-start protection can reduce availability if Neon is exhausted, because
  a safe start may require waiting for both guards. Deploy only when both
  current PostgreSQL endpoints are reachable and a recent verified checkpoint
  exists. Never force production failover as a test.

## Portable shadows (not eligible writers)

Explicit named operations cover the migrated schemas and a broad set of app
operations. Integer values are exact decimal strings across HTTP; JSON
canonicalization preserves numeric lexemes and sorts object keys without JS
number rounding. SQLite constraints and indexes are checked, and captured
portable inventories are validated before any remote batch. Shadow copy
publishes a separate checkpoint token after bounded, verified batches, checks
the original PG seal before each commit, preserves deletions, quarantines
partial copies, and resumes by re-diffing existing data. No writer permission
is produced.

The Turso shadow runtime is disabled by default. The server-side activation
gate `CLOUD_PORTABLE_SHADOW_TURSO=1` is only appropriate after independent,
isolated verification of the existing Turso account's real transactional
batch transport and storage/usage eligibility. The owner can explicitly
initialize an empty shadow from Cloud Manager, or request normal sync.
Initialization refuses mixed/unknown schemas, missing marker records and
unexpected triggers; it preserves the existing layout/archive tables. It
only copies data from a verified sealed PostgreSQL snapshot. Source capture
releases the PG transaction before remote writes. A six-hour cadence,
30-minute manual minimum, per-run batch cap and verified remaining budget
protect free allowances. A changed seal aborts the copy; the partial generation
is not eligible for promotion. This is incremental by row-digest difference
but inventories still scan the tables. It is not a CDC log.

D1 REST remains the ownership/control-plane API, not an interactive SQL
transaction transport. A real D1 Worker binding with atomic batches and
primary-session reads is necessary for the separate application adapter.
No such deployment is asserted by this feature. Both PG databases
unavailable means protected emergency mode, not automatic Turso/D1 promotion.
No full relay redundancy is claimed: Render remains required for live remote
connections and the existing permanent document URLs.

## Emergency outbox

The owner-only layout operation implementation uses an encrypted UUID-bound
intent with exact revision, expiry, fresh owner authorization and a fenced
transactional receipt. Uncertain sends are quarantined and can only be checked
against an authoritative receipt, not automatically replayed. An expired or
unresolved operation is not silently discarded. Redis atomic single-key CAS
transport is implemented but **durability is not asserted**: the existing
Upstash free deployment's persistence, no-eviction configuration, and actual
Lua contract require independent verification; it is not a consensus witness.
The local SQLite queue adapter requires a proven persistent volume, which the
existing free Render filesystem does not supply. The live queue remains
disabled instead of falsely acknowledging a durable write. Security-sensitive
or non-idempotent actions are never queued.

## Backup, quota, and phone control

An encrypted archive is authenticated and decompressed before publication.
A verified Supabase backup can be duplicated into Turso only if fresh provider
metrics and local reserve show sufficient space/calls. Turso's published
multipart manifest and all referenced chunks are read back after publication.
Secondary failure is separately visible; it does not erase successful
primary backup proof. Existing seven-slot retention is unchanged. A backup
never mints an ownership epoch. The multi-part fallback is not a distributed
ownership mechanism; overlapping external writers are outside that archive
protocol's guarantee.

Provider usage and published free limits are separated from partial relay
counters and estimates. Unknown/stale capacity does not authorize new
portable replication, or release a previously observed quota hold. D1's
500 MB per database and 5 GB account limits are separate. No new billing
credentials or paid services are introduced. Actual future consumption impact
must be measured after deployment; synthetic tests do not establish it.

Cloud Manager shows primary/witness, exact checkpoint cursors/counters,
eligible vs gated providers, verified backup copies, unknown/pending versus
confirmed queue data, shadow progress, and degraded operation. Existing
owner/guest boundaries are retained. Alerts are rate-limited and severity
grouped. Hebrew/English UI is preserved.

## Independent verification

Use `npm ci` then `npm test` under `server`, including real PGlite and
in-memory SQLite fixtures, 64 synthetic provider availability combinations
(where SQLite writer election is explicitly forbidden), lost acknowledgements,
stale witness restoration, malformed JSON/I64, portable checkpoint races,
recovered snapshots, outbox authority, and full existing relay/application
tests. GitHub Actions includes Chromium phone layout tests and compatibility
checks. Do not weaken a failing integration test or claim a real-provider
outage, four-primary operation, or client update has been verified from these
isolated fixtures. No live production outages or quota exhaustion are used
for test cases.

## Validation and live named-operation integration (second stage)

- Real provider capability testing is separate from application authority.
  Turso runs a bounded synthetic check only with verified quota reserve:
  exact wide integers, transaction rollback, one winning concurrent CAS,
  fresh readback and marker-checked cleanup. A durable encrypted proof marker
  prevents an uncertain prior probe from being repeated after a relay restart.
  The proof is scoped to the configured provider and verifier version. A
  successful probe is necessary for optional Turso shadow initialization;
  it is not sufficient for production writer promotion. By default the
  shadow copy gate remains disabled.
- Upstash management metadata must match the configured database, confirm
  Free/no auto-upgrade/no eviction/single-region settings and measured command
  and storage reserves before an expiring synthetic key is tested. A probe
  verifies bounded Lua commands, not global persistence guarantees; it does
  not enable durable queue acknowledgement. The existing Linux phone/relay CI runs the actual scripts inside a
  disposable loopback-only Redis 7 container with fictional data.
- The isolated D1 binding capability Worker is in `server/d1-worker/`.
  It accepts only an authenticated HMAC-signed named test operation with
  persisted nonce replay protection, bounded rate and an explicitly isolated
  synthetic database. The existing D1 ownership witness is never a binding
  of this Worker. Existing free-account quota and Workers deployment
  permissions must be verified before any real deployment. The Worker is
  not automatically deployed by this release.
- The actual paired-device and AI document-share services now use named
  operations on the existing fenced PostgreSQL data plane, including a
  server-only atomic batch transport and a second public document-access CAS.
  If the link is rotated, revoked, or the configuration/snapshot changes
  during a request, prepared content is not released using stale authorization.
  Isolated HTTP document-link and paired-device integration tests use both
  real PostgreSQL semantics and both explicit SQLite dialects. Existing
  PostgreSQL-only service paths still need migration and authority validation
  before a fourth-provider writer can serve the full application.

## Phase 3: service entry points and automatic shadow provisioning

The existing PostgreSQL relay now routes calendar snapshots and notifications,
encrypted Companion backups, device activity, phone layouts, listening
statistics, System Center and System Ops via the explicit named operation
registry as well as paired devices and AI shares. Old PostgreSQL schemas and
legacy initialization remain supported; SQLite uses an explicit separately
validated schema initializer. Four-provider synthetic integration tests run
the actual service entry points, including room/permission isolation, backup
authentication and exact integer wire types, lost acknowledgements, retention,
and transaction semantics. They are not proof that remote SQLite providers
can replace the entire production PostgreSQL router.

Deployment may additionally authorize `CLOUD_PORTABLE_SHADOW_BOOTSTRAP=1`
alongside the Turso shadow gate, only following successful persisted real
provider capability proof and with verified reserved quota. This permits
provisioning an empty verified schema, not overwriting a partial/foreign
schema or granting writer authority. Interrupted/stale source captures may
retry after one hour; normal successful scheduling remains six hours.
Actual completion still requires a matching source checkpoint and full digest.

A bounded D1/Workers read-only management preflight reports visible inventory,
token status and declared permissions without exposing token values, resource
IDs, or raw errors. A visible resource list is not proof of write permission,
verified billing plan, or a live Worker binding; actual action eligibility
remains false pending independent verification. No live D1 schema or Worker
deployment is performed by the preflight. Local SQLite write guards and
transaction tickets are separate isolated fixtures, not an elected writer
or a replacement witness.

Redis queue probes expose the precise reason for conservative deferral; a
verified terminal receipt may be explicitly acknowledged by an authenticated
owner, never an uncertain dispatch. The queue remains inactive until remote
durability and current authorization guarantees have been proven.

## Phase 4: historical-shadow catch-up and isolated disaster exercises

Automatic shadow copying waits for the initial PostgreSQL seal rather than
provisioning before the router is ready. Safe deferral reasons are logged
once per transition; failed source captures retry on a bounded cadence.
A copy of an immutable, verified checkpoint may complete after live writes
advance the authority. The specific proof must have been issued by the
in-process verified capture, the D1 witness must remain healthy and monotonic,
and the target marker atomically rejects older/conflicting generations.
It is a **verified historical copy**, not a current standby: the phone
dynamically compares the live epoch and cursor, and writer eligibility
remains false even for current-at-verification copies. Attempts report
source inventory pages and target batch requests; those are actual operations,
not a provider's billed row count.

The D1 metadata audit checks available billing subscription evidence,
visible inventory and declared Worker-management permissions. Worker
requests from the account's provider adaptive analytics are explicitly
estimated, not a billing total. A missing/partial read, unknown plan or
unverified namespace must never establish capacity or authorize deployment.
No Worker or D1 application namespace is created by these observations.

The isolated portable election fixture tests promotion through all four
provider roles, monotonic authority transitions and local fences; it does
not replace the live D1 witness or activate any SQLite writer. The isolated
reverse recovery path reconstructs an empty dedicated PostgreSQL recovery
schema from a checked frozen SQLite source, without overwriting live
schemas; targets remain non-electable. See the component-specific
recovery and election documentation. The D1 outbox candidate is separate
from the witness and requires a dedicated verified Worker binding.
It remains disabled and does not claim durable acknowledgement. The
checkpoint-cost prototype measures synthetic changed-key discovery savings
while preserving full verification; it does not change live checkpoint
cadence or quota consumption.

The existing Render-hosted connections and permanent document URLs still
depend on Render. The phone's service worker keeps only a generic shell
available offline. There is no new public health endpoint, independent
relay, or authentication bypass. All live provider and four-database
promotion claims require additional real isolation, authority migration,
provider compatibility and recovery evidence.

Independent review reproduced an inbound foreign-key cascade on both local
SQLite and PostgreSQL recovery fixtures. The shadow path now checks foreign
keys in both directions, unexpected triggers/indexes and writer/witness
metadata *inside every atomic target batch*, before checkpoint or row changes.
The separate PostgreSQL recovery target restricts the exposed reader to
named operations, locks only the dedicated qualified schema relations,
rechecks exact schema and rejects inbound dependencies, inheritance, rules,
triggers and other incompatible objects. The new regressions verify that
unrelated rows and the previous marker remain unchanged after rejected
recovery. Tests also reject direct application mutation of ownership or
activation-receipt metadata. A provider that cannot execute the dependency
guard fails closed; real D1 binding behavior remains unproven.

## Phase 5: named dispatch within authority, finite quota reservation

The active PostgreSQL relay now compiles named operations inside its serial
authority boundary, selecting the provider dialect only from the verified
router state. Existing PG-to-PG failover still uses the same dialect. The
explicit share-slot protocol may use up to twenty acknowledged sub-batches;
it recompiles no client SQL and does not retry ambiguous dispatches. No
SQLite primary is enabled. This seam is necessary before introducing a new
writer dialect but does not change existing authentication or permissions.

A finite Turso shadow run reserves its maximum 120 local requests up front,
retains the final quarter of the local allowance, and still checks fresh
provider quota pressure and cooldown before every request. A forecast based
on a one-time burst cannot invalidate the same reserved bounded job, but
actual quota, request cap, schema or authority failures still stop copying.
The run logs only aggregate page/batch counts and verified outcomes.

A separate read-only Turso account preflight checks the provider's actual
free plan, disabled overages, visible namespace inventory and current
organization-wide usage, without logging IDs or secrets. An optional
`CLOUD_TURSO_SYNTHETIC_TEST=1` gate can run a bounded actual integration
probe only after the primary shadow is complete and quota is reserved.
It requires a newly and uniquely named empty size-limited database in the
existing single group, exact distinct resource identity, a short-lived
database-scoped token and a persistent encrypted one-shot claim. There is
no seed from real records, no new group or account. Its fixed synthetic
suite verifies all 18 portable schemas/row lifecycles and representative
named operations, and verifies cleanup. A lost or ambiguous acknowledgement
cannot authorize repeated creation. Results are not production failover proof.
See [isolated Turso lifecycle](multi-cloud-turso-isolation.md).

The isolated smoke suite measured 24 Hrana batches, 217 conditional steps and
57,194 request JSON bytes on the local SQLite/Hrana fixture; these are
synthetic transport measurements, not production billed usage. A durable
claim is spent before creation and prevents repeat after a process restart
or uncertain create acknowledgement while the claim store remains intact.
No system using a single restored authority can prove an administrative
rollback of all its corresponding records. The creation gate should therefore
be disabled after the test settles; authenticated proof readback remains
available with the gate off. Turso currently documents cleanup by database
name; the lifecycle uses a fresh exact immutable-ID/host/name readback and
unique 128-bit synthetic name, and refuses any uncertain or mismatched
cleanup. This cannot eliminate an external administrator's simultaneous
same-name replacement race; it is not general production database deletion.

## Phase 6: actual copy bottleneck and guarded owner controls

Production verification identified a concrete bottleneck: the prior shadow
attempt consumed 117 PostgreSQL source-page reads and only three Turso
requests, reaching a mistakenly shared 120-request cap before completing
capture. Source-page and target HTTP limits are now separate (240 and 120,
respectively). The finite target budget retains at least 25% local headroom;
optional witness traffic requires fresh account-scoped D1 daily row evidence
below reserve. High-volume portable telemetry/session tables can use 512-row
pages, other application tables retain the smaller default. Source capture
checks a 30-second elapsed gate between pages and target HTTP responses have
an explicit 8 MiB ceiling. Provider pressure, verified seal, exact schema and
row/byte bounds remain required.

Only the explicitly non-electable SQLite shadow uses prepared JSON-array
bulk mutations, up to 256 canonical rows per statement and eight statements
per bounded atomic transaction. Byte limits include the checkpoint and
dependency guard plus transport headroom. The CAS and all-row digest remain
mandatory; all divergent keys are removed before upserts, and partial
generations after lost acknowledgements are re-diffed, never elected.
No generic SQL string substitution or PostgreSQL recovery changes.
A local 15,000-row PostgreSQL/SQLite fixture verified the complete digest
with 48 source pages and 83 target batches, below both caps. These are
synthetic operation counts, not provider billing. Live readback is required.

Cloud Manager now supports an explicitly confirmed manual promotion only
between the existing PostgreSQL providers. It binds the exact current
checkpoint/owner/target and requires healthy verified ownership, current
target quota evidence, D1 reserve and the five-minute cooldown. Stale
requests and optional monitoring uncertainty do not change ownership.
A confirmed owner change still needs the next sealed checkpoint; a later
healthy-Neon automatic failback is possible under the existing policy.
A lost CAS acknowledgement cannot trigger premature failback: the cooldown
checks the durable last ownership event, including after restart/recovery.
An optional report failure cannot hide the actual promotion outcome.
No production manual failover was invoked for demonstration.

A separate Turso encrypted-outbox candidate is documented and tested in
isolation. Its `durable:false` status remains mandatory until the existing
account's exact durability/region status, separate scoped namespace, fresh
owner authorization, fenced replay receipts and actual remote persistence
are verified. The D1 billing audit can use an already-configured distinct
analytics credential only after an explicit billing permission denial;
it remains a read-only account-scoped check. Turso preflight reports exact
sanitized configuration failures. Neither provider is enabled as a writer
or as an unproven emergency queue.

## Phase 7: actual Turso readback and independent archive recovery

Phase 6's production run verified the first portable Turso generation at
12:18:29 UTC on 2026-12-24: 18 tables, 16,293 inserted rows, 48 source
inventory pages and 84 target requests. The authoritative source advanced
while the immutable capture was copied, so the result is verified historical,
not an electable standby. These operation counters are measured; they are
not the provider's billed rows or a claim of quota savings. The live
PostgreSQL writer and verified PG checkpoints remain authoritative.

If a historical shadow is followed by a source seal remaining unchanged over
two minutes, the bounded schedule may perform a catch-up after the existing
30-minute floor rather than waiting a full hour. The same provider and
witness reserve, identity, integrity and data-plane checks apply. It never
wakes idle Neon merely to capture an optional shadow. A matching verified
Turso generation still lacks production writer qualification.

The optional authenticated secondary archive protocol is described in
[multi-cloud-archive-copy.md](multi-cloud-archive-copy.md). It copies an
existing committed encrypted Supabase archive into distinct immutable Turso
generations, not a second live data capture. It never promotes a database
using a backup. Existing rotating legacy archives and primary backups
remain available; a secondary failure cannot erase the verified primary.
Saved-at proof is committed backup chronology, not the application epoch.

The transactional PostgreSQL change-journal fixture in
cloud-pg-journal.js is intentionally restricted to randomized synthetic
schemas. Tests cover 18 named tables, inserts/deletes and old/new composite
keys, exact bigint revisions, rollback, bounded ring retention and missing
journal gaps. It can propose changed keys only, not authorize a writer or
replace a complete integrity digest. Production write amplification,
replica-journal ownership migration and full verification need further
qualification before activating a live journal. Current shadow copying
remains bounded full-inventory verification with incremental row mutations.

During database authorization uncertainty the already authenticated, secure
owner connection may also refresh live playback state and bounded connection
diagnostics. Guests, private browser tabs, Windows actions/settings, document
access, password operations, permission changes and other database-backed
writes remain blocked. This preserves useful status without pretending that
an outage authorizes protected data or an unverified queue.

## Phase 8: backup scheduling and verified free-plan metadata

The Phase 7 production deployment verified an additional historical Turso
checkpoint at 12:34:38 UTC on 2026-12-24 (18 tables, 48 source pages,
104 target requests, 20 inserted and three removed rows). At 12:35:15 UTC,
readback verified a secondary Turso encrypted archive of 1,175,696 bytes in
three parts, using 12 requests. These counters describe the observed copy,
not billed provider usage. Production has not elected a SQLite writer.

The independently authenticated encrypted archive is no longer blocked by a
perpetually deferred or unhealthy optional application shadow. A due archive
can consume one bounded attempt before the next optional shadow retry; jobs
remain mutually exclusive and the hourly retry floor, fresh quota check,
source authentication, monotonically committed archive proof and final
readback are unchanged. No D1 ownership decision is involved in copying an
already committed encrypted backup.

The Turso preflight checks the provider's live organization plan catalog and
subscription in addition to the organization record, matching a recognized
free plan ID and exact subscription timeline. The official plan name may be
`starter`; neither the name nor the published marketing limits alone is
billing evidence. A matching zero-price catalog entry, disabled overages,
explicit direct management and read/write access, measured usage, and
validated provider-specific quotas are required. Contradictory, missing or
paid metadata cannot authorize creating a test database. The stricter of
published and provider-specific quotas is retained. See the official
[Turso plans API](https://docs.turso.tech/api-reference/organizations/plans)
and [subscription API](https://docs.turso.tech/api-reference/organizations/subscription).

Phase 8 was also verified in production: a relay restart read back the same
1,175,696 encrypted bytes using four requests without rewriting the archive.
The application shadow again verified 18 historical tables (48 source
pages, 103 target requests, 16 inserted and two removed rows). The new
billing preflight still blocked isolated database creation when the provider
catalog/subscription could not corroborate the free plan. This is not a
claim that the organization is paid; it means billing evidence is insufficient.

The billing diagnostics report only enumerated endpoint and validation
statuses, never raw account, plan, payment, pricing, token or resource IDs.
The gate remains closed on ambiguous identity, pricing, timeline, overages,
or quotas. No additional database is created simply to discover whether it
would incur costs.

The existing visual suite retains all assertions, with bounded Chromium
DevTools startup, request and cleanup deadlines and descriptive step labels.
A synthetic transport regression verifies reply handling, expiry, send error,
WebSocket close/error, and malformed messages independently of Chromium.
The relay volume test now awaits the actual single response under a bounded
deadline; it still requires the exact clamped value and never retries a command.

Phase 9 production diagnostics identified the exact initial Turso refusal:
both management endpoints responded, but the organization and current
subscription billing-cycle fields did not corroborate under the earlier
strict comparison. The official [organization API](https://docs.turso.tech/api-reference/organizations/list)
describes its cycle as applying to a paid plan when present. The free-plan
validator now treats an omitted, null or empty cycle as not applicable
only if the recognized exact plan identity, complete zero-price catalog
and explicitly disabled overages are independently corroborated first.
Unknown cycles and two different explicit cycles still block creation.
Every plan price, quota, current usage, identity and isolated lifecycle
safeguard remains required. The phone shows only a sanitized cycle verdict.

Phase 10 verified the deployed Turso account's zero-cost plan and explicitly
disabled overages. The provider returned one unspecified billing cycle, which
is permitted under the previously documented zero-price safeguards. Isolated
database creation remained blocked at exact existing group verification.

The expanded group preflight now distinguishes metadata availability,
database identity, group identity, location count, quota and inventory
agreement. It can acknowledge multiple **already allocated** groups only if
the provider's complete group inventory agrees with usage and static verified
plan limits; the selected test group must still have one location. Creating a
database does not request a new group or location. The existing group identity
is independently reread before create, before granting temporary access and
before exact-identity cleanup. Mismatches fail closed; no broad cleanup or new
paid service is attempted. Dynamic quotas retain their previous reserve.

The tested authority migration experiment is described in
[multi-cloud-witness-migration.md](multi-cloud-witness-migration.md).
It has no live writer or migration activation path. Separately verified native
PG and canonical portable seals, exact single-row CAS, lost acknowledgement
and conservative cold startup tests preserve the existing authority.
A further test-only retirement experiment advances the PG guard epoch and
binds a non-writable phase to the v2 migration ID. It demonstrates an old
cold router refusing a D1-only restore of the prior v1 body after a partial
and a complete retirement. No production schema changes are made; complete
multi-store rollback and stale live v1/partial retirement recovery remain
unqualified. No SQLite writer is elected from these fixtures.

[Turso's published durability policy](https://docs.turso.tech/cloud/durability)
is conditional on account registration or upgrade after 2025-03-17 and
AWS-backed placement. Its ordinary metadata does not prove the account
registration/upgrade date. The existing queue candidate stays disabled and
never claims durable acknowledgement based on plan or region alone.

## Phase 12: distinguish billing-cycle usage from current inventory

The provider's authenticated organization usage endpoint reports usage for the
current billing cycle, not an independently confirmed current group inventory
([Turso usage API](https://docs.turso.tech/api-reference/organizations/usage)).
A zero group or location counter can coexist with an existing retrieved group.
The preflight now requires an explicit complete group listing in that case
([group inventory API](https://docs.turso.tech/api-reference/groups/list)).
It checks names, UUIDs, unique locations, exact selected group membership,
membership of every listed database and the plan's limits against both raw
billing counters and observed infrastructure. A nonzero disagreement, incomplete
inventory, unknown pagination/truncation envelope or exceeded limit still fails
closed. Zero is never substituted for database, row, storage or sync usage;
their previous reserves remain intact. The dashboard reports billing counters and
independently verified inventory separately. The isolated database still requests
no new group/location, is one-shot, size-limited, and subject to the same exact
identity checks. This remains an isolated verification gate, not a promotion
authorization.

A separate temporary D1 database and Worker were created in the actual free
Cloudflare account. The dedicated migration, marker, database binding and active
Worker deployment were verified. The hosted dashboard HTTP preview did not
deliver the signed capability request to the intended path; independent D1
readback showed zero accepted requests. Therefore remote atomic rollback and
commit readback are **not verified**. The temporary Worker and database were
removed; existing D1 resources were not changed. The isolated local Worker
integration tests are separate evidence and do not establish production writer
qualification.

## Phase 13: scheduled synthetic D1 test and retirement qualification

The current Turso preflight reached the authenticated group-list endpoint but
still found a disagreement. The additional diagnostic fields distinguish
billing group/location count, selected group name/UUID/regions and database
membership agreement. Raw provider group names, UUIDs, regions, credentials
and payloads are not included. The original fail-closed eligibility rule is
unchanged; no database is created on a mismatch.

The D1 fixture has a dedicated scheduled-only wrapper. Its public HTTP handler
always rejects requests; it uses a fresh ephemeral key internally to exercise
the reviewed HMAC handler against the actual bound synthetic database at an
explicit UTC minute. The independent durable marker claims once, seals the
exact reviewed schema, rejects unexpected objects and persists only a
fixed-result enum. A separate dashboard variant uses the exact LF-elided
schema definitions observed when entering SQL through the dashboard; a local
fixture checks the bundle equals the reviewed source. The dedicated fixture
schema is outside the ordinary migration directory so it cannot be accidentally
applied to a normal D1 capability or application database. See
[the fixture instructions](../server/d1-worker/README.md).
No scheduled invocation or production D1 write has been verified by local tests.

The read-only authority retirement continuation is documented in
[multi-cloud-retirement-continuation.md](multi-cloud-retirement-continuation.md).
It verifies both monotonic retirement floors before an exact final witness
receipt and independently checks the guard catalog in fixtures. Partial
retirement with arbitrary external witness restoration and an already-running
legacy process remains demonstrably unsafe for activation. Newer data is never
overwritten. The experiment does not elect any writer, start a live migration,
or claim protection against privileged concurrent catalog changes.

## Phase 14: conservative static quota coverage

Live read-only diagnostics established a billing-cycle location count of two
and a separately retrieved current inventory containing a single location.
All exact group and database membership checks agreed. This does not prove
what caused the difference, or that two locations are currently allocated.
The [usage API](https://docs.turso.tech/api-reference/organizations/usage)
reports billing-cycle usage; the [groups API](https://docs.turso.tech/api-reference/groups/list)
reports current inventory.

The preflight now always obtains the complete current group inventory. Both
the reported billing-cycle and actual inventory counts must independently
fit the verified plan. Zero remains an unconfirmed static billing counter;
a larger positive billing-cycle counter is a conservative quota bound only,
not additional permission or a current inventory count. A positive
underreported count, ambiguous/incomplete listing, plan excess, identity/
location mismatch or database membership discrepancy still blocks. Creation
requests only the same existing verified single-location group, no new
topology, with disabled overages, one durable attempt, the existing small size
cap, bounded verification and exact cleanup. Dynamic quota reserves remain
unchanged. This does not reserve provider capacity or qualify a production
writer.

## Phase 15: provider-issued connection identity and isolated outbox transport

Production metadata verified the free scope, disabled overages, actual group
and quotas, but the existing database's provider hostname did not match the
guessed naming convention. The documented [create API](https://docs.turso.tech/api-reference/databases/create)
returns the new database identity and hostname, while the
[retrieve API](https://docs.turso.tech/api-reference/databases/retrieve)
returns the independently retrieved organization-owned identity. The
one-shot lifecycle now makes no hostname assumption. It verifies an absent
128-bit random candidate name, requests only the already validated group and
bounded size, and uses only the acknowledged exact new identity. Fresh lookup
and a complete independent inventory must corroborate the new name/ID/host
and preserve every previously listed identity before token issuance. The
data-plane hostname must be new and strictly within the provider DNS suffix;
path-safe but non-DNS metadata can only support exact synthetic cleanup,
never token issuance or data-plane access. An ambiguous create result is not
adopted or retried. No account management credential reaches the data plane.
Exact cleanup and the entire prior inventory are independently confirmed.
None of this enables production writes.

A separate synthetic named D1 outbox transport proof provides a bounded
authenticated protocol for the existing encrypted outbox operations, with no
generic SQL dispatch, exact fixture schema, durable nonce claims, and
conservative uncertain-operation handling. The fixture is not wired into the
production relay and both client and store explicitly report
`durable:false`. A transport-authenticated caller is not owner authorization;
the existing trusted relay authentication and authoritative operation receipts
remain mandatory. See [the transport fixture](multi-cloud-d1-outbox-transport-fixture.md).
A real D1 provider test and an independently authorized production binding,
receipt wiring and valid quota/durability evidence are still required.

## Phase 16: retain the completed isolated Turso attempt

An actual isolated Turso database was created and independently identified.
Its configuration could not be verified before token issuance, so no SQL
application batch was sent. Exact synthetic cleanup was verified. This is a
terminal blocked application test, not a completed application qualification.
The one-shot enable flag is saved off for the next deployment; the durable
attempt record is preserved, not cleared or retried.

The metadata preflight now reads only the exact existing database's
configuration, reporting fixed, redacted field-state enums; that is not
evidence of the configuration of a future synthetic database. The documented
[configuration API](https://docs.turso.tech/api-reference/databases/configuration)
accepts byte strings and size units. The bounded candidate test interprets
strict positive byte/unit forms conservatively (upper-bound binary units);
unknown, unlimited or excess sizes still block. Explicit false attachment,
read-block, write-block and delete-protection settings remain required.
Deprecation alone is not proof that database attachment is disabled. No
production configuration is changed. The previously completed attempt stays
settled; another distinct attempt is not automatically authorized.

## Phase 17: phone alerts and clear degraded-operation status

A cloud notification opens the corresponding provider, replication, routing,
shadow or backup disclosure within the existing owner-only Cloud Manager. It
only selects a known local card after the matching authenticated report returns;
it never passes an action to the relay. Unknown events use the ordinary
overview, and stale navigation is cleared on disconnect or leaving the screen.

The protected-mode notice distinguishes basic playback on already-authenticated
owner devices (when the PC is connected) and connection diagnostics from
operations that require verified database access. This changes presentation only,
not the actual permission checks or emergency policy.

The existing Settings style hid the summary of every open nested disclosure,
including Cloud Manager cards. A scoped style keeps cloud card summaries
visible and keyboard-focusable, without changing the outer Settings view.
Regression tests check owner gating, stale reports, alert-specific focus,
malformed events and both languages. The Chromium layout fixture uses only
fictional data and verifies 320/390/430-pixel layouts; it does not exercise
the production relay or any real account.

Independent review also found three reproducible portable-path defects. A
listening-statistics report now uses explicit read-only statements with
bounded nested CTEs; reading statistics no longer consumes a writer epoch
or dirties a verified checkpoint, while actual listening-history writes
remain unchanged. The SQLite shadow guard verifies the exact checkpoint
table definition within the same target batch, preventing a nullable
replacement token from defeating the stale-token rollback. SQLite schema
discovery uses literal, case-insensitive application-name matching, and portable
PostgreSQL source discovery now includes quoted mixed-case application names.
Both refuse unknown mixed-case application tables rather than omit them. Regression tests verify these cases,
including migrated primary-key order and unique constraints on all eighteen
PostgreSQL application tables. No production writer gate changes. SQLite
aggregate values that exceed signed 64-bit range still reject rather than
round silently.

The same static, versioned application-table allow-list is checked inside the
SQLite atomic shadow guard prior to provisioning and copying. Unknown
application-shaped table names, including mixed-case names introduced between
preflight and a mutation, cause the batch to roll back. Known cache/archive
tables remain untouched; no additional bind parameters are needed. The
selected PostgreSQL production routing and witness code are unchanged.

### Relay startup recovery

The relay binds its HTTP listener before initiating its database checks. `/livez` responds to HTTP liveness, `/healthz` continues to report verified application readiness (503 when not ready), and `/relay-status.json` exposes only a coarse, non-cacheable recovery state and suggested retry delay. The PWA distinguishes transport failure from unavailable database authority and never treats a manifest fetch or HTTP response as an authenticated connection. Existing WebSocket and protected document/backup routes remain fenced.

Cold-start database verification still requires the independently observed guards of both PostgreSQL providers and the current D1 witness. A retained historical backup, previous checkpoint, or one accessible provider is not sufficient to rule out a restored witness and a newer unseen writer. This is a deliberate protected-recovery limitation, not grounds for forcing promotion. Startup uses serialized, bounded provider requests and exponential retry up to five minutes; only read-only provider management checks are performed independently during startup recovery. An explicit provider-reported exhausted compute quota can suppress repeated known-failing Neon connections until fresh management observations establish headroom. SQLSTATE 53000 alone means a resource failure, not necessarily an exhausted compute quota. Logs record the known provider, operation stage and a sanitized error code rather than SQL, credentials, or private error payloads.

Routine dirty checkpoints have a 60-second minimum batching window (120 seconds under standby watch pressure); forced, uncertain and critical-primary checks bypass that batching delay. This trades limited replica freshness for lower checkpoint cost without relaxing promotion safety. A dirty generation still cannot be promoted. Existing backup and SQLite/Redis production qualification gates are unchanged. If authority cannot be verified, the static shell and public recovery status remain available, but cold sessions cannot access private account data or playback controls.

### Smart Relay Scheduler (separately provisioned, owner-only)

A cold process now starts application persistence only on a valid-shaped application request (WebSocket or protected document/backup request). The public static shell, /livez, /healthz, relay-status, release metadata and OTA requests never initiate database readiness. Syntactic checks are not authentication. The original guards and authorization must succeed before any private data or command is accepted. A first private request can return 503 and Retry-After while authority is checked; one-shot AI document clients may need to retry the same permanent link. Retry is serialized and stops when no application demand has been observed for 15 minutes; a new demand resumes the same verified process. Artificial keep-alive does not count as application use. Optional provider probes and frequent sealed checks are reduced without active authenticated clients; dirty checkpoint recovery and required encrypted backups continue.

The isolated Cloudflare scheduler Worker uses a separate SQLite-backed Durable Object, durable alarm, Ed25519 signed control (legacy HMAC compatibility), replay protection and a fixed liveness-only endpoint. Configure in the phone Cloud Manager after verification. Scheduling defaults disabled; no PC or room credentials are forwarded. Weekday windows use Asia/Jerusalem, five-minute prewake, overnight and DST mapping. Genuine authenticated inbound traffic is coalesced. An operator-only nonsecret workspace observation can provide a rolling 24-hour or bounded full-month estimate while reserving at least 100 of Render's published 750 shared workspace hours; unknown other-service usage is reserved conservatively until the next observation, with a small bounded tranche instead of denying all early-month use. Without verified observation the 220-hour scheduler estimate is conservative, not actual billing. A paused/reserved scheduler uses only its existing low-frequency control alarm and never emits relay requests until safe resumption. Real shared usage, other services, cold latency, genuine traffic and provider outages remain external constraints. See server/relay-scheduler-worker/README.md.

### Cold protected playback

When a real database check has failed, the relay may admit only fresh direct owner and PC code HMAC challenges with distinct configured owner/PC codes. The phone must opt in via the updated client; legacy and paired/guest devices cannot enter. These temporary sockets use a separate bounded in-memory room map, never the normal rooms or persistence/authentication handlers. Basic live state and playback controls only, with bounded command receipt correlation; every document, library, queue, settings, password, guest, native and database operation remains blocked. No database-backed revocation is bypassed for paired devices. Once both guards are verified again, degraded sockets close and reconnect to normal authorization. This does not establish a writer or provide access to saved data.

### Previously verified running owner during a standby resource outage

This is not a cold-start or election shortcut. A process that has already observed both legacy guards may keep ordinary fenced access to its unchanged current owner when a standby checkpoint cannot even reach the target transaction callback (known quota/connection failure), or a verified exhausted quota allows deferring the attempt entirely. The router confirms the same complete witness twice around a locked owner guard; it rejects a revision lower than any revision acknowledged by this process. A sealed owner is independently verified, and a dirty owner must already be active at the exact epoch. It never activates a source, publishes a checkpoint or promotes another provider on this path. Uncertain target commits, unexpected phases and integrity or owner failures stay blocked. Optional archive/replica probes and shadow writes are deferred while the authority is uncertain or the standby is unavailable; existing backups are not removed. A process-local revision floor is not evidence against a correlated unobserved restoration, and is lost on restart. Both durable legacy guards are still required at cold start until a separately verified authority migration.

### Migration preparation without granting production authority (Dec 25, phase 18)

After normal cold verification and a genuine healthy checkpoint/audit, the relay can automatically run a bounded, read-only native and canonical 18-table pair preparation. It has no CAS or retirement API. It requires fresh verified headroom for both PostgreSQL providers and D1 witness rows, an authenticated active session and a matching exact current legacy seal; unknown capacities defer the scan, not authorize it. It never wakes a database solely for preparation, uses at most one attempt per six hours per process, budgets every expensive statement (192 budget checks maximum, stops issuing new statements after ten seconds; existing DB statement/connection timeouts still apply), and rechecks the unchanged witness after both commits. A current proof expires after 60 seconds or any authority/health/capacity change. Cloud Manager shows preparation status without data/hashes. The actual Neon/Supabase free-tier management interfaces do not yet provide complete verified capacity metrics in the existing integration; therefore do not assume preparation or elective failback will occur automatically merely on reset. Genuine emergency fenced failover remains unchanged.

The old preference to return to Neon after a short safety window is no longer unconditional. Elective return now requires complete fresh capacity on both sides and at least a 20-percentage-point minimum remaining-resource advantage; partial/lower-bound telemetry must not authorize it. Known same-window Neon transfer and storage pressure also contribute to warnings, while missing scope or old samples never establish capacity. Current underlying collectors do not report all project/account metrics; unknown is a valid result and a healthy current owner is retained. No extra management requests are issued for ranking.

Isolated migration journals now cover exact sealed v1-to-v2 preclaim/receipt and the exact v2-retired-to-v3 same-row genesis bootstrap, with independent SQLite CAS fixtures and real PGlite retirement proof. Loss of ACK, partial/competing claim, restart, rollback of one domain, malformed candidate and stale evidence remain protected. Existing v1 executable does not consult the independent journal; production requires verified legacy fleet drain/rollback prevention, trusted independent transport, a real end-to-end bridge across the staged journals/floors, qualified remote provider runtime, exact backup restore and all application entrypoints wired to the new authority. The staged bootstrap marker does not yet bind an independently committed v1-to-v2 journal receipt. Never automatically restore old authority after any cutover phase. Coherent restoration of both domains remains indistinguishable on cold restart. All fixture outcomes have productionEligible=false.

### Wake-only independent channel prerequisite

A separate, local synthetic protocol fixture authenticates scoped Ed25519 grants and independent device possession, accepts only short-lived signed and replay-protected reconnect notices/revocations, persists nonce and revocation state across SQLite restart, and returns 404 for all HTTP requests. It exposes no commands, room tokens, user data or queued user actions and is not imported into the production Worker. Actual WebSocket hibernation, authenticated relay issuance, signed client updates, and real Word/Companion/background sync behavior remain unverified. A future hibernating Cloudflare DO can stop heartbeat traffic reaching Render while quiet, but genuine ongoing work must remain connected or wake on content changes; failed wake channel must retain regular reconnect. Free-plan estimates are advisory (3 clients x 20-second application heartbeats x 9 hours ~4860 messages, ~243 DO billed request equivalents per night in the documented 20:1 model); shared quotas and actual duration require measurement. No live resources or paid services were added.

### Phase 19: chained isolated migration and actual PostgreSQL service proof

The isolated compositional migration chain now pins the independently committed legacy preclaim receipt, reconstructs and verifies the exact retired-v2 body and pinned v3 genesis, and gates every authority/journal operation with fresh independent receipt readback. Subsequent v3 lineage is reconstructed back to the immutable genesis, so the runtime fixture does not silently depend on old PG connections or skip a missing legacy receipt. The independent v3 journal still serializes every ownership transition. Production qualification remains disabled; external durable no-restore assumptions, real PostgreSQL roles and trigger privileges, hosted primary reads/transactions, rollback deployment prevention and all relay entrypoint integration remain mandatory.

An embedded PGlite v3 fixture implements exact activation receipt, locked owner guard, named registry-only operations, transactional write/revision and read-only revision stability, canonical freeze, stale/unknown acknowledgement blocking, and real 18-table canonical parity with SQLite. The composed regression rehearses actual legacy two-PGlite migration through separate SQLite journals into a canonical matching Supabase PGlite fixture, disables both old PG connections, exercises all nine existing data services, and restarts coordinator and service instances without old-provider reads; missing receipt again protects writes. This is a local runtime proof, not evidence that live Render or hosted Supabase has undergone safe authority migration.

The isolated candidate recovery policy ranks verified fresh telemetry before expensive canonical proofs. It prefers materially greater remaining capacity, retains an eligible sealed current owner when the measured advantage is small, and only scans the next candidate after a failed read-only proof, never after a proposed transfer. The selected candidate still must pass independent exact checkpoint verification and fresh evidence at CAS. No provider or cron client is activated in production.
