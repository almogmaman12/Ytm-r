# Existing journal key: enrollment-gated encrypted escrow

Source-only, off unless privately constructed with enabled:true and trusted
pins. The existing key is borrowed as a 32-byte Buffer in the authorized
runtime. The existing X25519/HKDF/AEAD codec encrypts it into an immutable
candidate. The plaintext is not returned, changed, logged or generated.
Exact signed enrollment pins namespace, deployment, current journal key
digest, recipient X25519 public key fingerprint and immutable custody epoch,
all four exact branded stores and the subset independently approved for
publication or restore. A five-minute maximum preparation window and
process-local one-shot guard prevent accidental repeat/reseal. The signed
manifest's exact approved candidate and ciphertext are retained by a trusted
host before any publication; subsequent retry resumes that exact candidate.

The independently trusted manifest signer MUST persistently enforce one
immutable manifest per namespace/key/custody epoch and retain the expected
manifest digest outside the DBs; the local one-shot guard alone cannot
prevent two independently constructed workers from proposing different
randomized ciphertext. A crash before that first manifest approval may
require re-preparation only under a new current authenticated enrollment
decision; a crash after approval MUST resume the retained candidate.
Do not treat a random envelope or user-supplied hash as an authorized pin.

Each publish explicitly selects a branded eligible resource; existing
escrow obtains fresh signed current authorization, puts immutable object
if absent, reads it back and validates exact bytes/digest/metadata. No
other database is queried, no overwrite/delete, no implicit fallback.
Publication can proceed independently for each eligible database. A later
restore needs only the authenticated enrollment/manifest pins and one
reachable verified copy, not another ciphertext copy. The existing
restore validates ciphertext and obtains the actual matching enrolled
recipient private KeyObject in the private recovery runtime. This
orchestration additionally requires a distinct independently pinned
Ed25519 signer to approve the exact current restore challenge (including
namespace, enrollment/manifest digests, key epoch, nonce, expiry, and
original signed restore authorization). Only after that proof does
in-process AEAD unwrap and key identity verification run; the borrowed
plaintext is privately consumed and zeroed by the existing codec.

Trusted process provisioning remains essential. Neither current acceptance
nor the independent unwrap authority is a fixture boolean: signatures must
validate against exact keys retained separately from all four databases.
A real custody service must authenticate the recovery workload and safely
make its recipient KeyObject available without export; there is no actual
recipient enrollment, provider resource, secret retrieval or production
activation in this module. Ordinary Render operation with its configured
key does not depend on recovery services. If independent custody or current
authorization is unavailable after Render settings loss, remain protected;
a reachable DB cannot prove its own latest escrow or supply a private key.

Targeted local synthetic test uses the existing branded Neon-like PG and
D1 transports; denied unqualified Supabase, signed enrollment and immutable
resume, no ciphertext external to the surviving D1 store needed for
restore, distinct signer/replay/wrong recipient rejection. The existing
codec's four-adapter test is not repeated. This is not cloud certification.
