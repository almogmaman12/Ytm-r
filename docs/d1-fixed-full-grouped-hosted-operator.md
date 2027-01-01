# Full grouped D1 hosted operator (isolated synthetic only)

This is a separate, default-manual qualification mechanism. It does not
change the live relay, production ownership, or any existing first-group
workflow or authorization. No production DB, route, scheduled trigger,
generic SQL, arbitrary operation, or automatic retry is supported.

The immutable grouped plan contains all 68 named operations, 31 requests,
992 maximum reserved native units (32/request), and five fixed native review
segments. The first segment executes ordinals 0–2; the later fixed segments
execute 3–10, 11–18, 19–26, 27–30. Each named operation is independently
fenced and checked by the Worker, which retains ordered receipts. An
ambiguous response or interrupted operation ends the entire disposable scope;
do not replay or resume a pending uncertain admission.

## Explicitly reviewed preparation

Use the separate GitHub-only manual workflow
d1-fixed-grouped-artifact-preflight.yml on pinned main. It has no provider
credentials. Exact tracked server sources and this preflight workflow are
checked against the pinned commit before and after compilation. The new
plan embeds that source proof digest. Its artifact contains immutable
manifest, source proof, Worker script, app/control/authority setup files,
ordered chunks and separate authority activation SQL. Exact hashes are
reviewed; do not locally regenerate from a mixed staging tree.

A fresh isolated Worker and three disposable DBs need separate user-approved
scope; no production binding, route, Cron, unrelated storage or token is
permitted. Independently verify complete inventory, quarantine cleanup,
scope and free plan. Do not apply activation.sql when seeding. The upload
requires actual dashboard setup readback and exact reviewed artifact digest.
The blank readback is separately authorized and checks explicit empty
bindings, exact latest/active version when settings fallback is required,
sole 100% active deployment and no triggers.

## Protected native review and credential isolation

The new operator workflow d1-fixed-grouped-hosted-operator.yml is manual-only
on main attempt1. It uses separate protected environment
isolated-d1-fixed-full-grouped-v1, which must be independently configured with
the actual required reviewer and admin bypass disabled before any run.
No such environment is created by this code. Old first-group authorization
cannot brand a grouped scope.

Each run uses its own exact 64 lowercase hexadecimal approval_nonce. Its
native approval document is stored in new immutable protected environment
secret YTMR_GROUPED_APPROVAL_<NONCE>. Upload and segment runs also use a
separate 64 lowercase hexadecimal credential_nonce, bound by the reviewed
document to the same generation and exact artifact. Prefix-only lookups:
YTMR_GROUPED_CRED_READER_<NONCE>, YTMR_GROUPED_CRED_EDITOR_<NONCE>,
YTMR_GROUPED_CRED_ANALYTICS_<NONCE>, YTMR_GROUPED_CRED_HMAC_<NONCE>.
Discovery uses only YTMR_GROUPED_SCOPE_READER_<APPROVAL_NONCE>. No editor
credential is injected into a segment. No provider credential is injected
into the attempt preparation step. A native approval document is not itself
authorization: the official authenticated GitHub review history is validated
for exact reviewer, environment, comment, run/attempt, SHA, expiry and scope.

Required grouped review fields are defined by d1-fixed-grouped-hosted-review.mjs;
the exact review comment comes from makeFixedGroupedHostedReviewComment
after observing the actual queued run. Review metadata and all scope proof
must reflect real independently observed evidence. No default owner,
account, Worker IDs or DB IDs are supplied by the operator.

## Ordered steps and live quota

The full grouped upload can occur only after independently reviewed
preflight, exact blank proof, setup evidence, actual quota reserve and
separate scoped reader/editor/analytics tokens. It checks the authoritative
actual billing/inventory before and after one-shot claim and rejects
insufficient/stale reserve. It re-reads exact blank active deployment before
one PUT and verifies exact deployed code/bindings afterward. An uncertain
result means quarantine; no retry.

Quota policy is new, not an eight-attempt grant: exact 31 attempts, 32 native
units/request, actual verified Free entitlement, current complete reviewed
dashboard inventory, confirmed conservative per-operation cost proof and
real fresh Cloudflare daily Analytics. The grouped quota gate checks full
remaining workload plus reserve before upload and before each attempt;
a missing, stale or inadequate sample stops execution. It must not be
invented from local tests or old quota estimates. Provider quota can change.

Each invocation first writes a non-secret attempt marker, publishes it as an
immutable GitHub artifact, verifies actual artifact metadata/digest/name and
exact run/SHA, then makes one authenticated fixed synthetic HTTPS request.
After a segment, the exact ordered completion artifact is retained for the
next native independent review. Every later segment pins the previous
completion content digest, immutable GitHub artifact ID/archive SHA and
run ID, exact previous receipt, and independently observed authority CAS
evidence. Between segments 0 and 1, perform the separate exact reviewed
authority CAS only after actual phase-2 receipt; read back before authorizing
segment 1. Carry the same authority activation evidence in every later segment.

The final frozen readback independently verifies the entire fixed synthetic
checkpoint. Even all hosted segments succeeding would constitute only the
specific isolated baseline, not production-primary certification, full fault
qualification, durable app ACK or authorization to switch production.

Budget continuity (grouped receipt v2): actual upload scope receipt now
contains a non-secret budgetReceipt with exact fixed policy version, plan,
artifact, account, synthetic identity, per-attempt and setup/activation upper
bounds, cost evidence digest, reviewed and retained unknown count. Segment 0
requires independently reviewed uploadBudgetReceipt, uploadBudgetReceiptDigest,
uploadBudgetVerified=true, uploadBudgetArtifactId, uploadBudgetArchiveDigest,
uploadBudgetRunId, verified against the exact official GitHub scope artifact.
Every subsequent completion includes the immutable budget commitment, exact
upload anchor digest, and non-decreasing retained unknown count. Later reviews
cannot lower previous cost bounds, substitute cost proof, change policy
version or reduce the reviewed floor. Each phase uses the maximum previously
retained unknown charge even if missing in later adaptive samples. Current
unknowns are still charged in addition to the signed review floor, and the
same full remaining operation reserve applies before every invocation.

Version 1 segment completions are not accepted under this stricter protocol.
No extension of the immutable Worker generation or deadline, no restart of
an uncertain attempt, and no cross-day renewal are authorized by this change.
A new review within the original fixed window can continue only from the
exact previous completed segment and same immutable budget. If a bound no
longer fits, stop; quarantine the scope rather than rerun an uncertain phase.
