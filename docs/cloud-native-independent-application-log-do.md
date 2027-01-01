# Independent native DO encrypted application operation journal seam

This staged source extends the same separate, default-disabled/unbound native
authority DO. No provider DDL, resource allocation, token/credential creation,
scheduler binding or production app binding, actual signer or authority grant.
The DO receives only opaque signed operation metadata and encrypted canonical
bytes, never journal root K, plaintext operation UUID/scope/readAt/acceptedAt,
or private signing key. The Node typed protocol validates intent/result
ciphertext and the exact native receipt before a trusted external verifier
could attest the ciphertext. A signature binds a proof subject; it does not
establish that absent hosted independent verifier.

Existing native-independent-authority-do.mjs uses the same one native SQLite
object for authority and app-log endpoints, exact schema and explicit
NATIVE_APP_LOG_ENABLED. App disabled: original three-table schema and original
authority CAS contract; app endpoint rejects. App enabled: exact five-table
schema, no implicit DDL/seed/reset. Extra table, trigger, missing/changed marker
or incomplete config fail closed. Existing scheduler and production route
unchanged. No application DB binding is used.

## Separate identity and fixed API

App pin canonical raw order:
  {version,authorityPinDigest,namespace,generation,journalResourceDigest,
   journalKeyDigest,grantVerifierDigest,ownerResources,authorityReserveRequests}

namespace nativeWriteLogNamespace(deploymentDigest), generation same as
authority, exact journalResourceDigest=SHA256(JSON.stringify([
'ytmr-native-do-app-log-resource-v1',objectId,generation,deploymentDigest])).
ownerResources exact ordered Neon, Supabase, Cloudflare D1 and Turso resource
digests, all distinct and not DO resource; actual provider proof not presumed.
grantVerifierDigest distinct from authority transition and external-floor
verifiers. App marker pins exact configuration raw plus baseline index/digest;
no runtime bootstrap. Future approved initializer must prove independently
retained baseline, readback and restore controls.

Wire binding has exact fields version,deploymentDigest,generation,
authorityDigest,ownerProvider,ownerResourceDigest,ownerEpoch,journalDomain,
journalResourceDigest,journalKeyDigest,operationHandle,operationCommitment.
Only keyed opaque operationHandle (deployment-wide UUID HMAC) and keyed
operationCommitment (canonical private binding HMAC) enter DO; distinct
purpose-derived keys under journal K on trusted Node side. Stable handle
rejects same raw UUID across changed scope/owner/epoch, commitment differs.
Native storage only operation_handle, binding digest, opaque proof
subject/digests, encrypted raw head records and public proof envelopes. No
plaintext raw scope, UUID/readAt/acceptedAt columns or request fields.
All supplied heads must be exact opaque encrypted outer records or fixed
baseline metadata schema (version,kind='native-independent-app-log-baseline-v1',
namespace,generation,index,authorityDigest,checkpointDigest), never arbitrary
baseline JSON. K not in DO; READ/APPEND transport roots rejected if digest
equals journal key digest. Generation migration must preserve dedup handle
registry; no automatic rekey/forget old IDs.

Fixed HTTPS path /v1/native-independent-application-log same exact authority
endpoint origin. Separate READ/APPEND HMAC 32-byte keys, distinct from each
other, authority keys and journal K. Label
ytmr-native-app-log-{read|append}-{request|response}-v1, HKDF-SHA256 salt
authority namespace, info label + newline + authorityPinDigest + newline +
appPinDigest. HMAC lines label, authorityPinDigest, appPinDigest, POST, path,
nonce, timestamp (or 200 response), SHA256(raw). Headers x-app-log-role,
x-app-log-timestamp, x-app-log-nonce, x-app-log-signature. No generic SQL,
query parameters, alternate route or public initializer.

Request exact base fields: version,pinDigest,appPinDigest,authorityFloor,
authorityFloorProof,op,binding,retainedHead,grantProof,latestHead,
latestPinProof; op readSlot or append. Append only APPEND adds exact
expectedHead,record,appendProof. DO-specific typed mark-read grant subject
kind native-alert-write-slot-grant-do-v1 (over opaque binding), latest pin
subject from same slot protocol; signed ACTIVE authority floor independently
supplied. APPEND proof independently signs subject SHA256(JSON.stringify({
kind:'native-app-log-append-proof-v1',grantSubjectDigest,authorityHeadDigest,
expectedHead:{index,authorityDigest,headDigest},record:{index,authorityDigest,
headDigest}})); authorityHeadDigest exact pinned authority journal wrapper
hash, not underlying committed authority record digest.

