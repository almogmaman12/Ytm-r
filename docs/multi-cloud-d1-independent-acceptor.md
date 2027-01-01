# D1 independent native coordination transport

This is the complementary Cloudflare voter transport to the native
PostgreSQL acceptor, not D1 application-primary certification. It reuses
the existing createD1 REST transport and its exact configured account and
database. The transport adds only a private endpoint resource identity
brand derived from the existing Cloudflare resource digest helper;
credentials are neither returned nor copied. No calls are made at import
or constructor, no new token/environment variables/roles are added, no
DDL or provider mutation is performed by deployment of this code.

Before use, a separately approved exact native migration must provide one
fixed acceptor relation named coordination_private_acceptor_state with the
exact SQLite definition in the adapter, immutable externally verified
identity, and independently retained published floor. D1 has no separate
SQL schemas, so this relation is deliberately outside the legacy ytmr_*
application naming namespace. It never matches the legacy manager,
checkpoint/mirror and restore table discovery. Actual native SQLite tests
copy all 18 application tables with divergent acceptor rows and preserve
both voter states. An additional table in a future D1 application-primary
database would require explicit native schema qualification; do not relax
the existing exact primary-fixture schema checks. This does not change
the current legacy D1 witness or any application database.

The adapter pins account/database digests, Cloudflare logical domain,
namespace, generation, voter ID, exact membership, slot and retired/head
pin. Actual independently retained state proof and typed encrypted
candidate verification are mandatory callbacks. Every operation pre-reserves
the complete possible request envelope (read one, prepare/accept at most
three, at most one mutation) via an external exact quota admission callback.
Preserve actual usage tracking; the envelope is not a measured row/storage
or account-tier entitlement. No retry, polling or fallback write occurs.

Each read requires provider meta.served_by_primary=true. The conditional
UPDATE ... WHERE slot AND exact identity AND exact prior raw AND exact
native DDL with no trigger/custom index ... RETURNING is one SQLite-native
atomic operation, as D1 does not offer interactive transactions. Recheck
the exact primary readback separately; a stale CAS/lost ACK never retries.
Monotonic promise and accepted ballot/value, cold retained floor, and warm
rollback poison apply as in the PG adapter. Absence of native primary
metadata fails closed (no legacy dummy UPDATE fallback). Candidate cap is
128 KiB, state cap 384 KiB; over-cap/malformed data fails before accept.

Relevant official documentation:
- https://developers.cloudflare.com/d1/best-practices/query-d1/
- https://developers.cloudflare.com/d1/best-practices/read-replication/
- https://developers.cloudflare.com/api/d1/methods/query/
- https://developers.cloudflare.com/d1/platform/limits/

Local native SQLite + actual first-primary local Workerd tests verify
the SQL and native result metadata through a simulated REST HTTP boundary.
They do not establish hosted REST endpoint metadata, restoration/no-rollback
durability, existing token role suitability, current account quota or
independent physical failure-domain behavior. The existing legacy D1
REST credential is account scoped (not a per-table grant); future operation
must explicitly review that trusted boundary rather than adding broader
permissions. Do not expose these fixed native commands over general SQL
or public APIs. Cloudflare D1 and Cloudflare Durable Objects count as one
logical voter, not two. Fixed reviewed consensus membership and independently
accepted ordered encrypted journal and stale-writer exclusion remain
mandatory; no application ACK or production authority eligibility is granted.
