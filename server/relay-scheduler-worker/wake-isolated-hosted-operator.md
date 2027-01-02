# Actual one-shot hosted wake qualification: discovery, deployment and functional trial

Use only after explicit isolated owner approval. No automatic workflows, no
production Worker, D1/KV/R2 resource or real PC/phone; no new paid plan. One
disposable account-existing Worker and one SQLite DO class, no custom/zone
routes, Cron, previews, Builds or external resource bindings. The only temporary
network address is an unadvertised workers.dev endpoint, exact origin pinned by
all requests. Verify current Free-plan actual shared Worker + DO headroom first
and preserve production reserves (published DO daily limits 100k requests,
13k GB-s, 5M SQLite reads, 100k writes; account SQL storage 5GB; reset 00:00 UTC).
Unknown or inadequate headroom means stop. The operator bounds its own calls;
it cannot prevent unrelated public Worker ingress from consuming Worker quota.

## 1. Discover exact immutable identity (read only)

Use only the existing explicitly approved blank Worker with the unique name
`ytmr-wake-qualification-...` pinned to the reviewed isolated resource. Do not
create another Worker as part of this operator. Confirm exact account and workers.dev
subdomain, no external bindings, Cron/routes/previews/Builds, and disabled
observability/logpush/tail consumers. A new Worker requires product-level
Admin; don't grant an account-wide Admin or Editor token to the operator. Instead,
create a short-lived **Individual Workers Content Read-Only** token for ONLY the
verified disposable Worker. This phase can discover the full immutable Worker
ID from the exact approved name even where the dashboard abbreviates version IDs.

Create a **new** protected GitHub environment `isolated-wake-discovery`: main
branch only, required genuine owner reviewer, disable administrative bypass.
This deliberately narrow read-only discovery policy permits native approval by
the same verified repository owner who dispatched the run, where platform
configuration allows it. It is not independent human approval: user explicitly
authorized the isolated read-only scope and another specialist reviewed code.
Do not remove or bypass any existing environment's prevent-self-review rule.
If that existing protection applies, this same-actor discovery profile must not
be used. Inspect exact environment/reviewer/dispatch actor IDs independently
and create its environment secrets:

- `YTMR_WAKE_SCOPED_CLOUD_TOKEN`: the individual read-only Cloudflare token.
- `YTMR_WAKE_RECEIPT_KEY`: random 32-byte lowercase hex AES key, retain securely.
- `YTMR_WAKE_HOST_PLAN`: exact canonical JSON generated using
  `canonicalWakeReviewPlan(plan)`. Plan field names and synthetic example are
  in `wake-isolated-deploy-operator.test.mjs`. Required operation is `discover`,
  scope is `Individual Workers Content Read-Only`, and reviewPolicy is exactly
  `owner-native-read-only` (native dispatch actor ID equals pinned reviewer ID).
  Every true assertion must be
  independently verified, especially blank status, free headroom, scope and
  no external routes. Include exact account, disposable name,
  accountSubdomain, current reviewed main SHA, environment/reviewer IDs, fresh
  hex review nonce, issuance/expiry <=20 minutes, and
  `receiptKeyDigest = SHA256(UTF8(receiptKey))`.

