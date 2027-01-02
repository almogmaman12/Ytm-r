# Private production-independent host enrollment preflight

Current independent_required router stays protected. The no-argument
production entry now reaches a private trust loader, whose trust root is
intentionally unset; no runtime flag, environment file or test injection
can install one. No signer, credential, database or live socket is opened.

The source preflight reads an existing bounded local regular file from a
private directory (no leaf or ancestor symlink/hard link, mode and owner
check, canonical realpath, trusted-owner/non-writable-or-sticky ancestors
and open-descriptor/path identity rechecks, exact digest),
verifies separately pinned Ed25519 enrollment, current deployed-build and
qualification identities, exact release/retirement, one known incumbent
profile and current independently signed enrollment/build expiry. Existing
all-four hosted capability verifier must validate every report and exact
current entrypoint hash; no "provider qualified" boolean is accepted.
Enrollment binds exact custodian public identities/endpoint digests,
host bootstrap verifier, incumbent floor and signed journal/retention/
escrow/retirement evidence digests. Actual resource readback, durable
antirollback and key/workload custody remain separate requirements; the
signed metadata digest is not a replacement for them.

The existing certification contract is explicitly DO-specific: its
complete-Cloudflare-loss outcome is fail-closed, not availability. Even
successful DO-only preflight is never universal single-survivor readiness.
An alternate-authority label with valid signatures is rejected: a genuine
equivalent independently observed certificate verifier for this scheme,
including continuous exclusive ownership, durable acceptance and all four
isolated cases, is not yet available. Keep full existing four-way checks
and legacy retirement requirement; no mixed authority or old fallback.

Concrete wiring repair: custodian-bound NativeFleetAdmission now forwards
the existing private branded hostDeviceBootstrap verifier. Previously the
real authenticated custodian constructor silently omitted it, making all
three fixed private projections unavailable. Host provenance is privately
branded with immutable deployment/initial pin, actual HTTPS custodian
identities and bootstrap verifier digest. A fixed source-only staged view
can validate exact enrolled provenance before staging only device,
calendar and push projections; each requires current lease/native
fence, independent signed method-specific host proof, no repeated read,
no arbitrary method or application result/credentials exposure. Counts
only, no authorization/cache/services readiness or ACK. Creation from
plain/cloned host objects is denied. This view is not connected to live
relay authorization or startup; it does not grant production eligibility.

Targeted tests: actual local PGlite native capture and three exact
projections through real branded HTTPS client composition with synthetic
responses (no external/hosted claims), missing/forged bootstrap verifier,
no transfer or journal call, no readiness; existing synthetic all-four
certificate fixture confirms only DO-specific capability and rejects
alternate label, missing report, tampered file, loose permissions and
leaf/ancestor symlink and unsafe writable ancestor; production no-argument loader stays blocked. No real key, new
provider, network or production change.
