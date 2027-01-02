# Independent custody durable append-store prerequisite

Source-only, private owner-device persistent ciphertext log. Uses real
file-backed SQLite (FULL synchronous, BEGIN IMMEDIATE CAS) but has no
HTTP listener, key generation, issuer, application DB, materializer, lease
transfer, ACK, or production import. Current test is isolated POSIX only;
normal Render ephemeral filesystem is not qualified durable custody.
Windows ACL/nonexportable Ed25519 service and independently authenticated
reachability (not assumed when asleep) remain separate requirements.

The exact existing independently signed fixed incumbent term and expected
current head must be externally retained before startup. Files must already
exist with preprovisioned schema and exact term/genesis state; no creation,
repair, or overwrite. Exact source SQL/table/autoindex inventory is
required before journal mode and inside transactions; unexpected triggers,
views, indexes or tables deny. POSIX protected file and ancestor identity checks
reject links, unsafe permissions/ownership or replacement; independently
signed content/floor remains mandatory, and same-UID/root compromise is
outside this local boundary. The host receives no journal key or application
content: only immutable encrypted head records and stable opaque handle/
commitment from the reviewed independent custody v2 codec. Its grant subject
is calculated identically, so DO/SQL labels cannot be reinterpreted.

Each append requires exact current separately signed external floor,
fresh signed operation grant and exact independently signed append
authorization binding term, profile, stable handle/commitment, prior and
new ciphertext head, phase and nonce. The grant/append issuer must actually
validate the ciphertext's v2 named operation semantics off-store. This
storage host cannot attest decrypted content. A result also requires a
separately signed exact native result readback binding same owner/epoch,
intent and result heads, receipt digest, real native commit/readback
receipts and commit time between intent and result. The evidence codec
must separately decrypt and validate native receipt semantics; ciphertext
persistence alone is NEVER native acceptance.

Atomic reservation of operation handle, one-use nonce, append entry and
exact prior-head CAS prevents another operation while an intent is open,
or another commitment under the same completed stable UUID. Signed original
grant/append/external floor/native proof retained with each ciphertext entry.
Bounded historical audit at startup, append, confirmation and inspection
revalidates signatures at their original commit time, contiguous head chain,
term, single open intent, native commit order, complete slot/handle/nonce
reservations and exact current head. All entry, slot and nonce counts and text/byte maxima are bounded before
loading rows, including rejection of SQLite NULL text primary keys and a
bounded state-head fetch. Max 1024 entries/32 MiB aggregate retained logical text bytes
per fixed term (not a hard physical SQLite file size or quota claim);
full/invalid state stops, never prunes/replaces. No cross-term or cross-domain
rotation/transfer authority exists.

Term/grant/append/native/external-floor windows are rechecked after history
audit, immediately before each mutation/CAS and at the final pre-COMMIT
boundary. Persisted timestamp is the observed insertion instant, not the
transaction start or proof of physical disk commit time. Expiry before
COMMIT rolls back the transaction; expiry during/after COMMIT denies
success and leaves independent reconciliation required. Exact new history
is audited before COMMIT and again under post-COMMIT readback. Physical
append returns only unsigned exact readback metadata after COMMIT;
no ACK or application effect. Further append/inspection requires separate
fresh signed current external custody confirmation (rechecked after audit
and immediately before return/retained-floor update) of the new exact head.
A process restart with stale external pin after a physical commit is
protected, not automatically replayed. Independent reconciliation/readback
of this crash window by a separately trusted custody service remains
necessary. Stable replay inspection only under externally confirmed floor.

Targeted synthetic local test provisioned file/schema/term with ephemeral
test keys, used existing v2 opaque grant subject, actual durable SQLite
append and restart; verified stale external floor, competing intent,
wrong/no native proof, same UUID changed content, reservation deletion
despite unchanged head, pre-COMMIT expiry rollback, unknown schema/trigger
rejection before journal mode change, bounded corrupted slot/state-head/NULL-key denial, expiry during floor
confirmation and inspection audit, and
explicit no ACK. Test ciphertexts are opaque
synthetic records; the reviewed v2 evidence codec separately tests their
decryption contract. No actual provider, PC, key provisioning, network,
production or hosted certification. A real mutually authenticated
bounded HTTPS host/transport, independently qualified persistent key and
storage, external latest-floor and native proof signers, crash reconciliation,
end-to-end v2 ciphertext acceptance and all-four hosted certification still
required. No new mandatory DB or Cloudflare dependency introduced.
