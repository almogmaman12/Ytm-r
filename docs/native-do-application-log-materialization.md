# Staged independent DO application log and native receipt materialization

This is an **inactive local integration seam**. No production route, DO
binding, schema provisioning, seed, signer, grant, key or authority activation
is installed. All returned flags for production eligibility, authority and
application acknowledgement remain false. The existing PG mirror remains a
mirror, not a canonical commit source.

The independent native SQLite Durable Object app transport is fixed to its
pinned authority object and HTTPS origin. It checks a fresh signed external
authority floor against the actual committed ACTIVE journal record, owner,
resource and epoch, then stores only externally attested encrypted application
records in a bounded ordered slot. Its atomic authority CAS guard prevents a
transfer from leaving an open accepted intent behind; it requires the exact
externally signed drained application head. It has no root journal encryption
key and never decrypts data. The relay derives two domain-separated HMAC
commitments from the existing key: a deployment-scoped opaque UUID handle
(stable even if scope, authority epoch or generation changes), and an opaque
commitment over the entire exact private binding. The DO wire and history
contain only these keyed commitments plus minimal authority/resource/order
metadata, proof issuance/expiry times and encrypted entry ciphertext. Room
scope, raw UUID, readAt and acceptedAt remain inside the relay/encrypted
entry or native encrypted receipt; they are not sent in the clear. The DO
grant has a separate signed subject over the opaque binding, and the relay
recomputes it from the private operation. The DO cannot infer the binding
or verify decryption; its trusted external append signer must attest the
exact canonical encrypted entry. The root encryption key is never a DO
environment variable or a transport authentication key. A retained baseline
has a fixed digest-only schema; arbitrary plaintext predecessor records
are rejected before transport. Transport HMAC authenticates both requests and
responses; append proof independently covers the exact ciphertext and its
predecessor. A distinct domain, immutable opaque UUID-handle reservation, ordered
intent/result, retained signed pin, explicit provider budget and nonce/replay
checks prohibit implicit seed, overwrite, bypass and generic SQL.

The Node client independently validates the pin tuple, signed authority floor,
signed latest application pin, signed append subject, authenticated response,
exact encrypted entry chain and nested native receipt. It remembers observed
heads and fails closed on rollback, conflict or wall-clock reversal. It will
not issue the private native materialization admission until a committed intent
has been separately read back and externally retained latest proof confirms
that exact head. After an ambiguous append in one process it does not resend
that append. A read can observe a valid descendant while external retention is
lagging; this is diagnostic only, not admission. A separately supplied trusted
external signer/pin custodian must actually advance the latest head; the
client does not mint that proof from DO contents or from a Boolean callback.

The **logical write acceptance point in this staged protocol** is the DO
native transaction's committed intent, not the PostgreSQL mirror or the
legacy app effect. The intended staged materializer executes one exact alert-mark-read
under the existing legacy PG guard, stable UUID and its independently staged
encrypted receipt domain. The native application effect and exact encrypted
receipt enter the same PG transaction, and result must be appended/read back
from the DO using the same slot. No user-visible ACK is enabled. The offline Workerd and PGlite test now passes with cf:false and
blocked outbound requests. It exercises lost acknowledgments, restart and
a subsequent independently signed named savePreferences transaction in a
separate synthetic schema. The alert grant cannot authorize the named slot
and named admissions cannot materialize legacy alerts. The named native
receipt column contains a keyed commitment over the signed slot, intent,
operation and revision. No application data is stored in that column.
The serialized intent and result use their own AES-GCM domain. An expired
grant, missing encrypted payload chunks or missing authenticated RETURNING rows withholds the response. Large named operations use authenticated 48 KiB chunks with a signed commitment and independent retention verification. See cloud-native-journal-store.js for bounded insert-only image and payload storage.
See DOT-HANDOFF.md for coverage and remaining limitations.

Native transaction adapters and the signed owner runtime are implemented locally.
An exact latest-slot retry can recover an encrypted reply after image insertion.
A native receipt by itself cannot reconstruct missing rows. Hosted qualification,
trusted release bindings and a durable external pin/grant issuer remain required.

Each client instance binds one fixed slot. Current DO authority and
global log head must match the slot; historical reads after later slots or
authority transitions are not yet available through this path. A pending
accepted operation blocks automatic transfer. No safe forced transfer,
terminal rejection/compaction, cross-epoch replay, general outbox or end-to-end certification of all 68
operations is available. No claim is made about simultaneous provider
failure or absolute physical database commit deadline. DO and D1 are correlated
Cloudflare services. Independent escrow of the existing root journal key and
current-head storage outside a failed domain remain a separate requirement.

Each round trip reserves a bounded request and conservative read/write-row
budget, including nonce storage. An ordinary successful slot needs multiple
round trips (read, intent append, independent retention/readback, native effect,
result append, independent retention/readback); external proof I/O is not free
or magically supplied by this code. Unknown quota or unavailable proof fails
closed. Never enable this path solely to exercise production or force an owner
transition.
