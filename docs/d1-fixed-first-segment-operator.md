# Separately reviewed two-segment first-hosted D1 operator

This retains the already reviewed first-hosted v2 Worker artifact, three
disposable D1 roles, generation, native schema/fencing, fixed named-operation
manifest and eight phase admissions. No additional Worker route, provider
resource, production activation, arbitrary SQL endpoint or named operation.
It is still only four named methods, not full 68-operation certification.

## Exact new native scope

Old per-phase authorization cannot confer the new segment review brand, nor
can the new grant authorize an old phase or upload. The original separately
reviewed inspect/upload/verify operator may prepare the exact v2 executable
before its enabled period. New manual-only workflow
d1-fixed-hosted-first-segments.yml uses environment
isolated-d1-fixed-first-segments-v1, main only, attempt 1, 12min job timeout,
inputs before-activation (0,1,2) and after-activation (3,4,5,6,7). Never pick
arbitrary methods or retry. The same 30-minute maximum original enabled
scope holds; separately authorize and verify synthetic authority CAS after
confirmed phase 2. Preparation may occur before startAt. Do not change
original plan times or resume an uncertain/expired scope.

Protected environment requires actual independent reviewer and admin bypass
disabled. Use distinct short-lived secrets for exact scope, with no broad
production/legacy/Render token reuse:
- YTMR_SEGMENT_APPROVAL: canonical static independent review document.
- YTMR_SEGMENT_WORKER_READ_TOKEN: Individual Workers Content Read-Only
  only for this disposable Worker, no Editor.
- YTMR_SEGMENT_ANALYTICS_TOKEN: Account Analytics Read, exact account.
- YTMR_SEGMENT_METADATA_TOKEN: D1 Metadata Read, exact account (not SQL Read).
- YTMR_SEGMENT_HMAC: same fresh isolated Worker HMAC.

Account metrics and complete DB-ID/file-size inventory require explicitly
authorized account-scoped read-only access. If granular permissions cannot
be obtained, refuse; do not broaden to SQL/content/write access.

Static doc retains existing exact v2 scope fields and native GitHub
protected environment/reviewer IDs, SHA, expiry, account/worker/three DB
IDs and all excluded existing IDs, verified setup/free-plan/isolation/
route digests, exact Worker-specific read scope, sole-writer evidence.
Use fixedFirstVersion:2, fixedFirstSegmentVersion:1,
githubWorkflowRef ending /.github/workflows/d1-fixed-hosted-first-segments.yml@refs/heads/main,
githubEnvironmentName:isolated-d1-fixed-first-segments-v1, actual new
environment ID, githubAction=segment=workflow input. New fields:
analyticsScope:Account Analytics Read, metadataScope:D1 Metadata Read,
analyticsScopeVerified:true, metadataScopeVerified:true.
quotaPolicy: {version:1,entitlement:'verified_workers_free',
quality:'official_billing_observations_with_margin',maxAttempts:8,
nativeUnitsPerAttempt:32,perAttempt:{RowsRead,RowsWritten,StorageBytes},
setupAndActivationReserve:{RowsRead,RowsWritten,StorageBytes}}.
All reserve values are independently reviewed conservative positive
worst-case reserves, not actual usage; upper bounds 500000/5000/50000000.
Include all preceding isolated setup/activation overhead in its reserve.
Before: exact predecessor 64 zeros. After: independently verify preceding
segment completion receipt artifact, beforeSegmentCompletionVerified:true,
beforeSegmentReceiptDigest, predecessor=exact signed phase2 receipt.digest,
syntheticAuthorityReadbackVerified:true, activationDigest, activationEvidenceDigest.
No top-level ordinal, quota or githubRunId in static doc. Calculate
segmentDigest=fixedFirstSegmentReviewDigest(doc), canonicalReviewAuthorization(doc)
then makeFixedFirstSegmentReviewComment for the exact queued run. Reviewer
must approve that actual environment/run/comment; no fabricated proof.

Each phase prepares one exact marker and publishes it via actions/upload-artifact
(immutable unique name per run/ordinal, no overwrite). Official GitHub artifact
metadata GET checks actual stored artifact ID/digest/name/workflow run+SHA
before a one-shot fsynced local dispatch marker and any Worker request. The
trusted action publishes the exact marker file (no credentials). Native D1
still atomically verifies expected phase/predecessor, nonce and pending/
completion claim. Runner local state is not durable cross-run recovery authority.
Each admitted or refused HTTP attempt has a prior independent persisted marker
and reserved worst-case allowance. Any failed proof or unknown outcome stops
the job; never retry/advance, quarantine exact disposable resources until
provider quiescence and safe cleanup. Timeout cannot revoke already in-flight
D1 work. Completion artifact stores only synthetic receipt chain for the
independently reviewed next segment.

## Actual observation and safety limits

Collector uses existing cloud-usage.js UTC-day D1 billing GraphQL query
and cloud-management.js strict full-account metadata inventory logic.
Official references:
https://developers.cloudflare.com/d1/observability/billing/
https://developers.cloudflare.com/d1/platform/pricing/
https://developers.cloudflare.com/api/d1/methods/list/
https://developers.cloudflare.com/analytics/graphql-api/sampling/

Actual provider billing observations are not a linearizable remaining-quota
counter: analytics can lag or be sampled. The Free published allowances
(5M reads/100k writes daily UTC, 5GB account/500MB per DB) remain distinct
from observed usage; independent review must verify genuinely Workers Free.
Reject missing/empty/malformed/truncated/mixed-day/rollback/stale/mismatched
inventory and low headroom. Subtract all reviewed setup/activation and
previous attempts' worst-case reserve from observed usage even if counted
already to conservatively account for lag, enforce tenfold margin and
individual DB storage bound. No SQL reads, arbitrary analytics input,
provider mutation, fallback, retry, invented zero or billing upgrade.
Cannot ensure absence of unrelated concurrent production activity; stop for
insufficient evidence or near quota. In-run quota refresh immediately after
durable attempt confirmation and exact metadata observation, with existing
60s freshness and 25s deadline margin and UTC reset safety.

New tests mock GitHub metadata and billing/metadata responses; actual persistent
local Workerd D1 binding covered separately. No hosted execution or production
certification. All 68 named operations and separate fault scope remain subject
to independent review and actual hosted tests.