Dispatch `wake-isolated-deploy.yml` operation `discover` on main. Observe pending
run ID and approved exact commit/workflow. Calculate one exact approval comment
via `makeWakeHostedReviewComment({staticPlan,env})`, supplying observed GitHub
context, actual `GITHUB_ACTOR_ID`, and `WAKE_OPERATION=discover`. Comment must be entered in the actual
native required-reviewer approval; it alone is not a credential. The operator
fetches the authenticated review record before any Cloudflare token use. It
uses at most 13 GETs including native review; no raw IDs or source in logs.
Read exact immutable version metadata first, then request `include=modules`
if module bytes are omitted. A successful response's documented omission
is not evidence of emptiness. If both bindings and env are omitted, require
explicit empty settings between matching exact latest-version IDs and unchanged
active deployment. Only if exact module bytes are omitted in successful version
responses, also read the documented legacy [Download Worker Script](https://developers.cloudflare.com/api/workers/legacy/scripts/methods/get/)
under that same version/deployment bracket, using the same scoped Reader and
verifying the exact named single ESM multipart file bytes. Ambiguous content,
contradictory metadata, unexpected file parts, permission or HTTP failures stop;
no alternate endpoint or retry. Only the sealed receipt contains exact
worker/version/deployment identity and `blankCodeDigest`, a SHA-256 of
canonical JSON over the exact main module name and SHA-256 of its single ESM
module bytes. The v2 encrypted proof also contains bounded exact source bytes
(base64) and source method, exact signed source SHA, actual run ID and canonical
discovery plan and native review comment digests. The protected job stores only
ciphertext in the single GitHub artifact `isolated-wake-blank-readback-<runId>`,
not in logs; one-day retention. Retrieve exact completed run and artifact
metadata through GitHub (same signed main, owner actor and triggering actor,
attempt 1, workflow, native owner review, unique artifact ID and SHA256). Decrypt
in memory with the original isolated receipt key; validate the frame identity
digest and review the exact inert blank script bytes independently before using
the proof. Never log plaintext source, keys, or resource IDs:

```js
import {createHash,createDecipheriv} from 'node:crypto';
import {canonicalWakeReviewPlan} from './server/relay-scheduler-worker/wake-isolated-version-operator.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const bytes=Buffer.from(sealedReceipt,'base64url'),identityDigest=bytes.subarray(0,32).toString('hex');
const aad=canonicalWakeReviewPlan({domain:'YTM-WAKE-HOSTED-RECEIPT-V2',documentDigest:sha(staticPlan),run:runId,attempt:'1',sha:sourceSha,identityDigest});
const decipher=createDecipheriv('aes-256-gcm',Buffer.from(receiptKey,'hex'),bytes.subarray(32,44));
decipher.setAAD(Buffer.from(aad));decipher.setAuthTag(bytes.subarray(44,60));
const receipt=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(60)),decipher.final()]));
// Verify identityDigest from canonical workerName,workerId,versionId,deploymentId;
// review receipt.blankSourceProof.moduleContentBase64 in memory; verify canonical
// base64, exact byte length <=64 KiB, module SHA and blankCodeDigest before approval.
```

Any failure or changed identity is a stop, not permission to widen token scope.

## 2. One initial isolated version deployment

Create a separately scoped **Individual Workers Editor** token for the same
exact disposable Worker (no ability to create additional Workers). Use a second
protected environment `isolated-wake-upload` with required trusted reviewer,
prevent-self-review and disabled administrative bypass. This mutation profile
never accepts the read-only same-owner reviewPolicy; retain separate authorized
dispatch/review actors and genuine native approval.
Replace the plan with operation `deploy`, correct scope, exact discovered
`workerId`, `blankVersionId`, `blankDeploymentId`, authenticated, independently
reviewed `blankCodeDigest`, `blankSourceProof` (copy exact v2 provenance from
the decrypted receipt excluding `moduleContentBase64`; add canonical
`readerPlan`, `receiptDigest = SHA256(UTF8(sealedReceipt))`, verified exact
artifact ID and artifact digest hex without `sha256:`), `readbackScope: Individual Workers Content Read-Only`
and `readbackTokenDigest = SHA256(UTF8(scopedReadOnlyToken))`, and public `vars`, and
`modules` in exact `wakeReviewModuleInputs` order with SHA-256 of the six
reviewed main repository source files. No arbitrary filenames or paths. Use
fresh fictional P256 pairs for owner control, passkey, device, issuer and broker;
separate private keys, unique synthetic scopes/instance/credential, no real
account enrollment. Pin exactly the public vars described in the isolated
broker documentation and test. Use an expiry <=20 minutes, identical to
`vars.WAKE_QUALIFICATION_EXPIRES_AT`. Set the synthetic private keys and bearer
in protected environment secrets only; passkey/owner/device private parts are
NOT sent to the Worker. Add exact SHA-256 digest of each Worker secret's UTF8
value to `secretDigests`. Worker secret names are
`WAKE_QUALIFICATION_TOKEN`, `WAKE_QUALIFICATION_ISSUER_PRIVATE`,
`WAKE_QUALIFICATION_BROKER_PRIVATE`; their upload environment names are:

- `YTMR_WAKE_TEST_BEARER`
- `YTMR_WAKE_ISSUER_PRIVATE`
- `YTMR_WAKE_BROKER_PRIVATE`

Also set scoped Editor token, new receipt key and exact plan secrets as in
discovery. Deposit the same, distinct Worker-scoped Reader in the upload-only
secret `YTMR_WAKE_INITIAL_READ_TOKEN` (never mint another token or expose it to
the dispatcher). Dispatch operation `deploy` through the fixed owner-started
bot dispatcher; independently review the actual bot run with the distinct
native approval comment. Reader performs **all** preflight and postdeployment
GETs; Editor is solely used for the one scoped mutation. The executable
checks exact blank identity/deployment/version/Cron, independently reviewed
blank module digest, latest still resolves to the same immutable source
version and name→ID pin immediately before mutation. Latest need not repeat
immutable code bytes; any present blank metadata must still agree. The bounded
setup operator allows at most 26 requests including four GitHub metadata GETs
(current review and prior completed run, review, unique artifact). A separate
GitHub-only preflight verifies those same four records before fetching the
exact prior ciphertext artifact with the fixed GitHub CLI; no provider
credential is present during that preflight. The operator verifies exact
artifact receipt hash and identity frame before its provider reads, then
rechecks the pinned blank source independently. The sole Editor PUT and
independent functional read budget are unchanged. It hashes
every outgoing module and secret.

Cloudflare documents that pending Durable Object migrations cannot be applied
through versions-only upload; the actual isolated trial on the old
`POST versions?deploy=false` path returned an unconfirmed upload with no new
version or namespace visible. The precise HTTP/error code was not retained.
Do not retry that path or assume modern create+deploy can combine first
migration and new binding. The documented legacy direct Upload Worker API
(explicitly supported but deprecated) applies the migration atomically with
the deployment: one multipart `PUT /accounts/{account}/workers/scripts/{name}`
with JSON metadata and each of six exact ESM module file parts, pinned to the
existing blank Worker. Its documented Individual Workers Editor permission
does not need broader scope. The initial SQLite migration has new tag `v1`,
no old tag. No alternate endpoint, forced mutation or automated retry exists.

The PUT result is not sufficient qualification: require exact script name and
applied tag before separate Reader verifies one new 100% active deployment,
all expected module bytes and binding values/types, namespace/migration, and
the same immutable Worker identity/no external references/no Cron. An omitted
or unproven field stops without allowing functional tests. Unconfirmed
mutations need scoped dashboard reconciliation before cleanup, never replay.
Only bounded numeric HTTP status and up to eight bounded provider error codes
may be returned; free-form errors/messages/response body/URLs/credentials
are never printed. A sealed authenticated receipt contains exact new active
version/deployment/physical namespace IDs. Discovery and the deployment
operator never contact the hosted wake endpoint. Revoke Editor immediately
after upload readback; all seven upload environment secret names must be
removed, including the separate Reader secret. Reader may be reused only
within its original approved window for independent functional review.

## 3. Actual hosted functional test (not local simulation)

Create protected environment `isolated-wake-functional` with the stricter
mutation native review protections (prevent-self-review, no administrative
bypass, distinct authorized actors). Use the **read-only** token, not deployment Editor. Reuse the
immutable synthetic Worker pin config from deployment and exact source hashes,
physical namespace ID, active version/deployment IDs in the existing
`ytmr-wake-version-readback-v1` plan plus `soleWriterVerified:true`; update
reviewer/environment IDs, nonce, issue time and exact current main SHA, but
retain deployment expiry. This is a distinct protected native approval domain.
Use `makeWakeVersionReviewComment({staticPlan,env})` with functional workflow
ref. Set its environment secrets:

- `YTMR_WAKE_VERSION_READ_PLAN`, `YTMR_WAKE_VERSION_READ_TOKEN`
- `YTMR_WAKE_TEST_BEARER`
- `YTMR_WAKE_SYNTHETIC_OWNER_PRIVATE`
- `YTMR_WAKE_SYNTHETIC_PASSKEY_PRIVATE`
- `YTMR_WAKE_SYNTHETIC_DEVICE_PRIVATE`

The three private keys are fictional operator/client keys; they stay only in
protected workflow memory. Never reuse production credentials. Dispatch
`wake-isolated-functional.yml` and approve the exact observed run using
the functional-specific comment. Runner authenticates actual native review,
reads exact active version/module/config/namespace/no Cron before contacting
the broker, then performs bounded real HTTPS/WSS enrollment/notice tests with
synthetic signed owner passkey, independent device possession, invalid proof,
consumed/replayed challenge, wrong owner signature, signed notice, replay
denial, 45 seconds no traffic on same socket, another signed notice, and final
revocation. It validates all signatures and scopes locally, not via a real PC.
The runner caps total request attempts (including preflight) at 35, no polling
or retry of ambiguous mutations; only bounded local waiting for already
expected WebSocket delivery. Any failure closes socket and makes at most one
explicit safe revocation attempt; cleanup-required status remains honest.
A same-socket idle notice proves functional delivery after inactivity, NOT
constructor rehydration or actual billing unless provider telemetry independently
confirms it. No actual Windows or browser enrollment, Render wake, detachment,
production eligibility or overnight sleep is claimed.

## 4. Bounded cleanup

One trial only, <=20-minute total active window and <=80 operator requests
(including discovery/deploy/functional phases; each independently bounded).
Immediately close the test socket and revoke the synthetic grant; disable
isolated Worker gate, then remove only the exact verified disposable DO class
and Worker after confirming no external references, revoke temporary provider
tokens, remove protected GitHub secrets/environments. If a provider mutation
has uncertain outcome, stop further functional operations; reconcile actual
isolated IDs via independent readback. Hard expiry denies further requests but
does not delete storage. Never touch existing scheduler, D1, KV, production
worker, live URLs, physical client or settings. No billing activation.

Official version/deployment API references:
https://developers.cloudflare.com/api/workers/legacy/scripts/methods/update/
https://developers.cloudflare.com/workers/platform/infrastructure-as-code/#considerations-with-durable-objects
https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/#durable-object-migrations
https://developers.cloudflare.com/api/workers/versions/methods/create/
https://developers.cloudflare.com/api/workers/deployments/methods/create/
https://developers.cloudflare.com/api/workers/versions/methods/get/
