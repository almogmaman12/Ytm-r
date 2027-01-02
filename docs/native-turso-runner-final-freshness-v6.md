# Protected Turso v6 runner-final freshness path (source only)

The existing strict v6 reader still requires current 60-second dashboard
quota and protection evidence, and the old metadata v1 signed pre/final/
cleanup phases retain the exact 30-second request age. This separate
runner-final version 2 protocol addresses owner approval/runner queue time
without treating old quota as current. Source eligibility is reviewed;
runtime remains unarmed by default. No actual config, credentials, private
key, deployment, workflow, provider call or qualification accompanied this
source. The exact public service URL was independently read from existing
Render service metadata, not an HTTP probe.

Separate explicit activation: Render existing metadata opt-in plus
YTMR_TURSO_V6_METADATA_RUNNER_FINAL_READ=1 and exact public config; GitHub
protected environment existing source/claim/target/pair/plan/final pins
plus YTMR_TURSO_V6_RUNNER_FINAL_READ=1 and exact
YTMR_TURSO_V6_RUNNER_FINAL_PROOF_DIGEST, unset by default. Old bundle is
refused if new runtime mode is armed; new bundle is refused absent its flag
and exact proof. There is no automatic fallback. User public-key metadata
activation approval is **not** approval to transfer a private receiver key;
obtain explicit additional approval for one ephemeral X25519 receiver in
only the exact protected Reader bundle before any live operator handoff.

A separate external memory-only operator creates one Ed25519 request signer
and one X25519 receiver, exact signed config/source/claim-main/claim digest/
target run/pair/account/baseline/creation acknowledgements and public keys.
Challenge (no provider GET) binds its current Render boot. The source
requires loaded RENDER_GIT_COMMIT to match the exact separately verified
claim-only native main merge (claimMainSha), not the older tested Reader
sourceSha. Both remain separately signed and owner-bound, and the Reader
verifies claim-only tree/history. A changed boot/revision means stop,
never re-handshake. The same boot accepts exactly one owner-only `prior` metadata phase before
either scoped token is minted. This phase uses the existing 30-second
signed request/admission limit and nine fixed official GETs, with the same
exact account/pair/creation pins. The owner validates the actual unrounded
prior quota and inventory in memory; the signed runner-final request,
native approval and final encrypted receipt all bind its exact canonical
prior receipt digest. Runner independently revalidates prior receipt
identity and matches quota/inventory/receipt digests to historical evidence,
with actual prior completion strictly before both token issuances. No
Render restart between prior and runner final; a changed boot fails closed.
Only one final metadata capability is then signed (body and admission header, same nonce
and exact length, absolute expiry within five minutes and no later than both
scoped reader token expiries). Wall and monotonic deadlines are enforced.
Request signer is dropped before bundle preparation; receiver private key
is retained in memory until explicit one-shot handoff into the exact bundle,
no reusable signer or management bearer, no plaintext logging/export path.
The operator's review result contains only hashes and exact native review
comment, not raw capability or private key; the actual signed body/header
and receiver are bearer-capability material and must remain private.
Bundle fits the protected secret limit; raw provider read tokens remain
separate exact existing protected secrets.

Actual prior dashboard evidence is validated by the unchanged strict
validator at its own authenticated issued timestamp (not relabeled fresh).
Both scoped token commitments/expiry, prior owner inspection and actual
native source/claim/Compatibility/ordinary PR/rule suite evidence remain
mandatory. The native owner comment explicitly binds prior issuedAt,
proof/config/request/admission digests, boot/nonce/absolute expiry and
exact source/claim/target/pair. Runner must be the exact protected native
job, started after prior review/request creation (whole-second native timestamps permit only a same-second ≤999 ms precision ambiguity, independently bound in the actual exact owner approval; no allowance for a millisecond-precision earlier time). Actual current supplemental
and old rule IDs/timestamps/conditions/rule kinds, actual environment and
main SHA are read back before the metadata request and every scoped probe.
Omitted actors/suite endpoint permission is not inferred empty/PASS: only
the separately owner-reviewed exact observation, pinned unchanged current
rule revisions and same actual native owner approval can discharge it.
Visible mismatch/nonPASS/bypass stops. Historic prior evidence is a dated
owner statement only, never a live quota or a new rule version.

Only after genuine private native provenance and immutable claim/local
one-shot marker may Reader make one direct exact HTTPS POST to
https://ytm-r-1.onrender.com/internal/turso-owner-metadata-v6 (no redirect,
retry, arbitrary endpoint, management token or data-plane credential).
TLS authenticates existing Render origin; AEAD alone does not prove server
identity. Owner-signed metadata-only capability is authorized at the
bridge, and GitHub protected environment releases it to Reader only after
native owner approval; bridge does not independently query GitHub and it is
essential that the presigned bearer-capability bundle remain confidential.
The existing collector makes only nine fixed official GETs, exact account,
group, current complete inventory, two candidate identities, free/zero
overage flags and quota reservations. Response X25519/AES-GCM bound across
activation/source/claim-main/claim/run/boot/request/nonce. Reader compares
fresh receipt with exact immutable prior candidate/inventory/creation pins,
actual newly observed time inside request window, no reused receipt, actual
current quota safety; no provider hard cap claim. It never claims quota
freshness from old evidence. Earliest current receipt +60s or actual token/
capability expiry limits all five fixed existing probes, with monotonic
deadline and current native protection checks. No app write or additional
data-plane SQL, no retry. Exactly five approved metadata phases overall: v1 pre before/middle/after
(27 official GETs), same-boot v2 owner prior and runner final (18 GETs),
total maximum 45. No cleanup GET phase, no sixth read, no retry in this
runner-mode test. Cleanup must directly verify and invalidate exact A/B
scoped tokens and delete only exact A/B candidate identities in the owner
dashboard, restore original inventory, clear temporary protected secrets/
vars and Render flags/config; no claimed exact post-meter if unavailable.
The old v1 final/cleanup alternative remains unchanged and is NOT an added
phase in this 45-GET run.

Focused synthetic local tests exercise actual v2 Ed25519 dual signature and
real X25519/AEAD same-boot prior + runner-final bridge/receipts from exactly
18 fixed synthetic GETs after old strict evidence expiry, reject wrong run/receiver/tag/expiry and replay,
reject absent new flags, exercise one-shot operator with no reusable signer
or actual secret transfer, and retain all existing strict/v1 tests. Real
provider responses, platform queue timing, live owner approval and final
cleanup remain unqualified. A slow or unavailable runner/Render can still
expire the five-minute tokens; stop rather than extend/retry.
