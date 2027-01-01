# Independent write intent/result seam — transport-neutral, staged

## What this code actually implements

A closed, transport-neutral **one mark-alerts-read operation slot** protocol
and a real restricted PostgreSQL append-only mirror adapter. There is no
server route, automatic enrollment, DDL, seed, provider call during relay
startup, new provider/credential/root key, writer activation or application
ACK. The same existing dedicated stable receipt key supplies purpose-
separated AEAD subkeys; no DATABASE_URL-derived key or plaintext payload.

The future independent SQLite Durable Object authority/log is distinct from
the four application databases. Its actual transaction must check the current
committed ACTIVE authority digest, owner, epoch and exact prior accepted
application head before allowing the typed append. The protocol is reusable
for that transport; this PG adapter is **only a mirror/staged integration
proof**, never a substitute for the authoritative DO log, a quorum voter,
or an independent authority. A future same-domain mirror may preserve data
but adds no independent failure proof.

The slot is bound to a signed exact deployment/generation, current owner
authority digest, owner provider/resource/epoch, independent log domain and
resource, purpose-separated stable key identity digest, operation UUID/scope,
requested timestamp and accepted timestamp, plus the exact externally
retained predecessor index/authority digest/head hash. It requires a pinned
Ed25519 public verifier and limited (at most five-minute) signed admission
proof. This verifies proof syntax/signature, not how a deployment issuer
qualified current authority; no production issuer/activation is wired here.
A separate signed latest-head pin and current external retained-floor
verification are required even when reopening a historical mirror. Expired
grants can authenticate history but cannot authorize new app effects or
appends. The nested native receipt timestamp must be within the exact signed
grant interval (exclusive expiry); staged owner checks recheck current grant
after asynchronous verification. A process-local observed wall-clock rollback
permanently disables that slot instance; it does not by itself establish a
physical database commit deadline or cold-clock trust. No root key or private
signing key is generated or configured.

Each immutable row has exact namespace/generation/index, authority digest,
prior-head digest, canonical encrypted ciphertext and SHA-256 record hash.
The intent fixes the complete stable typed operation (scope, UUID, requested
readAt no later than acceptedAt); its result binds that exact admitted intent
head and contains the exact nested encrypted native receipt, including native
provider/epoch/revision, predecessor/effect digests and applied read timestamp.
The protocol authenticates both encryption layers and independently checks
the exact inner receipt body. It is not enough to supply a receipt digest
or a caller-provided verification boolean.

The restricted native PostgreSQL mirror uses the existing reserved non-app
`ytmr_coordination_private.accepted_head_log` relation, with a separately
derived application-log namespace (not the election head namespace).
It requires native primary and synchronous commit, exact existing immutable
predecessor, conditional append to one unique next index, COMMIT and distinct
actual readback. Runtime access is SELECT/INSERT only: no FOR UPDATE, UPDATE,
DELETE or automatic seed. Reads are bounded to the exact retained floor
plus the next at most two rows and one conflict check, not an unbounded scan.
A lost append ACK never receives another write in the same uncertain mirror
instance; exact durable readback can recover the same stable intent/result.
Known warm/cold missing or conflicting retained pins fail closed.
The external current pin is mandatory; merely presenting an old valid signed
pin cannot prove that no newer pin exists.

The private orchestration seam admits the mirror intent **before** invoking
the actual existing legacy native alert adapter. Its distinct native receipt
AEAD domain binds the admitted intent head, signed grant subject and operation
digest. The existing shared physical UUID reservation/cap remains unchanged;
ordinary historical alert receipts cannot be relabelled as preadmitted, nor
can an older release decode and duplicate this staged receipt. The staged
adapter checks exact actual native endpoint resource and owner epoch before
I/O, plus current signed grant and owner authorization at existing native
fence/commit checks. Native result ciphertext is verified after commit,
then independently mirror-appended and read back; unknown outcomes remain
pending. The final evidence response has
`productionEligible:false, authorityGranted:false, applicationAck:false,
independentAuthorityActivated:false, independentDurableLogConfirmed:false`.
The mirror's verified result is not the actual DO logical commit.

