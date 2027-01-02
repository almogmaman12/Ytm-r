# One isolated D1 application DB + separate authority DO (source candidate)

**Not qualified or authorized to deploy.** This is a separate candidate on
signed 444f0cc and the pending compatible native DO source from PR #7.
The three initial plan/default-closed/bundle tests passed. A subsequent
actual two-Worker local Workerd integration attempt was stopped by the
execution safety reviewer when Miniflare attempted default request.cf
metadata access to workers.cloudflare.com. No provider test was authorized
and no qualification result was obtained. The source was then corrected
to explicitly set shared top-level `cf:false` in multi-worker Miniflare
configuration, matching the installed v5 converter's documented shared
option; per-Worker cf:false alone was not propagated. Each Worker also
retains explicit outbound rejection, telemetry disabled, synthetic bindings.
Do not rerun without independent runtime-safety review and authorization.
No later source/test execution or hosted dispatch occurred.

## Why two Workers, only one D1

An application binding on the same Worker that defines the authority class
would also be present in its DO environment: the authority could not be
certified as having no app DB binding. Use two distinct disposable Worker
scripts, never the current scheduler or its bindings:

- `ytmr-d1-qualification-*`: one exact precreated D1 database binding
  `D1_SINGLE_APP`, one cross-script native SQLite DO namespace reference,
  two bounded native rate-limiter bindings, exact reviewed public and
  synthetic secret configuration. No other database/storage/service
  binding. Public fixed POST routes authenticate a short-lived synthetic
  bearer. No caller-supplied named operation, SQL, scope or payload.
- `ytmr-d1-authority-*`: the separately scoped SQLite DO namespace/class
  `SingleD1QualificationAuthority`, self namespace binding and native
  rate-limit bindings; **no D1 binding or app slot key configuration**.
  Its public Worker entry always denies; the app Worker can invoke only
  the exact pinned DO object. Native authority and opaque accepted journal
  use the existing NativeIndependentAuthority and native application-log
  implementations, not a second authority algorithm.

The application database is initialized once only if empty, with the
existing portable D1 18-table schema, exact existing native guard/receipt
schema and one fictional listening-settings row; exact authority seed
synthetically selects D1 while the other three owner resource identities
are fictional hashes, no provider connections or credentials. The fixed
one-operation named-batch receipt is for the existing DAL's
`setListeningSettings`, only top-level includeYoutube true→false on that
known synthetic row. No actual listening history, device, user or real room
data. The stored receipt is opaque native HMAC identity plus encrypted
result head verified with the existing native write-log slot contract.
The actual guarded D1 batch requires exact revision, app/generation/
activation identity, conditional row CAS and nonzero native change; the
immutable receipt is inserted in the same first-primary session.batch.
An independent DO storage marker is consumed once before any D1 dispatch,
with bounded separate seed/materialize/readback phase markers. A lost or
unknown response is not retried; only a fresh exact native receipt and
canonical full synthetic checkpoint readback may establish commit.

The hosted runner source closes the accepted intent with the exact
cryptographically verified native result, requests once an actual
independent DO abort after persistent marker, and checks same object ID,
changed constructor boot and unchanged durable heads before another D1
readback. This is not a real Render process restart or hosted full relay
entrypoint. It leaves productionEligible/applicationAck false. The existing
18/68/9 acceptance inventory is used to expose the gap explicitly: 18
synthetic schema tables, one fixed narrow named effect, no actual nine-
service HTTP/WS entrypoint coverage and no complete 68-method or 41-write
journal certification. Remaining 67 named methods and real entrypoint,
independent production ownership, custody and transfer/restart proofs are
separate work.

## Authorization and provisioning prerequisites (not executed)

Require independent source/Workerd review and actual safe offline
integration pass; no provider test until that evidence. Review the two
artifact SHA256 hashes from the exact signed current-main commit, actual
compatibility gate passing for that SHA, account/complete exclusion
inventory, quota receipt and resource IDs. Account Free allowance shown on
Jan 2 is not a fresh reservation for this future run. Require current
verified D1 and DO headroom before provisioning and before dispatch; no
upgrade or billing change. No provider calls on current production or any
other DB. Separately approve exactly one new empty D1 plus two disposable
Workers, one new SQLite DO namespace/object, and two exact native rate-
limit namespace IDs. Use existing owner dashboard for exact creation and
cleanup; no account-wide admin or D1 SQL token in CI. Individual Worker
Editor scoped solely to each new existing Worker can attach a precreated
D1/DO binding; verify exact reviewed binding UUID/namespace/class/script
and exclude every preexisting DB and Worker. Editor could otherwise bind
unrelated data: never give unreviewed code or a generic uploader this
credential. Authority version must have no D1 binding at all. No
production keys or routes/cron/previews/logs/extra resources.

