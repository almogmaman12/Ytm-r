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
retention guarantees. Only the three existing explicit synthetic journal
types have the staged typed effect protocol; the underlying generic named
operations are not thereby authorized for delayed replay.
