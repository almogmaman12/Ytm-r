# Isolated Wake hosted signed-readback compatibility

Source-only narrow correction before a separately authorized hosted trial.
The fixed owner dispatcher verifies the current exact signed main commit via
GitHub Git Data `GET /repos/{owner}/{repo}/git/commits/{sha}`, which gives the
commit SHA and top-level signature verification without large per-file
patch payloads. The previous general commit endpoint could include arbitrarily
large patches. Exact verified=true/reason=valid, current main ref, real
successful main-push Compatibility gate, single bot target, genuine protected
independent owner approval, the original 512KiB response and 8-request cap,
and no retry after uncertain dispatch are unchanged.

Read-only post-upload/functional version readback is aligned with the
already-reviewed initial direct publisher: Cloudflare's official GET version
response omits `compatibility_flags` when zero. An absent field or exact []
is permitted, not null or nonempty. Any present `env` map must exactly and
canonically mirror the verified `bindings` payload with the binding name
removed, no unknown names, values or secret text. A missing nonempty
bindings list or module bytes is *not* accepted as proof. An omitted or
malformed physical namespace ID, asset/container/model contradiction,
positive success envelope with malformed/nonempty errors, or wrong response
origin denies. The exact reviewed module hashes, migration tag, all bindings,
100% active immutable deployment, zero cron and repeated Worker/deployment
readback are unchanged. No additional provider request or relaxed cap.

## Hosted trial only with fresh separately approved scope and signed CI

Previously, the old version-create route with deploy=false plus first SQLite
migration had an unconfirmed upload. The existing corrected direct one-shot
legacy script PUT uses the documented migration upload route. It does not
create a new Worker. Source has never passed a real hosted upload/functional
trial after this correction. No token or provider resource was changed in
this source audit.

1. Independently verify the exact previously approved disposable blank
   Worker via the official dashboard, exact immutable Worker identity and
   pre-existing deployment, Free plan/headroom, no routes/builds/tails/
   external references, no change to any production resource, exact protected
   environment rules. Use only the same audited hash-pinned target. Current
   main must be the exact signed source with green ordinary Compatibility
   push gate. Freeze source during the trial. No actual request before fresh
   owner trial approval and exact operational readiness.
2. Prepare all ephemeral synthetic P-256 owner/passkey/device/issuer/broker
   key objects, fixed public test variables, module hashes and canonical
   private plan construction before minting. Private keys/tokens are never
   printed, put in source/logs/artifacts or sent outside approved protected
   fields. Bind one common hard expiry (at most 20 minutes), no extension.
3. One Worker-scoped **Content Read-only** credential for the exact blank
   Worker, no broader account scope. Owner native read-only discovery on
   `wake-isolated-deploy.yml` / `isolated-wake-discovery`; owner-native-read-only
   existing explicit exception, standard review and admin bypass off. Exact
   native review comment is generated from the canonical plan and actual run
   ID/attempt. The only three temporary discovery secrets are
   YTMR_WAKE_HOST_PLAN, YTMR_WAKE_SCOPED_CLOUD_TOKEN and YTMR_WAKE_RECEIPT_KEY.
   The current bounded Reader proves exact original active/latest source
   bytes (immutable or documented bracketed fallback) and seals receipt.
   Explicitly review the decrypted source as inert, exact immutable IDs and
   artifact SHA256 independently in private memory. No plaintext from
   decrypted proof in logs or public artifacts. Clear discovery env secrets,
   retain only authorized Reader privately within its original expiry.
4. Only after actual discovery proof, one Worker-scoped **Editor** credential
   within the same hard window. Exact canonical upload plan binds native
   discovery run/attempt, encrypted receipt and artifact digest,
   independently reviewed actual blank module digest, exact Worker/version/
   deployment, exact source SHA and fixed synthetic module/binding digests.
   Existing owner CLI invokes only `wake-isolated-dispatch.yml` operation
   deploy, never direct target or redispatch after ambiguity. Authenticate
   exactly one bot target on `isolated-wake-upload`, native independent owner
   review with prevent self review and admin bypass off. Upload uses the
   scoped Editor for one legacy initial PUT only; Reader handles all pre/post
   GET. Exact plan/receipt key/Reader/Editor and three synthetic secret
   values in its protected environment only. Revoke Editor immediately
   after the single upload readback; remove upload secrets. Any ambiguous
   result stops; no repeat upload. Independently read exact deployed version/
   namespace and ensure the prior blank remained unchanged if no mutation.
5. The planned functional run uses the still-valid original scoped Reader,
   no Editor, exact verified uploaded version/namespace/Worker and
   unchanged source SHA. The dispatcher operation functional creates only
   one exact bot run in `isolated-wake-functional`, independently reviewed
   by the owner through the actual native approval UI. No extra readback run
   is necessary because the functional runner first verifies the exact
   version using seven scoped provider GETs and native review. Deposit only
   YTMR_WAKE_VERSION_READ_PLAN, YTMR_WAKE_VERSION_READ_TOKEN,
   YTMR_WAKE_TEST_BEARER, YTMR_WAKE_SYNTHETIC_OWNER_PRIVATE,
   YTMR_WAKE_SYNTHETIC_PASSKEY_PRIVATE and YTMR_WAKE_SYNTHETIC_DEVICE_PRIVATE
   in that protected env. The existing runner requires at least 150 seconds
   remaining at functional entry, runs fictional owner/possession/replay/
   45-second same-socket idle/notice/revocation checks, and never touches a
   real device/relay. No prod or PC changes. Native runner timeout and exact
   shared expiry remain in force. If timing cannot fit, stop and clean.
6. Revoke the Reader and remove all exact temporary protected secrets at
   successful completion, failure or expiry, no extra credential. Verify
   exact cleanup through official owner dashboard and retain redacted
   authenticated evidence. The functional /revoke marks synthetic consent
   and grant revoked, not physical namespace/table removal. A successful
   initial PUT creates a single disposable namespace and installed version.
   Unless separately and explicitly approved to dispose of the exact already
   disposable Worker after actual verified mutation, preserve that original
   resource; do not presume that rollback to the earlier blank version
   removes a migration-created namespace. A separately authorized safe
   deletion would require identity, only test-created namespace, no external
   references, no production resources, and ordinary non-forced deletion
   then exact absence of the Worker and namespace. Never delete the original
   blank if mutation did not happen; do not force deletion or create a
   replacement. Unknown resource/readback remains blocked for review.

An actual hosted same-socket idle notice is not proof that Render slept or
a real Companion/extension woke. Current functional output explicitly marks
hostedHibernationConstructorVerified=false and productionEligible=false.
Preserve production heartbeat/update/active-session safeguards until actual
independent enrollment and physical safe transition are qualified.

Primary specifications:
- https://docs.github.com/en/rest/git/commits
- https://docs.github.com/en/rest/actions/workflows
- https://developers.cloudflare.com/api/workers/versions/methods/get/
- https://developers.cloudflare.com/api/workers/legacy/scripts/methods/update/
- https://developers.cloudflare.com/api/workers/methods/delete/

Three newly targeted synthetic regression groups passed; unchanged existing
mocks were not rerun as hosted evidence. No real hosted call, resource, token,
data, deployment or production behavior was changed.
