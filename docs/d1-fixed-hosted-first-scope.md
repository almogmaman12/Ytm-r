# First fixed hosted D1 verification scope (not production eligible)

This is a separate versioned Worker executable, not a new production route or
the old named-operation fixture. The exact artifact generator uses the
existing native D1 SQLite V3 execution and the existing synthetic authority
setup. The new control schema is different and MUST NOT be installed on the
old disposable databases, existing production D1 or another provider.

The first bounded baseline scope covers four named methods in two groups:
importDevices/listDevices and insertDevice/readHostDevices. All arguments,
method order and semantic checks are compiled-in synthetic constants. Other
named operations, arguments, generic SQL, custom routes, Cron and journal
operations are not accepted. Eight explicit ordered phases include
standby inspection, seal check, activation, active-schema check, both groups,
freeze and final inspection. The existing separately reviewed synthetic
authority activation between phases 2 and 3 remains necessary, and is not a
new writable authority route.

The normal baseline reserves exactly eight attempted requests, 32 native batches per attempt, 256 native
batch units total, at least nine seconds between admissions and a ten-second
native time limit per request. The compiled plan checks a conservative minimum
158-second scope for eight worst-case request durations, seven spacings and a
15-second safety margin. This bound does NOT include setup, provider metadata,
separate synthetic authority activation, CI checkout/dependencies, quota
measurement, independent review or cleanup. Before deploying or invoking the
actual Worker, the operator must independently reserve these additional times
and current provider resource usage. An authenticated rejected or replayed request can consume one native control batch without incrementing the eight-admission counter; every attempted request, including errors, requires an independent reservation. The normal baseline must never include replay/fault attempts; separately authorize and reserve each extra rejected/fault request. The local runtime test explicitly exercises one extra independently isolated local replay, not a ninth admitted phase or an authorized remote baseline attempt.

A request timeout/AbortSignal ends admission or acceptance; it cannot cancel a native D1 operation that is already in flight. An uncertain disposable scope must be quarantined until independent provider quiescence and safe cleanup are verified. Reserve worst-case costs before every attempt, even when its HTTP result is rejected or times out.

The five-minute old operator workflow and
old approvals do not authorize this protocol.

Each new phase must have its own native GitHub approval and exact artifact,
plan, predecessor, deployment and quota receipt pins. The client accepts only
the existing three temporary database identities and explicitly excluded
production IDs, fixed isolated HTTPS Worker URL and proof of exact artifact,
no unrelated bindings, routes or Cron. The real fresh quota receipt must
include exact per-phase reserve, observed time, remaining row-read,
row-write and storage capacities with a tenfold reserve margin and 32 native
units. It rechecks scope after durable one-shot claim. The driver does not
issue any management request by itself, and its callbacks require an
independently reviewed operator implementation. It must not be run with
caller-asserted evidence or a reused old-grant token. The existing manual-only
GitHub workflow is not wired to this artifact.

Native D1 atomically admits each phase with its unique nonce, expected
predecessor, exact next ordinal and pending claim via the control binding.
Every application operation retains the native schema/generation assertions,
authority read and native write fencing in the existing adapter. The final
phase receipt is durably committed in a separate control transaction. Unknown
application/receipt outcomes leave the phase pending and no later phase can be
admitted; a response lost after completion leaves the control receipt but no
client confirmation. Never retry or advance on either uncertain outcome.
Dispose/quarantine the exact isolated scope; this is not an application ACK
or cross-provider write-journal guarantee.

The test builds the actual generated artifact and runs it against real local
Workerd D1 bindings, with persistent SQLite-backed Miniflare storage, exact
three-database setup, actual HMAC phase driver, all eight phases, real wall
time admission spacing, external synthetic authority CAS, a Worker restart,
durable nonce rejection and native final freeze/readback. This is local
Workerd verification of the hosted executable, NOT an actual Cloudflare
hosted invocation, quota measurement or all-68 named-method certification.

Before any remote experiment: fresh explicit authorization to create,
configure, inspect and delete the three specifically isolated D1 databases
and one Worker; independently verify the actual account's free-plan headroom,
excluded production identities, route/trigger/binding isolation; short-lived
Worker-specific Editor for deployment and Content Read-Only for exact version
readback, plus a fresh HMAC. No account-wide write token. Pin the compiled
artifact, plan, setup and activation digests, authorize exact attempts in
native GitHub protected environment, and independently verify post-run
cleanup/credential revocation. Full all-68 baseline grouping and separate
fault plan require further design, review, explicit bounded authorizations
and actual hosted tests. Do not treat this first four-method baseline as
promotion authority or production compatibility.

## Separate native operator integration (manual-only, disabled by default)

The versioned workflow `.github/workflows/d1-fixed-hosted-first-operator.yml`
uses a **new** protected GitHub environment `isolated-d1-fixed-first-v2`.
It is not the old `isolated-d1-v3-temporary` environment, has no schedule or
push trigger, and no credentials are provided by this change. Do not create
or enable the environment or dispatch the workflow until a fresh explicit
disposable scope is reviewed. Use required independent reviewer and disable
admin bypass; never use a repository-wide secret or broad Cloudflare token.

