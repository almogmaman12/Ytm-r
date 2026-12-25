# D1 emergency outbox candidate (inactive)

`cloud-outbox-d1.js` is a queue-storage candidate for the existing encrypted,
owner-authorized, layout-only outbox. It contains no network route and performs
no automatic provisioning. It cannot be enabled by setting a flag: it always
returns `durable:false`, which the enabled outbox rejects.

The D1 Worker API documents atomic `batch()` transactions and a
`withSession("first-primary")` constraint that obtains the primary for
the first query. Each candidate operation creates a new primary session and
uses one batch, repeated identity guard on all statements, exact pre-provisioned
generation marker, expected operation ID, ciphertext, state and expiration.
No SQL string arrives from the caller. An application/witness table, absent
marker, wrong generation, malformed response or uncertain commit aborts or
returns an unavailable result; no automatic replacement queue is created.

Only verified successful terminal receipts are eligible for bounded history
retention; conflicts, revoked, expired and uncertain entries occupy unresolved
capacity until explicitly acknowledged against an authoritative receipt by a
freshly authenticated owner. SQL state alone never proves a receipt or permits
replaying a possibly dispatched operation. The D1 queue is not the writer
witness and does not establish ownership or promotion eligibility.

## Safety and validation requirements before any real activation

1. Confirm account Free plan and sufficient database count, Worker and D1
   request/row/storage headroom, reserving enough capacity for the existing
   ownership witness. D1 row quotas are account-wide; a separate queue database
   does not survive exhaustion of those account quotas. No paid upgrade.
2. Use a dedicated queue database and dedicated Worker binding; never reuse
   the production witness, application database, or synthetic capability
   binding. Explicitly provision the fixed schema and independent 256-bit
   generation once. A missing marker later is a recovery incident, not an
   invitation to re-create.
3. Add a reviewed, bounded, authenticated operation-specific Worker transport
   to Render, with key separation, nonce replay defence, rate limits and
   response binding. No general SQL endpoint; no plaintext payload; existing
   Companion/phone data and URLs remain unchanged. Quota enforcement must
   meter measured D1 result row-read/write units, including index costs, not
   merely HTTP requests.
4. Exercise real deployed D1 Worker first-primary batch commit, rollback,
   compare-and-swap, restart/readback and lost-acknowledgement behavior in an
   isolated synthetic namespace. Confirm key scope and actual provider limits
   and report before/after consumption. Do not intentionally exhaust quota.
5. Independently verify the owner reauthorization and fenced application
   transaction/receipt path on the eventual primary, crash and recovery
   integrity, and explicit reconciliation of unresolved entries. Verify
   successful-receipt retention cannot drop an unverified operation. Do not
   activate unless durability is documented and verified for the claimed
   failure model. A successful write/readback or local fake binding alone is
   not sufficient.

If no durable queue store is available, the safe behavior remains failed or
pending confirmation, not durably queued. Even an operational D1 queue would
not protect against D1 itself or account-wide quota unavailability. A free
Render ephemeral filesystem is not durable queue storage. Redis is presently
ineligible when eviction is enabled; KV eventual consistency is unsuitable
for an ordered atomic queue.

## Verification

`node server/cloud-outbox-d1.test.js` uses disposable real SQLite files,
WAL/full synchronous mode, a local D1-binding shim, and injected lost
commit acknowledgements. It verifies concurrent CAS, bounded successful
history, unresolved capacity, reopening, wrong generation, foreign tables,
missing marker, receipt mismatch and no replay after a lost claim response.
No Cloudflare resource, live queue or application data is accessed. These are
local compatibility tests, not production durability evidence.

Official references:
- [D1 Worker binding and atomic batch](https://developers.cloudflare.com/d1/worker-api/d1-database/)
- [Atomic SQL predicates and transaction limitations](https://developers.cloudflare.com/d1/best-practices/query-d1/)
- [First-primary sessions and replication](https://developers.cloudflare.com/d1/best-practices/read-replication/)
- [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
- [D1 pricing and account-wide quota behavior](https://developers.cloudflare.com/d1/platform/pricing/)
- [Free quota enforcement](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)

### Local restart reconciliation (not a provider activation)

The optional SQLite fixture store exposes a bounded inventory of only
`dispatching` and `uncertain` IDs. The core `reconcileUncertain()` coalesces
concurrent sweeps, validates the entire inventory (maximum 128 unique valid
IDs), then uses the ordinary fresh owner authorization and exact authoritative
receipt readback for each ID. The result contains counts only; rows with invalid
ciphertext or missing/mismatched proof remain unresolved. The sweep never
dispatches, retries, acknowledges or deletes an operation. No remote adapter
exposes this inventory and no production route or timer is added. A persistent
SQLite reopen test verifies receipt recovery after a lost acknowledgment;
this is not hosted-provider durability evidence.
