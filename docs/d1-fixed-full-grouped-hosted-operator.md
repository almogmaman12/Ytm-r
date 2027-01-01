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

Exact grouped console schema profile: the source generates every CREATE
statement in a canonical one-line form before computing the checkpoint and
building the artifact. The grouped preflight rejects embedded CR/LF in any
rendered statement. The file retains LF only between complete statements.
Applying the dashboard's LF-to-space console transform does not change
the schema SQL itself. The native scope guard and later checkpoint capture
compare exact expected provider schema SQL; they never normalize returned
SQL, strip arbitrary whitespace or accept changed trigger semantics. The
descriptor pins schemaProfile=d1-grouped-one-line-exact-v1. First hosted,
Turso and ordinary fixture defaults retain their previous source profile.
A stale/failed scope must still be quarantined, never patched in place.
Independently compare all expected schema rows and identity against the
new fresh target before authorizing upload.

Native metadata profile d1-native-meta-v1 (receipt/state/segment version 3):
the existing native batch responses must contain a safe nonnegative integer
rows_read and rows_written for every statement. No additional SQL, provider
requests, production adapter changes or credentials. The HMAC-authenticated
request binds exact immutable budget digest and read/write caps; subsequent
native admission must match the same budget in the previous receipt. Before
each batch, the remaining approved cap must cover a conservative static
closed-fixture batch envelope. After dispatch, invalid/missing or excessive
native counters stop the phase before another batch or a signed success
response. A failed meter is not proof of rollback: if final receipt SQL
already committed before metadata arrives, its raw receipt stores only
pre-final meter prefix, while the authenticated response includes full meter
including final batch. If that final meter is missing or invalid, the
separate hosted client cannot accept a phase ACK and must quarantine, not
reconstruct response, invoke next phase or retry. The Worker cannot
atomically record metadata generated by its own final commit without an
additional write; this limitation is explicit.

Each independently reviewed segment completion retains exact receipt,
native full meter, HMAC signature and response digest, with cumulative
observed read/write totals. Client validates meter prefix/final progression,
recomputes retained envelope digests and verifies retained HMAC signatures
before further dispatch, alongside unchanged prior completion artifact and
quota review. The already reviewed immutable worst-case reserve for every
prior attempt remains charged even when the meter reports lower actual
counts; no quota rebate or reduced reserve. Storage still uses separate
actual provider analytics, not row-meter inference.

Local Workerd binding test of exact all 31 phases (68 operations, 732
batches, 3175 statements), canonical seed, separate authority activation,
restart and final freeze: 38,184 rows read and 382 rows written in the
fixed requests (excludes setup and independent activation); largest
single phase 1578 read/24 write. Actual compiled local phase zero: 209
read/6 written across 5 batches and 16 statements. These are emulator
native counters, **not hosted billing proof**. A conservative conditional
candidate envelope remains 65,536 read, 2,048 write and 10MB growth per
request; independent review must substantiate it under exact fresh
scope, sole writer and actual free headroom, including provider-specific
storage behavior. Do not mark costBoundVerified solely from local values.
Version 2 completions are no longer accepted by the metered grouped
client. No deadline extension or ambiguous retry is authorized.

Retry/storage-aware native meter profile d1-native-meta-retry-v2
(segment and completion version 4 supersedes the version 3 described above):
Cloudflare's documented automatic read-only retries can add up to two
attempts. The native meter reserves three times the conditional static
per-statement read envelope BEFORE every existing native batch. Returned
total_attempts, if present, must be integer 1..3; absent remains unknown
and receives full three-attempt charge. Actual native rows_read and
rows_written remain separately recorded; conservative charged values
include the static bound times provider attempts and a triple upper
bound on each mutating batch, even for potentially charged rollback work.
No read-only batch may report writes. Actual observations never rebate
the independently reviewed per-phase/global quota reserve.

The immutable reviewed budget now also pins the largest isolated initial
storage upper bound. Each phase's authenticated native cap includes that
same upper bound, setup/activation storage reserve and its same approved
per-phase growth; per-role native size_after, when supplied, must be a
positive safe integer <= min(500MB, initial+setup+(ordinal+1)*growth).
Missing size_after remains explicit unknown (not zero), retains max
known per-role observation and cannot establish physical storage proof.
Account billing/physical quota remains separately checked from actual
provider analytics, with retired/unknown conservative bounds.
Invalid retry or physical-size metadata, overflow or exceeded approved
caps has the same no-ACK/quarantine rule, including after final commit.

Conditional 96,000 read reserve per phase accounts for max three provider
attempts even on the createShare conflict branch. That single phase
has at most 18 app batches, two control and remaining authority batches,
within 32 total; app statements <=11 for this closed branch, so bound
3*(18*(256+10*128)+2*512+12*256)=95,232. Other non-create named groups
have at most three closed operations, each with one native callback,
and their scope+guard+authority envelope <=64,128 under enforced batch caps. Exact singleton and
<=2 seeded application rows mean capture has no pagination; the six-app/
four-authority/two-control upper of control phases gives 75,264 with retries.
Write bound 2,048 accounts for at most 18 createShare single-row/ticket
app mutations (28 base per batch) plus two control mutations (14 base)
all triple =1,596; ordinary and control phases lower. This is a supported
closed-scope static assumption, NOT a provider-independent absolute bound
under unexpected privileged modification/corruption. With 40-attempt late
margin 96,000*40=3.84M plus setup and current actual daily read usage, it
can fit the Free limit subject to fresh quota and independent cost review.
The prior 65,536 candidate without retry allowance is superseded.

Actual local Workerd D1 binding reports total_attempts and size_after.
Exact compiled local phase zero: 16 statements, 16 observed total attempts,
0 unknown retry/size statements; 209 actual rows read/6 written versus
2,560 conservative charged read/84 conservative charged write, max size
app 172,032 bytes, control 32,768, authority 12,288. Local metadata is not
hosted proof. A successful actual hosted phase must disclose whether these
fields were truly present and satisfy the same native and quota fences.