1. Independently observe actual Cloudflare free-plan metrics, entire protected
   production/existing resource inventory, and the three fresh disposable
   IDs and one blank disposable Worker. Authorize exact creation/setup/cleanup.
   Generate the bounded artifact and local setup files via
   `makeFixedFirstDashboardFiles({draft})` with the explicit isolated draft,
   scope generation, namespace, window, independent review digest, three
   database IDs and excluded IDs. The output is preparation-only, not
   authorization. Apply only its exact role SQL to the three independently
   authorized empty isolated databases; verify schema/IDs/empty state and
   pin setup, inventory, free-plan and route evidence digests. Do not apply
   the separately emitted activation file yet. Its exact independently
   reviewed CAS is for AFTER phase 2 only. No generic or production SQL endpoint.
2. Before each workflow dispatch, store a canonical static approval under the
   new environment using `canonicalReviewAuthorization`. The new profile
   requires fixedFirstVersion=2, artifact and scope plan digests, review
   digest, namespace/generation, exact time window, independently verified
   environment/routing/sole-writer/setup evidence, exact Worker and three
   D1 IDs, excluded IDs, native review nonce, SHA/action/expiry. Compute
   `makeFixedFirstReviewComment` for the exact queued run. The selected
   independent reviewer must approve that exact environment/run/comment;
   the operator independently reads GitHub's actual reviews API (Actions
   read) and rejects old workflows, old approval/token names, reruns,
   different IDs/comments, bypass, expiry, and malformed evidence. A new
   review is required for every actual attempt, including rejected requests.
3. `inspect-blank`: only `YTMR_FIXED_FIRST_READ_TOKEN` (short-lived
   Individual Workers Content Read-Only for the exact disposable Worker),
   plus `YTMR_FIXED_FIRST_APPROVAL`, no HMAC or Editor token. Verify blank
   deployment and zero bindings, fresh Worker settings, no Cron via the
   official GET schedules endpoint, exact 100% deployment/version and
   independent dashboard zone route evidence. The approval pins the
   independently observed account/worker/DB identities and setup evidence.
4. `upload`: explicit separate fresh review pins the inspected blank
   deployment/version, actual provider headroom, and a separate short-lived
   `YTMR_FIXED_FIRST_EDITOR_TOKEN` scoped only to this Worker. Give the new
   scoped random `YTMR_FIXED_FIRST_HMAC` only to this step/phase steps, never
   put it in source, receipts, approval text or logs. Read via Content
   Read-Only, durably claim this exact attempt, recheck metadata/Cron/deployment,
   then issue exactly one multipart PUT (one fixed JS module, seven exact
   plain bindings including D1_V3_FIXED_GROUP_PLAN, three exact D1 IDs,
   and one scoped secret). No route/trigger mutation, generic upload or
   creation/deletion API. Immediately read back the deployed immutable
   version via the read-only token, including exact module bytes and all
   binding values/IDs. No retry, fallback or poll if ambiguous. Revoke Editor
   after independently confirmed upload.
5. `verify`: fresh independently reviewed Content Read-Only readback of
   the exact expected deployment. `phase-0`…`phase-7`: each is a fresh
   one-attempt review bound to precise previous authenticated receipt digest,
   expected deployment and exact current real provider quota receipt. No
   Editor token. Worker checks native durable nonce + phase claim chain;
   client checks exact signed result. After phase 2, the separately
   authorized exact synthetic authority CAS must be independently executed
   and its actual readback confirmed; phases 3+ require that exact activation
   evidence digest. Run within original review/time window, never extend an
   existing scope; failure/expiry/unknown outcome means quarantine it.
6. After successful phase 7, independently clean up exact disposable IDs,
   revoke scoped tokens and remove protected environment secrets. Do not
   retry a failed scope merely by dispatching a new GitHub run. Each run
   is single-attempt; runner-local claim files are not durable cross-run
   authority, but exact run-bound native review and native Worker phase
   CAS prevent replaying an existing grant or application effects. Failed
   HTTP responses may spend provider resources, so each fresh reviewed
   attempt must independently reserve actual worst-case resource costs.
   If provider work is in flight after timeout, quarantine until actual
   provider quiescence, then verify cleanup.

The new operator's GET/PUT protocol tests use synthetic responses, never
Cloudflare. Actual native phase transport remains covered separately by the
real Workerd runtime test. Neither tests nor preparation scripts are hosted
provider certification. This is only the first four-method baseline, with
all 68 operations and separate fault suite still requiring review and
actual hosted execution.

Provider-stage APIs require the exact immutable native-review verifier result
as an in-process capability. Copying or constructing its fields does not
confer access; readback, upload, artifact regeneration and phase invocation
all reject unbranded input before provider callbacks. The production CLI
supplies the official GitHub GET transport (test code supplies mocked review
responses only). Fresh quota timing is checked again after potentially long
metadata reads and one-shot claim, and immediately before actual fetch/PUT;
stale, future or rolling-back clocks fail without provider dispatch. A
successfully consumed claim is not retried even if this final check denies
dispatch.
