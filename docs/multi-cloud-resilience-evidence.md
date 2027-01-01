# Multi-cloud resilience: evidence levels and activation gates

This document describes what the reviewed source and local tests establish.
It is not an authorization to promote a database, a report of hosted
certification, or evidence that any particular revision is deployed.

## Evidence levels

| Evidence | Scope | Does not establish |
| --- | --- | --- |
| Direct SQL parity | All 18 canonical application tables and 68 named operations, local PostgreSQL and SQLite | Hosted transport, provider quotas, production ownership |
| Local protocol parity | All 68 named operations using the existing D1 first-primary and Turso Hrana adapters against local SQLite, including conditional rollback | Hosted provider certification, billing, hosted commit durability |
| Native qualification | Strict, independently pinned V2 evidence format; exact inventory and live-resource exclusion checks | A local or unsigned test result cannot satisfy the hosted evidence gate |
| Replay position | Current certified exact archive, retained independent floor, full native inventory, prior/later receipts | No executable replay instruction, application acknowledgement or write authority |
| Retired active owner observation | Previously authorized exact full data floor, native guard and activation receipt, fresh independently committed lineage | No new owner, write lease or safe commit guarantee |
| Backup generations | Isolated monotonic compare-and-set and metadata-only independent floor fixture | Does not change existing backup routes or certify cold recovery on real providers |
| Wake protocol | Local Workerd hibernating WebSocket and P-256 notice, local owner WebAuthn and origin-bound issuance tests | No hosted wake service, physical client enrollment or measured Render sleep |

## Current production admission boundary

The legacy PostgreSQL router is the active application routing architecture in
this source. Its safe cold-start path requires the existing authority checks.
D1 and Turso are not admitted production primaries solely because their
portable adapter tests pass. The read-only qualification, retired-owner and
replay-position objects deliberately cannot grant application acknowledgements,
device permissions or native write capability.

An independently retained exact terminal retirement receipt does not by
itself prove the latest acknowledged application state. The original authority
may be unavailable after a genuine retirement, but the current committed
authority generation, full native checkpoint and complete recoverable
accepted write history still require independent verification. A stale
native snapshot, newer unaccounted-for revision, absent receipt, or ambiguous
commit must block any unsafe promotion.

An existing verified owner can be distinguished from election of a new owner,
but a statement-time lease check is not a proof that a database transaction
will commit before expiry. Delayed commit after expiry is covered by the
isolated timed-admission tests. Do not remove fencing or claim that a new
owner is safe merely because an old owner stopped responding.

## Provider-domain correlation

Cloudflare D1, KV and Durable Objects share a provider domain. Separate
Supabase and Turso logical stores are not proof of independent corporate
failure domains. The correlated-outage replay tests deliberately distinguish
loss of one logical service, loss of all Cloudflare evidence, and loss of the
Supabase/Turso grouping. An exact read-only observation can still be possible
with two correlated logical records; this is not an independent write
quorum. If authoritative, recoverable evidence disappears, the affected
writes must stay protected while independently safe services remain usable.

Upstash Redis remains an auxiliary cache unless its required retention,
acknowledgement, eviction and failure guarantees are independently proved.
Ordinary KV/cache observations are not authoritative locks.

## D1 scope and resource limits

The existing isolated rehearsal limits are intentionally unchanged. A
fictional complete V2 plan requires at least 90 Worker requests, 2,880
reserved native batch units and 801 seconds of minimum spacing, before
setup, network latency or additional faults. Current driver/nonce/workflow
limits do not permit that run. One observed 300-record activity request
exceeded the current body limit even before full hosted claim overhead.
See [the offline plan](d1-future-plan.md). No unsigned manifest grants
authorization or represents current remaining provider quota.

Local operation trace results are logical SQL/argument sample measurements,
not actual network bytes, provider billed usage or proven worst-case maxima.
Never use these as permission to spend a provider's reserved capacity.

## Wake and update boundaries

The local wake broker test uses a distinct pinned signer, current scoped
authorization, durable nonce reservation and full signed notice. The real
local Workerd constructor is observed to recreate while the socket stays
connected. The independent client verification and restart tests do not
represent physical Windows or browser-extension operation.

The new purpose-bound owner WebAuthn approval is a separate isolated
contract, not a replacement for pairing or password recovery. The dedicated
issuer must only be trusted through the origin-bound envelope admission
path. Trusting the same issuer's raw approval signature in the old
standalone fixture would discard part of the signed consent.

Do not detach current clients merely because these local tests pass. A real
qualified deployment, authenticated owner enrollment with preserved
permissions, physical client verification and an independent wake path
must be established before suppressing essential live connection traffic.
Keep liveness, readiness and write readiness separate. A healthy Render
response is not evidence that the service naturally slept or that it can
safely serve every database-dependent operation.

## Release and deployment

Main-branch test commits tagged `[skip render]` are source and evidence
updates. Existing deployment and signed-update mechanisms, verified
migration conditions and actual runtime health must be checked separately.
Do not force a production failover, disrupt an active session, or consume a
real provider's scarce free quota to turn an isolated test into a demonstration.