Response HMAC binds role/nonce and exact version,pinDigest,appPinDigest,role,
op,nonce,authorityFloor,changed,heads,globalHead,latestConfirmed,
productionEligible:false,authorityGranted:false,applicationAck:false.
heads exact retained app floor plus 0-2 immutable slot records; globalHead
metadata only (index,authorityDigest,headDigest), never unrelated payload.
latestConfirmed true only fresh independently supplied signed latest head
equals actual slot tail. New append native confirmation but unanchored until
independent app latest head retention; exact readback before native
materialization/admission or ACK.

## Atomic semantics

Outer Worker verifies HMAC, exact proof envelopes and fixed path before
distinct mandatory app front-door rate limiter. Shared native admission
persists conservative budget/nonce charge before history lookup; app cannot
consume pinned authority request budget or authority writer nonce reserve.
Same object transactionSync checks actual latest native authority journal
head equals separate signed external current floor, validates exact
predecessor signature/transition, requires committed underlying phase ACTIVE,
exact current owner, epoch and authority digest, matches signed app
resource/key/opaque slot binding. No remote await in acceptance transaction.
Checks app baseline and actual global head, prior digest, immutable opaque
slot binding, stable globally reserved operation handle, independently signed
latest head and exact ciphertext append proof. Unique(operation_handle,phase)
and contiguous index allow only one intent then one result. Multiple open
intents blocked; same handle/different commitment denied. No result crosses
another slot or unresolved predecessor. DO never decrypts payload; independent
proof must attest exact canonical typed bytes. Native insert/readback signed
response follows output gate. Lost transport ACK resolves exact immutable
slot read only, no blind resend or apply before independent latest pin.

When app enabled, every authority CAS requires fourth client argument appDrain
(head exact full current global app head, proof) signed with separate app
grant verifier, kind native-app-log-drain-proof-v1, subject
SHA256(JSON.stringify({kind,appPinDigest,authorityHeadDigest,
head:{index,authorityDigest,headDigest}})). Outer/inner verify and same
native authority transaction checks actual app head equals independently
retained proof and phase not intent. Valid signature over OPEN intent cannot
seal/transfer. Conservatively blocks migration while accepted intent unresolved;
future independently proven recovery across failed owner/epoch missing, no
force. Once authority phase/epoch/head advances, stale prior grant cannot
append logical result. Old physical transaction may still finish; only
materialized accepted projection/readback becomes authoritative. Existing
production legacy path not replaced, no physical commit-time deadline claimed.

## Budget and retention

Shared conservative native reserve per authorized request 1 request,
4096 read rows, 64 write rows, actual account proof external; pinned UTC
counter; app preserves authorityReserveRequests(config4-100) in all metrics.
App role uses <=192 nonce cap leaving authority CAS capacity. Distinct
approximate front-door NATIVE_APP_LOG_RATE_LIMITER; no global DoS immunity or
paid rule. Record raw<=16KiB, signed body<=4KiB, stored proof envelopes<=8KiB,
request/response<=224KiB. App baseline idx/digest and max4096 added records,
no deletion, compaction or new seed; finite storage and separate authority
history remain account reserve. High-frequency paths need safe batching and
independent archive/compaction before production, no bypass on cap exhaustion.

## Evidence and limitations

Prior distinct standalone local Workerd tests passed before privacy correction
and explicit cf:false test config (saved test-observations.json outside repo);
app test used actual typed AES-GCM intent and synthetic exact native result,
not real hosted app DB. No application DB bound to DO; K absent from env.
Prior test verified ACTIVE gate, unanchored intent readback, duplicate/conflict,
open intent drain denial, result append and seal, stale grant after seal and
restart. Final source sets cf:false to suppress Miniflare default public
request metadata fetch, changes wire/storage to opaque handle/commitment and
adds no-private-metadata and actual new ACTIVE epoch stale-grant tests. Final
source syntax checked only, not rerun; separate combined native physical DB
test belongs to journal/client candidate and was not completed here. Never
report final offline/opaque suite or hosted proof as passed.

Production prerequisites: actual approved independent authority genesis and
retirement, external independently retained latest floors/restore controls,
native hosted DO identity/budget/rate, independently held verifier and scope
keys, actual canonical all 68 operations/9 services, durable native result and
independent app head issuer, physical materialization/recovery and no stale
direct side effects, safe unresolved-intent recovery. No current activation,
all eligibility/authority/ACK flags false. D1-only loss distinct from total
Cloudflare outage; cannot silently switch authority or accept new logical
commit when DO unavailable.
