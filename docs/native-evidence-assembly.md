# Offline native qualification evidence assembly (not activation)

`server/cloud-native-evidence-assembly.mjs` is an isolated, offline library.
It takes externally collected signed evidence and prepares an **unsigned
review draft** compatible with the existing native qualification verifier.
There is no application route, configuration change, provider client,
signer, database write, or authority/production grant. It is not a new
hosted test runner. It does not establish the truth of an arbitrary digest
or provide an independent verifier's judgment. The supplying trusted
attestors must validate the actual raw, retained evidence before signing.

## Required independent inputs

Keep the following keys and SHA-256 SPKI fingerprints pinned in private
operator configuration, independent of the submitted evidence. They must
be three **distinct canonical public-only Ed25519 SPKI PEM keys** (one PEM block, LF newlines, no private or trailing blocks): hosted execution observer, authorizing
operator, and independent provider/cleanup observer. Do not generate
or deploy keys as part of this library or give a hosted fixture the
qualification-signing key. The final qualification signature is a separate
independent review; this library cannot create it.
Distinct fingerprints alone do not establish independent administrative control; independently verify role/key custody before signing.

Each envelope contains only canonical JSON `body` and base64url Ed25519
`signature`. Signed artifacts carry the **same** attempt ID, exact fixture and
candidate descriptors, status, and type/source. A digest is SHA-256 of
retained evidence, not a placeholder or assertion. The assembly rejects
local/synthetic source labels, missing/extra coverage, wrong/rotated key,
noncanonical or tampered envelopes, stale observations, reused live
resource identities, mismatching attempts and incomplete cleanup.

Required artifacts:

1. Hosted observer: actual authenticated isolated deployment transcript.
   Covers all **19 native qualification checks** with per-check proof
   digests, plus an exact **68 operation**, **18 table**, **9 service**
   coverage map with proof digests for each entry. Use the names exported
   from `nativeEvidenceAssemblyRequirements`. A check name or successful
   call count is not proof: validate its actual failure/success semantics
   and record the relevant evidence. The final hosted report must include
   the independently validated scope, quota and cleanup checks as well.
2. Independent operator: the exact time-bounded isolation authorization,
   sole-writer/no-unrelated-access/free-only verification, complete
   pre-provisioning inventory digest, pinned candidate/exclusion inventory
   digest and actual quota baseline evidence. Reserve amounts are capped
   conservatively at 500,000 reads, 5,000 writes, 50 MB storage; this is an
   upper bound on a planned isolated experiment, not actual quota billing.
3. Provider/cleanup observer: fresh authenticated candidate metadata,
   native binding and principal scope, Free entitlement, actual before
   and after quota evidence (no estimates). Observed use must not exceed
   the prior reserve and the signed remaining-before value must be at least
   ten times the reserve. An account-wide portal metric alone does not
   prove per-experiment use unless it can be safely attributed. Missing
   metrics stay blocked, never inferred from operation counts.
4. Same independent provider/cleanup observer: complete exact pre/post
   inventory comparison with unchanged unrelated objects, removal of all
   fixture resource identities, token revocation, and removal of temporary
   authorization. The descriptor's resource digests must bind every
   physical artifact, including all three D1 databases where applicable,
   deployment, bindings, and credential scope. An abstract digest alone
   cannot prove physical deletion. The attestor must inspect the actual
   resource inventory and raw cleanup record first.

The existing hosted rehearsal emits `rehearsal_verified` but explicitly
has `hostedQualificationComplete:false` and only a sample of operations
under synthetic authority. It **cannot satisfy** these inputs. Real hosted
lost-ack, restart, rollback, fencing, single-winner and independent authority
tests and real full application-operation coverage remain to be executed and
verified in explicitly authorized isolated scope. No test has been run here
against any cloud provider, account, or production database.

## Output and review

`assembleNativeEvidenceDraft` returns only an `unsigned_review_draft` with
body, SHA-256 body digest, and capability/authority/production flags all false.
The body has the fixed native verifier schema so it can be reviewed by the
separately pinned qualification signer. Do not sign based on this library's
success alone: review raw artifacts, actual independent provenance,
authorization, quota, operational semantics, all coverage, and cleanup.
The normal verifier must still validate the independent final signature and
perform its two fresh authenticated candidate metadata observations. Even
that verifier only confirms capability, not ownership or permission to
promote a candidate. Production journal/authority/data integrity gates
remain separate.

The local tests use fictional receipts and test-only keys to exercise the
evidence shape and cryptographic boundary. They do not establish actual
hosted qualification. Run with Node 24:
`node --test cloud-native-evidence-assembly.test.mjs cloud-native-qualification.test.mjs`
from the server directory.
