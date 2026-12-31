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
for the local tests of this helper. It is not imported by production. An
actual separately authorized [GitHub-only review proof](https://github.com/almogmaman12/Ytm-r/actions/runs/52839870012) passed, with the provider job skipped. A subsequent independently authorized [isolated blank-read run](https://github.com/almogmaman12/Ytm-r/actions/runs/52911532798) passed native review and exact plan regeneration but failed the read-only provider phase generically. Its exact provider failure is not established. No application data or synthetic setup SQL was written, and the disposable Cloudflare resources and token were removed. These outcomes do not establish hosted D1 capability.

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

## Blank-read diagnostic categories

An unsuccessful `inspect-blank` may print only a closed local
`stage.reason` category before the generic quarantine instruction. Stages
distinguish plan/authorization, Worker-by-name, deployment-list, exact
version, deployment recheck and Worker-by-ID. Reasons distinguish selected
HTTP status codes (all other codes collapse to `http_unexpected`),
transport/redirect/body/JSON/result failures, unknown or mismatched identity,
subdomain and policy flags, missing or nonempty named reference collections,
missing/nonempty bindings and changed deployment pins. Raw response bodies,
status text, exception details, URLs, IDs, tokens and arbitrary metadata are
never included in the diagnostic. Unknown failures remain generic, and no
request is retried or additional endpoint called. Missing evidence still
fails closed.

The official [Get Worker](https://developers.cloudflare.com/api/workers/methods/get/),
[List Worker Deployments](https://developers.cloudflare.com/api/workers/deployments/methods/list/)
and [Get Worker Version](https://developers.cloudflare.com/api/workers/versions/methods/get/)
documents confirm the exact paths. Worker fields such as observability flags
may be optional/defaulted; omission is not treated as affirmative proof.
The version endpoint's documented accepted permission list excludes
Individual Workers Metadata Read-Only and includes Individual Workers
Content Read-Only. Therefore a previously scoped metadata-only token may
have reached an authorization failure at the exact version read; this is a
hypothesis, not a confirmed cause of the older generic failure. An exact
Worker Content Read-Only token is the minimal documented permission for a
future separately authorized complete version read, not permission to
create or broaden anything now. Deployment list pagination is documented
using page/per_page; all four deployment reads now request page 1 with one
item and reject missing, empty, or multiple deployments. This only changes
the isolated operator; no additional requests or broader access are needed.
No fallback, broadened token, optional field acceptance or new hosted test
has been authorized or attempted.

For blank inspection, the CLI also reports closed `cli.arguments`,
`cli.private_directory`, `cli.input_parse`, `cli.plan_pin`, `cli.run_pin`,
`cli.phase_pin`, `cli.provider_unclassified` or `cli.receipt_write`
categories for failures outside the typed provider stages, without exposing
paths or arguments. Final approval expiry is rechecked after the last read,
before a success receipt may be returned.
