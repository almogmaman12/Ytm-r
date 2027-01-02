# Bounded incumbent reads during a coordination outage

This is a narrow, private native-fleet continuity path, **not** production
activation, new authority issuance, cold-restart recovery, or write
availability. The explicit production independent-mode entry remains closed.

A process that already obtained an independently signed host admission, a
verified owner lease and the exact current native checkpoint can use
`runRetainedRead` while both original time windows are valid. Selection,
discovery, admission renewal, validator requests, transfer signatures and
journal requests are not invoked by that path. The only data-plane access is
the pinned incumbent's guarded native read. The trusted authorization and
budget callbacks must themselves remain valid and independently available; this
path does not skip them or establish their hosted availability. The current
named authorizer and exact socket/room ingress guard still run; the native guard validates owner,
epoch, revision and its own time window before and after the SQL. A protected,
dirty, recovery-only, expired or changed grant is never accepted. No fresh grant
is manufactured from a cached checkpoint. Both wall and monotonic bounds are
enforced; process restart discards the in-memory verified lease.

Only the existing 27 pure named reads are eligible. A named mutation,
including any of the five read-shaped mutations (such as a layout lease
update), poisons the retained request even when a caller catches its error.
Pending/failed scoped effects deny the response. A retained request excludes
concurrent fleet review/transfer or ordinary work and checks the same lease
before releasing the result. No write or application-write ACK can pass this
path. The fixed isolated owner-layout entry implements the existing authenticated
socket response against this path; no generic named-operation route or guest
expansion is introduced.

## Why this does not create an alternative writer

The current DO journal requires actual independent durable intent/result and
latest-head evidence. If that authority is unreachable, a native-only mutation
or a locally queued intent does not establish an independently recoverable
result and cannot be acknowledged. SQL quorum logging is an alternative
fixed journal mode, but it requires distinct supplier votes and cannot authorize
a sole surviving application database. A timeout must not switch between these
domains, mint a fresh lease, or promote a stale replica. A separately certified,
drained and fenced transition is required.

The existing PG current-owner continuity precommit seam additionally requires
a genuine independently retained ACTIVE-head grant, restricted native grant
role, proven clock/commit bounds and atomic durable journal acceptance. Those
hosted prerequisites are not established by this change. Arbitrary outage
write availability and split-brain/data-loss guarantees cannot both be inferred
from one surviving database, stale backup, or metadata-only cache. Until a
qualified independent acceptance path is available, write admission and transfer
remain protected instead of reporting false success.

Tests use real local PGlite and synthetic Ed25519 authorities; these establish
the bounded read behavior and fail-closed interfaces, not hosted coordination
independence, live release readiness or permanent Cloudflare-independent writes.
