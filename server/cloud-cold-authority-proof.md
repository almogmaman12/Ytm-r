# Legacy startup authority: evidence and required recovery

The existing v1 witness always retains the last sealed checkpoint while a
writer owns a dirty generation. Observing the D1 witness at a dirty generation
and the corresponding active local database guard can identify the last seen
owner, but it does not exclude a correlated restoration of both reachable
stores while their legacy peer retains a newer active generation. Two synthetic
histories in `relay-recovery.test.js` intentionally have identical reachable
observations until the peer guard becomes readable; only one can safely
resume. No alternative writer is authorized based on unavailable data.

Cold-start readiness remains dependent on the two legacy durable guards until
an independently verified irreversible retirement and separate authority
journal are established. The new internal query, named-dispatch and checkpoint
guards explicitly require successful cold-start proof, in addition to the HTTP
and WebSocket checks. A running verified router still uses normal fenced
failover; no stale grant is cached on cold start. The isolated recovery policy
now bounds repeated failed provider and journal inspections with exponential
backoff; it never changes a pending transfer or retries an alternate target.

The provider management API is not a trustworthy upper bound on application
writer epoch. Neon documents SQLSTATE 53000 when compute or transfer quotas
block database connections; administrative API project or endpoint status does
not return the exact application guard. Historical encrypted backups and
ordinary logs provide lower bounds, not proof that no newer committed state
exists. See https://neon.com/docs/introduction/plans and
https://neon.com/docs/reference/api/operations . Do not use a quota bypass,
force a failover, alter legacy fences or hide protected recovery indications.

After exact read access returns, verify both guards and complete current
canonical checkpoint before authorized migration. Independent journal and
portable providers remain isolated until their actual hosted guarantees,
complete data-plane fencing, reconciliation and retirement are verified.

## Isolated authenticated independent-journal transport

The local Workerd SQLite Durable Object fixture now has a fixed read/exact-CAS
protocol with a dedicated synthetic signing root, purpose-separated HMAC
request/response keys, canonical bounded bodies, persistent one-time nonces
and clock windows. Shared `checkJournalCas` requires the exact adjacent
preclaim/finalization sequence, immutable committed/proposed pointers and
namespace. The DO checks marker and record, never provisions or resets
storage; fixture initialization exists exclusively in the local test harness.
Its default HTTP worker rejects every route. The local test composes the DO
journal with a distinct persistent SQLite authority, races candidates, tests
a lost-before-commit recovery, response tampering, and restarts both stores.
This is a local contract proof, **not** evidence of independent hosted
failure domains. No deployed Worker binds this class or imports its transport.
Production activation requires authorized hosted proof and irreversible
legacy retirement; correlated provider rollback remains outside this proof.

## Recovery readiness and outage matrix

The owner Cloud Manager now reports the first currently observed preparation
blocker (unverified authority, unsealed checkpoint, absent genuine activity,
provider health/quota/reserve, or D1 witness row reserve), using the same cached
telemetry and fail-closed budget predicate as the read-only pair preparation.
The earliest retry timestamp is only a cooldown lower bound, not a scheduled
restart or guarantee that a proof will be issued. No extra database reads,
connections, writes, scheduler, promotion grant or credentials are introduced.
When the original guard access returns, the normal healthy checkpoint and
actual application activity can permit the existing bounded 18-table proof.

The independent coordinator suite now includes 192 **isolated** outage cases:
all four initial owners, all sixteen provider availability masks, and active,
pending and sealed authority states after creating fresh controller and witness
wrappers. The sealed tests use only exact verified candidates; active or
pending ambiguity remains protected rather than electing an alternate. Tests
assert acknowledged data/revision retention and fenced old writers; a separate
case rejects seemingly healthy stale or corrupted alternatives. Local SQLite
CAS fixtures verify those protocol scenarios, not the guarantees of a hosted
provider, independent disaster failure domains or the production Render
restart path. These tests do not set production eligibility.

## Shared relay service startup

The real legacy relay and isolated portable runtime now use a common startup
sequence for the nine data services. Legacy startup retains its original
layout preparation, paired-device file import, calendar/push restoration,
optional-service behavior and readiness gate. The portable sequence instead
requires verified existing schemas and persistent named operations. It reads
already migrated devices without importing a local file or writing an import
marker, requires listening/AI initialization and confirmed system/operations
startup flushes, and refuses an incomplete generation. No authority is
established by a service initializer.

Portable health observations are advisory: concurrent diagnostics cannot report
an earlier provider's successful probe against a newly observed generation,
backward clocks do not extend the health cache, failed authority reads do not
issue database probes, and the legacy relay path is unchanged. Real provider
qualification, independent hosted transport guarantees and the reviewed
legacy retirement remain necessary before actual runtime selection is enabled.