An independent operator must first determine the actual DO namespace and
object ID (empty authority-only discovery deployment or supported owner
provider readback), then use the deterministic
`buildSingleD1SyntheticRecipe` and exact reviewed artifacts. It takes only
new fictional keys supplied under separate authorization, observed
resource identities, exact signed source and measured quotas. It returns
canonical static plan, one exact synthetic five-entry authority seed,
baseline, distinct app/authority variables/secrets, and scoped signer
recipe. It does not deploy or generate credentials automatically. The
object discovery/provisioning artifact and provider-specific version
metadata shape remain to be independently reviewed and exercised before
actual dispatch; do not guess IDs or bypass missing metadata.
Keep K and all bearer/private keys in temporary protected configuration;
never in source, logs, action inputs, artifacts or user-facing results.
Static plan has fictional identifiers and commitments only.

The protected functional job accepts only the independently approved
`SINGLE_D1_OPERATOR_PLAN` canonical SHA256:
version/sourceSha/recipePlanDigest/exact recipeInput/account/namespaceId/
app and authority workerId/versionId/deploymentId/referencesDigest/
artifactDigests/quotaReceiptDigest/inventoryDigest/reviewNonce/reviewerId/
environmentId/localCrossScriptReviewDigest. The latter must refer to the
independently verified local runtime result, NOT the initial pure/bundle
tests or the denied run. Recipe plan expiry is at most four minutes to
remain within the existing signed grant; insufficient time, stale proof or
ambiguous provider result is a stop, not renewal/retry. All exact source,
plan and resource metadata must remain pinned through cleanup. Fresh
synthetic context has separate one-shot evidence, not reused Jan 1 approval.

Use a new protected GitHub environment
`isolated-single-d1-functional`, exact owner reviewer, prevent-self-review
enabled, admin bypass disabled, main only. The owner manually initiates the
fixed dispatcher once with exact current signed source SHA and approved
operator plan digest. Reviewed inherited bot-dispatch logic checks signed
main, green Compatibility gate, no existing/current duplicate, one
repo-scoped Actions-write POST, then exact bot run ID/event/actor. The bot
functional job requires native owner review with exact comment derived by
`validateSingleD1HostedOperatorPlan` and verified native review history;
it does not approve itself. Do not use admin bypass or an alternative
identity. Functional job has contents/actions read only; exactly two
short-lived Individual Workers Content Read-Only tokens, one for each
Worker. No editor, direct D1 SQL or account-wide token in this job.

Runner independently verifies GitHub approval/current signed source and
rebuilds both immutable bundles; reads exact active metadata before/after
(D1 app DB UUID, DO namespace/authority script/sole native class, exact
version bytes/100% deployment, no unexpected bindings/routes/cron/preview/
logs). Unconfirmed metadata, rate-limit ID allocation, namespace identity,
approval or expiry is a blocker. The source-only runner never provisions
or deletes provider resources. It returns only redacted narrow evidence,
requires separate exact cleanup and fresh quota readback. It never claims
full hosted certification. Functional success would be a milestone only.

Cleanup explicitly pin and remove only the exact test D1, authority DO
namespace, both new Workers, temporary scoped tokens and protected
environment secrets; verify final inventory preserves original DBs and
Workers. Unknown response or cleanup failure remains incomplete; do not
retry or reuse old approval. This proposal replaces the previous failed
three-D1 grouped attempt; do not rerun that experiment.

## Historical provisioning v2 readiness (superseded by v3 below; source-only)
The operator binds the complete approved canonical target tuple, including the opaque IDs of both blank Workers, both immutable blank versions and exact blank module SHA256s, the one designated D1 UUID plus excluded D1 UUIDs, and the independent reviewer/environment. Both setup and functional admission independently recompute the target pin; neither accepts an arbitrary target merely carrying a correct-looking digest. The checked-in target pin stays null. A future separately signed, independently reviewed source update must pin an actually authorized disposable tuple. Actual Worker and D1 inventory are not accessible through this source checkpoint.

