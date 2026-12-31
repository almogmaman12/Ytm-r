# Portable application services and qualification

The running relay still uses the version-1 PostgreSQL authority protocol.
No provider is eligible merely because its SQL dialect, backup, or API is
reachable. In particular neither Cloudflare D1 nor Turso is enabled as a
production writer by this change.

The server now constructs its telemetry and other persistent services through
the same shared constructors used by the portable binding. The existing
PostgreSQL wrapper, operations tracking, limited-memory fallback when no
database is configured, and existing authorization checks are retained.
The portable variant is explicitly supplied a complete named-operation
adapter, a schema verifier and a raw-query rejection sentinel. It has
no independent election or provider switching API.

The isolated integration tests provision the same versioned schema across
PGlite (Neon/Supabase dialect) and local SQLite (D1/Turso dialect).
They cover nine service constructor families, persistent reloads, device
grants, calendar and notification data, AI document links, layout, listening
settings, companion backup, and system and operations data. They reject
unconfirmed schemas and check that no raw PostgreSQL query is dispatched.

The portable archive exporter requires a router-owned sealed-generation
capture, an exact canonical source digest, confirmation before and after
the scan, and a quota budget. It keeps the existing encrypted archive
reader's table-array representation, preserving exact 64-bit values and
JSON numeric lexemes. All 18 tables are checked in isolated fixtures.
The passive health API uses authority status without performing DB SQL and
only accepts an optional probe with the exact verified generation.

## Activation conditions

* Provision and verify the complete application schema on the real isolated
  target provider, not production fixtures or a local dialect analogue.
* Establish a single verified authority and fail-closed per-batch fence.
* Permanently retire the legacy writer grants using their exact verified
  checkpoint. A dirty legacy checkpoint or inaccessible legacy guard is
  not a valid bootstrap point. Do not run retirement against production until
  the complete new runtime is qualified and recovery has been independently
  verified.
* Only then bind the portable services, canonical backup and passive health
  interfaces to that authority. Do not fall back to raw PostgreSQL SQL,
  alternate locks, legacy writer initialization or a merely historical
  archive on a failed authority check.
* Test real isolated transports, recovery, concurrent clients, lost ACKs,
  repeated restarts, rollback assumptions and quotas before any promotion.
  Local PGlite and SQLite tests are not remote-provider qualification.

No private production data or credentials are used by these tests.

## Fenced end-to-end fixture

The isolated election now exposes the actual named-dispatch registry under the
same serialized authority gate. Its SQLite fixture adapter can perform
trusted plain SELECT batches, verifying an identical active guard and exact
activation receipt before/after in a single local atomic batch. These reads
do not allocate a writer ticket or increment the revision. Mutating named
batches use the existing atomic ticket/guard path. An observed local revision
below the authority checkpoint blocks reads, writes and schema verification.

A regression boots with all four local fixture guards, then marks both
PostgreSQL-modelled peers unavailable, elects D1 and initializes all nine
real service constructors. It writes device permissions, calendar snapshot,
activity, document sharing, encrypted companion backup, phone layout,
listening settings, system history and ops preferences through named
operations. It freezes D1, stages all eighteen tables only inside the
disposable Turso fixture, verifies the exact seal, elects Turso and restarts
the nine services. Values persist and stale D1 writes fail. No raw SQL
fallback is invoked by application services. The test fixture stages rows
with isolated administrative controls; it is not a live replication API.
This is not proof of remote provider authority or production readiness.

The actual remote Turso SQL console data and constraint checks are described
in [multi-cloud-turso-console-qualification.md](multi-cloud-turso-console-qualification.md).
Dashboard batch behavior differed from the intended atomic Hrana API;
qualification remains gated.

## Explicit journal review inventory

The current named registry contains 68 operations across all four dialects and
the portable schema contains 18 tables indexed by nine service families.
`cloud-journal-operation-inventory.test.js` asserts complete, non-overlapping
review inventories against the actual registry and schema. New operations or
tables require review instead of silently inheriting a classification. The
inventory is test-only; it does not grant authorization, declare a provider
certified, select operations for replay, or prove runtime coverage of each
method. In particular `loadCalendar`, `loadNotificationKey`,
`loadSubscriptions`, `readLayoutLease` and `confirmShareAccess` alter
persistent state in their existing implementations; a read-shaped API name
does not make it safe to use during a write outage. Every security/consent
mutation, scoped mutation or background maintenance operation must retain its
actual per-call authorization, fencing, receipt, ordering and conflict or
retention guarantees. Only the four existing explicit synthetic journal
types have the staged typed effect protocol; the underlying generic named
operations are not thereby authorized for delayed replay.

## Translation-layer audit (31 December 2026)

The existing layer is reused, not replaced:

| Layer | Existing implementation | Qualification boundary |
| --- | --- | --- |
| Canonical schema and values | `cloud-portable.js` | 18 application tables; lossless JSON, decimal int64, typed keys and explicit PG/D1/Turso SQL |
| Named operations | `cloud-operations.js`, `cloud-app-ops.js`, `cloud-batch-ops.js` | 68 operation names; provider-specific SQL, not generic string replacement |
| Atomic transport | `cloud-atomic.js` | PostgreSQL transaction, D1 first-primary binding batch, Turso Hrana conditional batch; unknown ACK fails closed |
| Authority and fencing | `cloud-named-dispatch.js`, native v3 fixtures, migration and portable runtime | Local tested native guard contracts; not hosted qualification |
| Recovery | `cloud-checkpoints.js`, `cloud-portable-recovery.js`, portable runtime and archives | All 18 canonical tables; exact digest and authority checked; local shadow does not grant promotion |
| Journal | `cloud-journal-orchestration.js` and typed effect fixtures | Four explicit synthetic effects only; no production ACK |

The production `server.js` still instantiates `createRouter` and initializes
legacy services. `cloud-router.js` compiles named operations only for Neon or
Supabase and cold startup verifies both native PostgreSQL guards plus the D1
witness. The legacy generic query/batch, constructor DDL, physical PG storage
measurement, health and archive paths therefore remain. Single-DB and local
memory are legitimate existing installation configurations, not automatic
substitutes for a failed portable authority. The isolated portable service
binding rejects raw SQL, but the live entrypoint does not activate that
runtime. Preserve these existing safe compatibility modes until a separately
qualified migration can retire the old writer. No all-provider production
certification is inferred from this audit.

The staged dispatcher now rejects every ordinary named operation except the
two needed read-only projections (`loadLayout`, `loadPreferences`) before
serialization or transport. This includes legacy writes and read-shaped
operations that mutate state. The explicitly staged layout constructor
exposes only the layout service; the alert constructor already exposes
only its alert capability. The full registry names remain for existing
constructor compatibility and the non-journaled legacy dispatcher is
unchanged. Tests enumerate all other 66 methods and verify no native
dispatch, journal append or legacy SQL call. This is a local boundary, not
global exclusion of other processes or a production activation.

SQLite D1 and Turso responses now reject unsafe numeric wire values rather
than guessing wide integers; canonical SQL projections use decimal text. The
Turso adapter also rejects ambiguous duplicate result columns. SQLite grouped
telemetry and listening sums now split signed integers into quotient and
remainder components and reconstruct with BigInt; ranking uses normalized
integer components rather than REAL or lexicographic decimal order. This
allows exact aggregates beyond signed int64 while preserving the original
PostgreSQL queries and the same bounded named call/batch counts. Each partial
SQLite SUM must still fit signed int64; any impossible partial sum or
normalized ordering overflow fails closed. Tests use synthetic values on
all four local adapters and do not measure hosted compute or durability.
No new replay type, provider, service, or production writer is authorized.

Staged layout and alert capabilities also validate the serialized request's
type before execution; the layout service validates the same parsed scope,
layout and expected version it submits. An untrusted change during JSON
serialization cannot switch the approved effect or scope. This is not
a new remote authorization or a claim that all writes are journaled.


### Fourth staged effect and provider-neutral native proof

`calendar-refresh` is now an explicit fourth staged orchestration type for
a bounded existing cached, nonempty calendar snapshot. It checks the exact
owner, scope, prior timestamp/content digest and a strictly newer valid
snapshot, plus canonical all-table digest and atomic existing-row mutation
and receipt. Empty calendars, deletions, expired prior data, permission
changes, push subscriptions and other effects are deliberately not part of
this contract. The native-attempt rotation contract is still alert-specific.
A lost acknowledgement is not a new write. No production calendar route is
changed or authorized.

The separate `portable-alert-semantic-fixture-v2` envelope reuses the existing
pure alert effect and records its semantic predecessor and canonical next
data digest without a PostgreSQL cursor. Local native PostgreSQL statement
fences advance by three; SQLite atomic ticket batches advance by one. Both
produce the exact same canonical 18-table state and semantic receipt. A new
optional exact base revision is checked inside the local SQLite ticket
transaction, not only in a separate preflight. Test-only native proofs must
match the provider, epoch, cursor delta, full digest and exact receipt. No
production authority, old record migration or hosted durability is inferred.

The certified-receipt copy fixture replicates already-certified encrypted
history to three bounded separate SQLite files representing existing provider
domains. Exact readback from two files plus an independent trusted certificate
is necessary; matching rows alone are not a consensus decision. It tests
one unavailable file, lost acknowledgement, restart, stale-prefix repair,
malformed returned history and insufficient copies. It does not implement a
new election, provide real failure-domain independence, or authorize a write.
A deadline is not a rollback guarantee. The real certificate producer and
hosted independent storage still need qualification.

### Provider-neutral service health

Multi-cloud relay diagnostics now consume the already-observed router
authority instead of issuing a raw SQL probe labelled Neon. The current
provider and verified/uncertain authority are displayed distinctly from
connection-test latency. GitHub release checks keep their cache; legacy
single-database installations retain their existing SQL check. This removes
an unnecessary database query and an inaccurate label without making a
new provider eligible or modifying ownership or production startup.
