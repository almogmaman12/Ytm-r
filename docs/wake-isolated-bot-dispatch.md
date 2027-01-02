# Isolated wake broker manual dispatch

This source-only path does not activate production wake, disable client heartbeats,
or grant provider authority. The existing isolated discovery operation stays
owner-native-read-only. The following three optional operations require fresh,
independent native owner approvals. The bot dispatcher cannot approve jobs,
access provider credentials or act outside its exact selected workflow.

1. Verify signed current main and successful real push-to-main Installation compatibility gate, never a manually triggered result for the same SHA. Checkout and setup actions are pinned to the already-reviewed full SHAs; before the sensitive step the checked-out HEAD must exactly match the workflow SHA and tracked files must be clean.
   Verify actual Cloudflare Free headroom, the exact isolated Worker that was
   discovered, blank/current versions and references, no routes/builds/cron,
   and the exact scoped token policy before any token is created.
2. For the selected target only, verify protected environment settings in
   GitHub's dashboard: required reviewer is the repository owner, prevent
   self-review ON, allow administrators to bypass OFF, selected branch main
   only, no other branch or tag. The target guard rechecks actual required
   reviewer, self-review, branch policy and environment ID via Actions-read API.
   GitHub REST does not document the admin-bypass toggle: absence is NOT proof
   that bypass is off. Independently read back the dashboard toggle before
   depositing secrets and again before genuine native review. A positive bypass
   value or inconsistent native record fails closed. Never use admin bypass.
3. Prepare canonical plan and exact SHA-256 digest, expiry epoch milliseconds
   (at most 20 minutes, no extension), expected source SHA, source-module
   SHA-256 pins and the disposable resource identifiers. Deposit only the
   necessary temporary protected environment secrets. Trigger the fixed
   wake-isolated-dispatch.yml on main with operation, source_sha, plan_digest,
   expires_at. The dispatcher has no provider secrets. It issues at most one
   workflow_dispatch POST and checks the native GitHub bot identity and run URL.
   If its response is ambiguous, inspect actual run list by exact digest; do
   not redispatch automatically. All target workflows check the exact input
   SHA, digest, expiry and bot actors before any provider request.
4. Review only the actual single native target deployment and exact generated
   approval comment, bound by the existing operators to immutable run ID, plan
   digest, source SHA, reviewer, expiry and expected environment. Once the
   job has finished or expired, revoke temporary token and remove every
   temporary secret; verify provider/dashboard readbacks. Never print secrets
   or unseal receipt in a public log. The upload workflow prints only the
   pre-existing authenticated AES-GCM sealed receipt and redacted status.
5. For deploy use only a single Worker-specific scoped Editor token in
   isolated-wake-upload, approved for this exact isolated resource; revoke
   immediately after upload/readback. The existing upload operator must prove
   the exact blank deployment/version and source module hashes before writing
   a version, then reverify the resulting version/namespace.
6. For readback/functional use a separate approved Worker-specific Content
   Read-Only token, not Editor, and the newly pinned deployed version,
   deployment and namespace. Each workflow invocation needs a separate
   canonical plan, exact environment and independent native review. The
   existing functional operation itself performs exact readback first, so a
   redundant standalone readback dispatch is not required. Its synthetic
   test bearer/op keys are independently generated; it uses a bounded
   synthetic broker test and cannot reach production. Both upload and
   functional runtime plans are bound to the original Worker qualification
   expiry; never extend or re-upload just to make the window longer. Prepare
   before minting credentials. If time cannot suffice, stop and clean up.
7. Worker removal and provider credential revocation/secret cleanup remain
   operator obligations and must be independently verified. Discovery,
   upload or functional alone does not prove production readiness or permit
   disconnecting the real device. No new provider or payable resource.

CI runs the new isolated dispatcher offline contract tests; they mock GitHub
only and do not call Cloudflare or activate the test Worker.