The fixed setup plan preselects `activeIssuedAt` (at least five minutes beyond setup admission) and a four-minute active interval, under the original maximum twenty-minute token/qualification window. It validates the recipe at its planned start solely to construct immutable synthetic artifacts, not to grant current authority. Actual functional admission uses real wall clock, denies before start and with less than two minutes left, and enforces a maximum two-minute functional request span without retry or clock rollback. Setup must finish all readbacks before that start; no late extension, reissued grant or deferred provider write. The operator starts the protected functional workflow only with enough time for native approval and execution. If real queue/approval timing cannot satisfy this interval, stop and clean up; redesign must preserve short grant expiry rather than claim success. Setup's four per-Worker scoped credentials expire by the same original bound; setup revocation does not affect functional readers.

Provider schema review: [Get Worker](https://developers.cloudflare.com/api/workers/methods/get/) describes `references.durable_objects` as incoming consumers, each with namespace ID/name and consuming Worker ID/name. The app must have no incoming references; the authority must have exactly the known app consumer after cross-script binding. Class name and script name are proved separately from exact Worker version binding metadata. An extra, absent or unconfirmed consumer stops the test. [Create Worker Version](https://developers.cloudflare.com/api/workers/versions/methods/create/) documents `database_id` as the required D1 binding identity; the deprecated `id` alias is not used for upload. Readback accepts the documented ID representation only if all present identities equal the pinned D1 UUID. Exact authority-only version forbids D1. Provider schema documentation is not a hosted test; actual scoped readbacks and permission behavior remain to be proved. No account-wide SQL or mutation token.

Counters: setup has at most 35 fixed Cloudflare metadata GETs, nine mutations (two isolated config changes, one authority initial direct PUT, three modern version uploads and three activations), one discovery request and at most three minutes of operator API activity. These are separate from functional metadata GETs (16), Worker calls (32), time cap (120s), and strict native private reservations. Entire setup and functional stages have distinct native protected approvals, signed current main, push-event Compatibility gate enforced in dispatchers, one-shot workflow admission and clean checkout before secrets. Always archive only encrypted exact cleanup/functional-plan metadata with source/run/target-bound AAD. Do not retry an ambiguous upload or expand resource permissions.

**Verified offline:** targeted pure controller tests now exercise a complete two-Worker mocked setup, exact version/metadata readback and authenticated discovery handoff, no retry after ambiguous upload, wrong D1 readback rejection, unrelated inbound consumer rejection, target pin substitution and time denial. These tests use in-memory mock responses and build only local artifacts: no SQL, Workerd, provider API or credentials; the temporary test-only source pin is synthetic and never changes the checked-in null pin. Original narrow one-operation fixture remains unchanged, with its prior independent native local runtime test only.

**Still stop before hosted:** historical rate namespace exclusivity is not currently established; the strict old flag must not be set just because numeric IDs differ. A separately reviewed D1-specific private per-key counter wrapper, applying the proven DO isolation contract without modifying native modules, or actual verified safe exclusivity is required before authorization. The already reviewed DO private-rate trial is a prerequisite for this approach. Actual exact provider metadata and cross-script binding permissions, real environment policy/queue timing, current Free quotas, exact disposable target creation approval, cleanup readback and new signed target pin remain outstanding. Do not request new resources on this source checkpoint alone. No hosted qualification, production routing/ACK, all-68-operation or nine-service claim.


## Source-only hosted controller v3: private rate keys and initial deployed migration
The previously tested narrow native fixture core, original Worker entrypoints, recipe and local cross-script runtime test are byte-identical. The new hosted-only app/authority wrapper has an extra independent synthetic 32-byte CSPRNG secret SINGLE_D1_RATE_ROOT. It validates exact fixture binding names plus the one root and exact native plan digest, strips the root before passing the original environment shape, and wraps both rate-limit bindings. No raw/admin/native/requester-supplied key is forwarded: the exact pinned expected admin, authority and app key shapes are checked before deriving the per-qualification/per-channel HMAC-SHA256 counter key. The provider documents account/namespace/location/exact-key counters and per-binding rate settings. Numeric IDs from the test domain must be distinct within the test; historical numeric namespace exclusivity is NOT asserted. Private 256-bit root, qualification ID, domain and channel establish cryptographic key separation rather than low-entropy numeric namespace collision probability. Setup v3 and functional v3 reject old boolean plans and require a strict versioned hash-only proof. All original hard request, byte, row, time, budget and native private admission caps are unchanged. The original direct runtime test does not establish this new wrapper; a separate reviewed local cross-script wrapper qualification with zero outbound, then actual hosted scoped proof, remains required before requesting new resource creation.

Both active Worker versions contain exact reviewed hosted-wrapper artifacts, same root secret binding and no application database on authority. The authority wrapper emits only hash-only counter commitments on authenticated observe-do; the app wrapper independently recomputes and compares those values before forwarding the response. Functional runner reproduces plan-bound proof, checks exact module and binding readback, then proves actual app/authority commitment agreement after synthetic DO seed and BEFORE any D1 mutation; repeats on restart observations. The native D1 fixture paths, receipt semantics, write grant and no application ACK remain unchanged. No raw key export, fallback or extra provider access. Actual scope/permission, storage and financial quotas remain independently verified before any trial.

Initial authority SQLite DO migration now uses exactly one documented scoped Individual Workers Editor direct multipart script PUT (approved fixed class SingleD1QualificationAuthority, one new_tag, one new_sqlite_classes, no inherit, transfers, deletion or additional resources), which applies code and migration with deployment. This resolves the known modern undeployed-version migration dependency. Its separately scoped authority Reader verifies the distinct active version and 100% deployment, exact module, no D1 binding, migration tag and namespace before app discovery upload. New v3 target pin includes both Worker IDs, exact active blank versions/deployments, exact independently observed blank module name/length/SHA, exact D1 UUID and excluded IDs. Both active blank source hashes and binding metadata are independently reread using respective scoped Readers, after authenticated native review of the exact signed target, before first mutation. The same reviewed blank-source helper accepts the shortest immutable modern proof; an explicitly omitted field in a successful response alone permits exact include/modules, latest-before/settings/latest-after and active-deployment bracket, with at most one exact single-module legacy multipart read when successful immutable responses omit modules. HTTP/API errors, contradictory or malformed present fields, changed identity, or unexpected assets/containers/routes/reference/namespace stops; no raw source in logs. The signed source target still requires prior independently observed exact original blank source from both Readers before arming; a new separately approved protected Reader discovery may be needed if dashboard cannot establish those immutable bytes. All subsequent operations preserve existing two-Worker/one-D1/one-DO exact scope. The app version uses database_id (not deprecated id), and the authority is public-route disabled throughout. Version readbacks verify any env mirror exactly equals the authoritative bindings list by name/payload without secret values. Setup cap is <=35 metadata GETs, exactly 23 for complete immutable metadata, and maximum 35 only for both 7-GET bracketed legacy source proofs: each blank has 3 fixed Worker/deployment/schedule reads + up to 7 source reads, plus 15 existing post-blank metadata GETs. No retry or extra enumeration; runtime and DO request quotas unchanged. At most nine mutations (two isolated config PATCH, one authority direct PUT, three modern version uploads plus three activations) and one authenticated object discovery; no blind replay, no provider SQL, no broader token. Functional cap stays 16 metadata GETs, 32 Worker calls and 120 seconds. One-shot ambiguous upload stops without retry or fallback.

References: [Cloudflare direct multipart migration](https://developers.cloudflare.com/workers/platform/infrastructure-as-code/#rest-api-migrations-object-shape), [scoped Worker Editor upload](https://developers.cloudflare.com/api/workers/legacy/scripts/methods/update/), [version env mirror/readback](https://developers.cloudflare.com/api/workers/versions/methods/get/), [per-key rate limit API](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/). No actual provider call, SQL, resource, credentials or activation from this source. The target pin remains intentionally disarmed. The source correction is not a completed hosted DO/D1 case: wait for actual independent DO proof, exact new isolated scope approval/read-only source and quota observations, verified wrapper local runtime and permission readback, signed current-main and independent native approvals.
