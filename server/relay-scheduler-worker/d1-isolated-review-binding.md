# Manual isolated operator review binding (staged, not deployed)

The old approach tried to edit an environment secret after queueing a run.
A future separately approved isolated experiment can use an immutable static
authorization preloaded before dispatch and a native environment review
comment as an independently authenticated commitment to the observed run.

1. Independently inspect exact repository, audited main SHA, workflow and
   protected environment. Confirm the immutable required reviewer account ID
   and environment ID, only main deployments permitted, admin bypass disabled,
   and the intended reviewer can approve. Do not change production permissions.
2. Prepare the canonical outer authorization envelope using `canonicalReviewAuthorization(document)` with exact existing phase
   scope/receipts and new review fields required by the helper. The inner authorization string preserves original JSON.stringify insertion order, including nested receipt objects; only the outer envelope is sorted/canonical. Retain exact receipt objects from prior verified stages without reordering. The helper rejects duplicate or non-roundtripping inner JSON and commits to the entire outer envelope. Generate
   `githubReviewNonce` with cryptographic random bytes. Pin exact workflow,
   repository, SHA, phase, environment name/ID, reviewer ID, event, attempt 1
   and short expiry (no more than 30 minutes). Do NOT include `githubRunId`.
   Preload this envelope as `YTMR_ISOLATED_STATIC_APPROVAL` and separate temporary scoped credentials BEFORE
   dispatch. Never put passwords/API tokens into a public comment or input.
3. Independently observe the exact queued run ID, SHA, ref, event and attempt
   from GitHub. Call `makeIsolatedReviewComment` locally using that exact
   context and the original static authorization. The designated reviewer
   approves only the corresponding pending environment with that exact
   commitment string. No late edits to environment secrets.
4. The staged manual-only workflow calls the composed `isolatedNativePreflight`, which invokes `verifyIsolatedGitHubReview` with the
   preloaded canonical envelope, actual GitHub environment variables,
   built-in `GITHUB_TOKEN` granted only Actions:read, and standard fetch.
   It performs one bounded GET of this exact run's review history and
   requires one approved record from that reviewer in that environment,
   with that exact comment. Only then does it materialize `githubRunId`
   for the existing independent preflight and strict CLI checks. Review and provider credentials are confined to separate dependent steps; the review token is unset before provider execution. The review expiry must equal the existing phase expiry. The returned object is sensitive
   authorization input; do not log it. Never expose raw review replies.
5. Keep the existing phase-specific one-shot claim, independently observed
   provider scope/quota receipts, exact deployment pins, no retries on
   ambiguous write, and cleanup. Each future phase requires a separately
   approved run and actual predecessor evidence. No umbrella approval for
   future unknown receipts.

The [official review-history endpoint](https://docs.github.com/en/rest/actions/workflow-runs#get-the-review-history-for-a-workflow-run) exposes approval
state/comment/environment/reviewer identity and requires Actions:read. It
does not document a mandatory bypass indicator; independently verifying the
environment configuration is therefore required. The helper rejects explicit
bypass flags and all non-approved, duplicate, conflicting or unexpected
reviews. It does not establish native protection rules from a caller boolean.
If review history is unavailable/eventually consistent, fail closed; no
write may be retried or initiated from an unconfirmed review.

No GitHub/Cloudflare requests, real credentials, or new resources were used
for these local tests. This helper is not imported by production; the manual workflow integration is staged only and has never been dispatched. Actual hosted API response behavior and independently
verified environment protections remain unverified.

The full outer envelope must fit the documented 48 KiB GitHub environment-secret limit. An oversized envelope is rejected before dispatch; no extra store or broader credential is selected automatically.

## First hosted proof should be review-only

The manual workflow includes a mutually exclusive `verify-review-only` job.
It requires the same native authenticated reviewer commitment, exact main SHA,
workflow ref, attempt 1, phase, expiry, and reproducibly regenerated synthetic
plan. The phase-specific static envelope need not contain any provider account,
Worker, database IDs or provider credentials. Set `githubAction` to
`verify-review-only`; align `githubReviewExpiresAt` and `expiresAt`.

This job has only built-in GitHub contents:read/actions:read permissions and
explicit references to the GitHub token and static approval envelope. It has
no provider secret references or provider CLI invocation, and writes no plan
or authorization files. The ordinary operator job and its provider step
explicitly exclude this phase; the ordinary provider preflight also rejects
it. The proof-only entry refuses any accidental provider credential
environment variables. The only success output is the fixed sanitized marker
`native_review_and_exact_plan_verified_no_provider_access`.

A real run requires fresh scoped approval and independently verified protected
environment configuration. It is a GitHub review-channel proof only, not a
Cloudflare provider, hosted database, production fencing, or live failover
qualification. Do not provision Workers or D1 databases until this safer
prerequisite has actually succeeded and the next experimental scope is
separately authorized.