No general multi-operation scheduler, terminal rejection/compaction policy,
authoritative lease issuance, D1/Turso native application adapter integration,
or cross-epoch recovery/replay is implemented here. An unresolved intent or
capacity/expired-grant conflict blocks this fixed slot rather than silently
skipping it. Tests create only synthetic externally retained predecessor rows
and keys in isolated in-memory PostgreSQL/SQLite, never production.

## Required recoverability model

The authoritative state must bind a persisted current owner grant (owner,
epoch/fence, lifetime and exact current accepted history), immutable accepted
operation head, encrypted full operation/result history, stable key identity,
native materialized checkpoint and exact reconciliation proofs. Each
surviving application copy is independently verified against those retained
facts, not simply its provider name, latest apparent timestamp or a backup.

- Normal writes by the already verified owner require **no majority of the
  four application databases**. The future independent DO stream accepts
  the deterministic intent/result in exact order, and a native owner
  materializes it under the corresponding fence. The user-facing ACK must
  follow the accepted durable logical commit plus proved native effect or
  the explicitly allowed deterministic recovery proof. Ordinary data copies
  reconcile later. If the independent log is unreachable and only one
  previously verified native owner remains, it can continue only under an
  exact previously granted, still valid, independently recoverable authority
  and the agreed failure model. A local receipt alone cannot guarantee
  recovery after subsequent irreversible loss of that sole data domain.
- A non-owner or stale restored survivor cannot elect itself while a newer
  owner/accepted head might exist. New ownership requires independently
  committed authority with old-writer exclusion and exact latest accepted
  history; a single app database is not an authority vote. A stale copy
  must not become ready simply because other databases are unavailable.
- A Render process cold restart retains configured environment secrets but
  not memory or filesystem as authority. Boot must verify the persisted
  signed current owner grant, independently retained latest head/floor,
  actual native materialization/fence and key before normal service
  readiness; no boot mutation/implicit seed/synthetic proof. Correlated
  restore of all reachable stores is indistinguishable from valid history
  without a separately retained monotonic expected head.
- Database-only unavailability and complete provider failure differ.
  Cloudflare DO and D1 share a supplier failure domain. If the DO is lost,
  a current granted owner can only continue within the exact retained
  authority/time and durable accepted-history model; a new owner cannot
  be granted merely by a surviving D1, Neon, Supabase or Turso copy.
- Full four single-survivor qualification requires each hosted database
  adapter to pass all 18 tables, 68 named operations and nine service
  families with deterministic native fencing/replay, verified exact
  accepted-history restoration, actual provider restart/failover and
  permission proof. Local fixtures and known healthy backups are not
  hosted certification. No guarantees can survive the irreversible loss
  of every copy of the data or every recovery secret.

## Key recovery boundaries

The already configured stable native receipt key is recovered on normal
Render process restart from Render settings. Its encrypted Supabase Vault
backup is independent of Render settings loss, but not independently
available during a complete Supabase outage. No database ciphertext can
recover its own encryption key without a separately retained secret or
trusted external recovery factor. Reusing a rotating database URL or
encrypting the key with itself is not recovery.

To cover Render settings loss with Supabase unavailable, the owner must
separately authorize copying the **same existing key** into another
existing protected independent custody (for example an already authorized
Cloudflare Worker secret with a pinned encrypted recovery endpoint and
separate administrative authentication, or owner-held protected recovery
material). Such a route must be independently reviewed, retain no plaintext
logs/URLs/GitHub values, verify exact encrypted readback/canary and maintain
the current key identity across rotation. A Cloudflare secret is correlated
with DO/D1, so an owner-held external recovery factor or further existing
independent protected custody is required for simultaneous Cloudflare and
Supabase loss. No new root key or secret custody provisioning is claimed by
this staged code.
