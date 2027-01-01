# One-shot isolated wake Worker readback

This separate manual GitHub workflow neither creates, activates, uses, nor
deletes a Worker. It performs only an exact authorized native GitHub review GET,
followed by at most seven sequential Cloudflare GET requests (Worker, latest
100% deployment, pinned version including modules, schedules, then Worker,
deployment and schedules again). There is no default provider transport from
the module and no exported mutable "already approved" input. It never sends
the broker bearer, private keys, real user/PC credentials, application data or
commands. Logs are one sanitized status; response bodies are bounded and not
printed or saved. Unknown response schema, missing physical namespace ID,
version drift, failure, redirect, expiry, time rollback or extra bindings/Cron
fail closed, not retry. Readback cannot establish future continuity, independently
enumerate all zone routes, prove token scope from its opaque value, or claim
hosted functional wake/sleep certification.

## Exact protected review setup (operator only, separately authorized)

1. Inspect actual existing Free-plan quota/account identity and isolate one
   disposable Worker/namespace. No zone/custom routes, Cron, preview URLs,
   Builds/CI integration, logging/tail consumers or other bindings. Only the
   temporary workers.dev endpoint is allowed. Use owner-authorized creation of a
   blank disposable Worker and individual scoped Editor for its isolated
   qualification deployment. Never deploy this workflow to a production script.
   Provision the isolated artifact and finite fictional configuration under
   its separately approved isolated scope; capture exact Worker name/id,
   namespace id, version and deployment ids, account/subdomain, module byte
   hashes, and non-secret public pin config. Independently verify no external
   bindings/references/routes/Builds; no live credentials/PC or application data.
2. Create a temporary GitHub environment named exactly
   `isolated-wake-version-readback` (main branch only, mandatory trusted reviewer,
   prevent self-review, disable administrative bypass). Independently inspect
   the environment rules and unique environment/reviewer numeric ids. Place
   only this isolated Worker's **Individual Workers Content Read-Only** token
   in environment secret `YTMR_WAKE_VERSION_READ_TOKEN`, with short expiry.
   This role can read version content and schedules; it cannot deploy.
3. Prepare exact plan JSON and canonicalize it with
   `canonicalWakeReviewPlan(plan)` from the operator module. Put this canonical
   string in the protected environment secret `YTMR_WAKE_VERSION_READ_PLAN`.
   Plan format is `ytmr-wake-version-readback-v1`. See `fields` in the module
   and the synthetic example in its test for every required field. Set all
   independently verified boolean fields true only after actual evidence;
   pin exact main commit SHA, plan issue/expiry with <=20-minute window,
   same broker expiry, fresh 32-byte hex review nonce, exact role/public keys
   and synthetic IDs. Modules are an exact list of names+SHA-256 of the
   individually reviewed upload bytes, including the designated main module.
   Use a reviewed deterministic local dry-run bundle, or exact reviewed
   unbundled upload modules; don't derive "expected" hashes from later hosted
   output. The operator refuses plaintext representations of the three secret
   bindings or unexpected resources. No private key or operator bearer belongs
   in the plan, GitHub approval text, logs or source.
4. Dispatch the manual workflow ONLY on main after the environment is proven
   protected. Observe the exact pending run ID/attempt 1/commit/ref/workflow.
   Locally calculate the one exact public review comment with
   `makeWakeVersionReviewComment({staticPlan,env})`, using those observed
   GitHub environment values (`GITHUB_REPOSITORY`, `GITHUB_WORKFLOW_REF`,
   `GITHUB_EVENT_NAME`, `GITHUB_REF`, `GITHUB_RUN_ATTEMPT`, `GITHUB_SHA`,
   `GITHUB_RUN_ID`). Approve only this queued isolate readback with that exact
   comment. The official GitHub approval record is fetched and authenticated
   within the readback process before any Cloudflare token use. The comment
   alone is not a credential. Re-runs are prohibited. Missing/mismatched/rejected
   review grants no provider access. Review and scoped token expiry interrupt
   the readback rather than authorize additional requests.
5. If readback succeeds, report exact artifact/config/active deployment/Cron
   verification only. For a functional hosted trial, separately confirm the
   approved bounded scope, actual available shared quota, synthetic keys and
   runtime bearer using the existing isolated Worker checklist. Use <=80
   operator-side operations with no loops or ambiguous mutation retries,
   <=20 minutes, and no real PC/phone connection. Deliver a signed notice
   after 35-60 seconds idle on the same socket; this proves idle functional
   delivery, not actual constructor rehydration absent independent provider
   telemetry. Close socket/revoke/disable after test, destroy only verified
   disposable namespace/Worker and revoke all temporary credentials. If
   uncertain, stop traffic and verify exact resource identities before
   cleanup; expiry alone does not delete storage. Remove the temporary
   GitHub secrets/environment when the owner-authorized job finishes.

Official API references:
- https://developers.cloudflare.com/workers/authorization/workers/
- https://developers.cloudflare.com/api/workers/versions/methods/get/
- https://developers.cloudflare.com/api/workers/methods/get/
- https://developers.cloudflare.com/api/workers/scripts/schedules/methods/get/
- https://developers.cloudflare.com/durable-objects/platform/pricing/
