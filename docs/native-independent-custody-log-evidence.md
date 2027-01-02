# Independent non-DO durable custody slot evidence, version 1

Source-only alternate evidence codec. Existing DO pinned protocol/artifact
files and SQL-quorum log remain byte-for-byte unchanged. Neither old grant
domain can be relabeled or selected as an alternate on timeout.

The fixed profile explicitly identifies an existing qualified owner,
namespace, deployment/generation, authority/epoch, journal and key digest,
separate independent durable storage and custody, enrolled owner receipt,
release and independent qualification proof. Five separately pinned
Ed25519 verifier identities are mandatory (grant, durable readback, native
receipt, external latest floor, hosted qualification). Trust pins, exact
latest ciphertext head, operation and current key must be supplied out of
band by the actual trusted host; nothing is derived from the surviving app
database as authority.

The existing generic namespace, journal-key identity and encrypted-head
structural validator are reused; independent-custody op handle,
operation commitment, keyed operation digest, grant subject, AES-GCM key/AAD and
native receipt HMAC are domain-separated. The operation digest is HMAC-SHA256
with dedicated HKDF label ytmr-independent-custody-operation-digest-v1;
plain SHA of potentially low-entropy sensitive operation parameters is not
used in alternate evidence. The matching native receipt binds this exact
keyed digest; neither operation handle nor commitment can substitute. Decrypt only exact named intent/result with
exact operation scope/UUID/batch/order/parameters, predecessor, native
receipt and effect revision. Detached payloads are explicitly refused
until independent ciphertext object retention/readback proof exists.
Existing DO/SQL grant and receipt semantics are not reinterpreted.

A new single-use fresh challenge and 15-second wall/elapsed bound are
mandatory for all signed readback evidence. The durable signer confirms
exact intent/result commit/readback with separate receipts; independent
native verifier confirms actual native receipt and commit ordered between
intent and result; external latest-floor custodian confirms exact
independently retained terminal head, including immutable external state
receipt. No duplicate evidence receipts, lost head, wrong epoch, stale
challenge or other-domain signature. The actual hosted qualification
signer must have authenticated isolated persistent custody, restart,
exclusive-floor, replay, quota and absence of application DB/Cloudflare
bindings; exact signed evidence and separate retained qualification digest
are required. This module does NOT produce or verify a complete four-way
hosted certificate, grant authority, approve native effects, transfer
ownership, append anything, or return plaintext data. Output explicitly
denies hosted certification grant, write permission, ACK and production
eligibility.

The local synthetic test uses ephemeral test keys and constructed encrypted
records solely to exercise the verifier: exact positive shape, rejection
of old DO/SQL labels, missing/altered receipts, mismatched floor/native
effect, replay, elapsed expiry and prohibited local/DO/DB qualification
claims, wrong key, changed parameters and wrong digest purpose. It is not hosted evidence. No live provider, credentials, PC,
production or additional services are touched.

Remaining real prerequisites: an independently secured owner-device
(or other existing infrastructure) durable Ed25519 issuer and encrypted
custody transport authenticated independently of Render/Cloudflare; actual
nonoverlapping term/floor custody with persistent antirollback, exact
append CAS and independent commit/readback, native receipt proof, bounded
read/append authenticated endpoint and hosted faults, detached payload
retention and full all-four certification including independent authority
availability. Windows Companion's current CNG P-256 key cannot implement
this Ed25519/X25519 path and the DPAPI consent receipt alone is not custody.
No mandatory app database quorum or Cloudflare use is introduced by the
verifier. Without real qualified authority and durable acceptance, keep
write/ACK closed; ordinary incumbent reads stay within existing retained
lease/fence and independent host proof.
