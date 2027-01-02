# Independent authority custodian transport

The current native fleet verifies signed host admissions and owner lease
votes, but until now its transport callbacks had no concrete authenticated
remote implementation. This private adapter supplies real HTTPS,
scope-authenticated, bounded read-only clients for those exact two existing
protocols. It composes branded clients into the existing native fleet
admission boundary, rather than building a second router. Production
independent_required still remains closed.

A trusted host must provision an exact HTTPS endpoint URL, resource-scope
digest, scoped high-entropy authentication key and fingerprint, public
Ed25519 signer and fingerprint for each endpoint. The v2 exact endpoint and key commitment pins are derived together using
PBKDF2-HMAC-SHA256, 600,000 iterations, 64 output bytes, with the 32-byte
high-entropy authentication key as input and this UTF-8 canonical JSON salt:
["ytmr-native-authority-custodian-pins-v2",mode,url,scopeDigest,signerDigest].
The first 32 bytes encode authenticationKeyDigest as lowercase hex, the
last 32 bytes encode endpointDigest as lowercase hex. These public pins
are not credentials. Derive once per configured endpoint at construction
(maximum two per client), not per request. Distinct alternate routes must
also have distinct raw keys. HMAC requests use the v2 domain
"ytmr-native-authority-custodian-read-v2" with the same exact endpoint,
scope and body tuple; the real server must implement this matching contract.
The v1 SHA commitment and old HMAC domain are not accepted. No v1 deployed
client is known; do not change or export existing keys to migrate this
unqualified adapter. A lease client is pinned to the exact existing
membership/generation/owner subject. The admission client accepts only the
pinned deployment binding and validator set, and explicit qualified provider
profiles. The authenticated request binds the exact current challenge,
including fresh nonce/expiry. Responses are canonical, size/time bounded,
TLS-only, and independently verified against the exact pinned signer and
challenge. No redirects, credential forwarding, generic SQL/HTTP endpoint
or provider status fallback are admitted.

A single signer may have two independently pinned custody routes with
separate origins and authentication keys. Only a missing network response
can attempt the alternate route before the same deadline. A received denial,
redirect, conflict, invalid proof or insufficient reserve rejects rather
than choosing another authority. Two routes for the same signer never count
as two votes. The existing native owner runtime must verify two of three
distinct signer identities. These are control-plane custodians, not votes
from the four application databases; their actual durable independence and
supplier fault domains remain separately authenticated prerequisites.

The composed host disables discovery and transfer (validator transfer methods
reject), and it does not issue a lease, sign anything, provision any endpoint,
grant authority or ACK an application write. A real qualified host must supply
native data transport, durable independent journal and custody, exact
release/retirement approval, authorization and quota reservations. This client
cannot substitute for the actual durable signer service: server-side
authentication, anti-replay, exclusive non-overlapping grant issuance,
independent latest-head verification and retention must be implemented and
hosted-certified before use. No existing Cloudflare, Windows, phone, or
database endpoint is claimed to supply that service today.

One provider must not become mandatory. Existing infrastructure can be
considered for independently verified custody routes, but a redundant URL
does not itself prove independent control-plane durability. If the logical
admission signer, its qualified routes or a safe owner lease become
unavailable, do not create a new writer. The previously implemented bounded
retained-incumbent pure-read path can continue only until verified windows
expire and exact native/authorization checks succeed; no writes or transfer
without independent journal and ownership proof. A cold start without
current externally verified authority remains protected.

Tests are synthetic HTTPS response contracts and exact binding to the actual
existing native admission constructor (which rejects an absent data
transport). No network calls, provider resource creation, credentials,
production config, hosted proof or activation.
