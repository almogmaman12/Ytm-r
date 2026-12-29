# Non-electable portable recovery rehearsal

The portable recovery module builds and verifies a shadow snapshot. It does
not elect a primary, mint a witness, expose a management endpoint, or enable
production D1/Turso writes.

## Source preconditions

A trusted authority must provide an immutable, independently verified sealed
checkpoint with `ready: true`, decimal-string `epoch` and `cursor`, portable
`schema` version, and the provider-independent canonical `digest`. The source
guard must remain frozen and carry that exact epoch, revision and digest. A
backup, an observed table set, an expired owner lease, or a matching digest
alone does not establish authority.

For a locally fenced SQLite source, `captureSqliteSealed({provider, runAtomic,
proof, confirmSeal, budget})` does only reads. The existing writer guard,
absence of a transaction ticket, and exact fence trigger/table definitions
are checked in the same atomic source batch as each read page. The authoritative
seal callback runs before each page and after final readback. The resulting
inventory is bounded to 100,000 rows/32 MiB and all 18 application relations;
canonical digest mismatch or any uncertain verification aborts capture.
The two known portable guard/ticket relations are infrastructure; they are not
application data and are never copied.

A PostgreSQL source can instead supply a sealed capture using the existing
router-owned `portableSnapshot` read transaction and authoritative seal
confirmation. No generic unprotected database scan is a valid source.

## Target preconditions

A PostgreSQL destination must be separately provisioned as a dedicated,
empty schema named `ytmr_recovery_<32 random lowercase hex characters>`.
It must never contain user/production objects. Instantiate
`createPostgresRecoveryTarget({runAtomic,schema,authorize})`. The adapter must
execute each batch as one real transaction. The initializer is explicitly
authorized and runs once; it rejects any existing relation and creates the
non-electable checkpoint marker and mapped portable tables/constraints/indexes.
Every subsequent transaction requires READ COMMITTED, sets its own local
search path, acquires explicitly qualified isolated relation locks, and rechecks
catalog metadata within those locks. It verifies exact relation/column/default/
constraint/index definitions and rejects inbound or outbound foreign keys,
inheritance, partitioning, rules, triggers, row-level security, functions, or a
writer guard. The marker is never interpreted as an
election credential.

An existing isolated SQLite shadow can be wrapped with
`createSqliteRecoveryTarget({provider,runAtomic,authorize})`. Its batch checks the shared shadow dependency guard, rejecting inbound or
outbound foreign keys (case-insensitive), unexpected indexes, all known writer
guards/tickets, and triggers on application tables. It aborts rather than
applying data to an active database. No provisioner runs for this target.

The exported target reader only permits exact generated read templates.
Mutating operations are private to the recovery coordinator and must be exact
marker CAS plus generated application mutations. Raw SQL and explicitly
qualified access to other schema objects are rejected.

The owner authorization callback must identify and allow the exact destination;
the caller must not accept client-supplied SQL, database credentials, or
recovery schema names. A provider administrator with direct database write
privileges lies outside these in-process guards. The recovery schema is not
the existing live PostgreSQL schema; this is not a production failback.
Any later adoption would require a separately verified distributed ownership
and migration procedure.

## Rehearsal and recovery behavior

Call `recoverPortable({capture,confirm,target,authorizeTarget,budget,progress})`
with the guarded target and trusted source callbacks. The canonical inventory
is structurally validated before target writes. The target is checked on every
batch; existing checkpoint epoch/cursor are monotonic, divergent keys are
deleted before re-insertion, and a token compare-and-swap plus row mutations
commit atomically. Interrupted or ambiguous batches remain non-electable and
are re-diffed on the next verified run. There is no blind replay. Revocation,
quota reserve, mismatched seal, stale checkpoint, malformed schema or a failed
readback blocks completion. Successful output always says
`eligible:false, mode:'shadow_recovery'`.

## Tests and limitations

`node --test server/cloud-portable-recovery.test.js` exercises actual in-memory
SQLite and PGlite storage. Fixtures cover reverse copy from both SQLite dialects
into isolated PostgreSQL, wide signed integers/JSON numbers, UTC timestamp
microseconds, deleted/updated rows, lost target acknowledgements, resumed
partial generations, source revocation, same-schema collisions, rejection of
production schemas, and actual frozen SQLite writer fence integrity. D1 and
Turso network consistency and a live authoritative cross-provider election
are **not verified by these fixtures**. No live data or provider quota is used.

## Provider-neutral encrypted archive acquisition (isolated binding)

The Cloud Manager supports an explicit internal `archiveMode:'portable'` and
`portableArchiveSource` dependency with `withSealedSource`, `budget`, and
`confirmCurrent` functions. This is an archive acquisition boundary only; it
is not an application router, environment switch, provider qualification, or
new writer-election mechanism. The existing server uses the unchanged default
`archiveMode:'legacy'`.

The portable source must be the already qualified fenced authority's own
sealed-generation read wrapper. Its callback supplies the exact provider,
epoch, revision, schema, canonical digest and all-table count, the guarded
read-only batch operation, and a lock-local confirmation function; its wrapper
must independently recheck that seal on completion. The ordinary application
router's cached verified status must agree with that exact generation. The
separate `confirmCurrent(proof)` must validate the same exact sealed authority
after the capture and again before initiating each eligible destination write.
`budget()` must reserve the needed source capacity and return `true` only while
the reservation is valid. A missing, invalid, stale or unconfirmed source,
failed seal capture, or unknown quota never falls back to either the legacy
standby path or PostgreSQL `snapshot(query)`.

Only the canonical exporter constructs the compressed bytes; the Cloud Manager
then performs the existing authenticated encryption/decompression validation
and quota-gated, independently read-back-verified archive storage. A verified
historical archive is still not a current writer or recovery checkpoint. The
isolated D1/Turso tests use real local SQLite and in-memory destinations; no
hosted authority, cross-process archive publication ordering, or provider
transport is qualified by them. The new acquisition interface must not be
wired into production until those guarantees are verified.
