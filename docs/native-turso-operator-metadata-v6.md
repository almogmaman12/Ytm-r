# Turso v6 exact read-only operator metadata receipts (source only)

This dormant prerequisite is not a hosted isolation qualification and does
not enable any database primary, write, token mint or cleanup. The previous
authenticated owner dashboard displayed rounded usage and did not show
explicit organization/subscription overages or immutable IDs. The existing
Render metadata-only credential path is not speculative: the existing
`Turso isolated application metadata: metadata_verified ... billing_verified ... group_verified`
private production diagnostic was actually observed at 2027-01-02 14:23:59Z.
Its code verifies the official org, billing, inventory, usage and group GET
responses including actual zero-price catalog and both overage booleans. It
does not expose exact numeric/immutable evidence to an authorized controller.

The new collector keeps the existing `TURSO_API_TOKEN` in Render; it never
reads `TURSO_AUTH_TOKEN` for metadata or emits any credential. It reads only
nine fixed GET endpoints on the official Platform API for the exact trial
organization: organization, plans, subscription, groups, groups/default,
databases, usage and just the two exact disposable DB names
`ytmr-scope-a-270102`, `ytmr-scope-b-270102`. No group provisioning, SQL,
data-plane requests, arbitrary URL, management mutation, token issuance,
revoke or deletion. For each phase it validates correct Free/Starter plan,
zero price schedules, direct org, exact overages false twice (not inferred
from absence of payment card), raw integer usage/limits, full UUID-matched
database rollup and inventory, one existing group/location, actual group
identity and both exact candidate GET 200/404 observations. Historical
billing groups/locations remain separately represented from actual current
inventory. Missing/denied/malformed/unknown/lagged quota or mismatch blocks;
it must not infer an absent account meter is zero. The actual current
20% headroom gate reserves the two slots, 64MiB aggregate storage and 4096
read rows. These are operator reservations, not provider per-DB hard limits,
and never authorize application writes. TUR-694's hard per-DB cap remains
unavailable.

Raw production names, hostnames and identifiers are never emitted even to an
operator: only canonical v6 identity commitments. The verified account/group
UUIDs and two exact *disposable* DB identities appear only within the
authorized encrypted response. The observed candidate GET does not prove
creation time; an actual separately owner-reviewed creation acknowledgement
is required. No raw provider payload, record content, response error, token,
or production identity enters public responses/logs. The source does not
mimic an independent provider signature: authenticated HTTPS and exact
operator authorization transport actual official GET observations, to be
independently reviewed in the native v6 protected owner review.

## Explicitly separate future activation

Default off: absent `YTMR_TURSO_V6_METADATA_OWNER_READ=1` and a valid exact
`YTMR_TURSO_V6_METADATA_OPERATOR_CONFIG` public-key canonical JSON, no
metadata token access and no provider request. The exact POST
`/internal/turso-owner-metadata-v6` returns opaque 404 unless enabled, valid
HTTPS forwarded origin and a bounded canonical, signed request. Disabled
or already blocked clients get an immediate opaque 404 with connection
close before relay traffic/work-drain tracking or body listeners. Normal phone
auth/guest controls/DB startup paths are untouched. The existing relay must
already be awake and safely ready (check passive telemetry first); even a
read-only HTTPS request can wake a sleeping free Render instance, so do not
send outside the authorized daytime window. No request triggers lazy DB
startup, body query logging or ongoing keep-alive/polling.

Separate explicit owner authorization of these temporary operator public keys
and exact activation configuration is mandatory before any live config.
Use `createTursoMetadataOperatorControllerV6` in an operator-controlled,
long-running secure local process. It generates ephemeral Ed25519 and X25519
key objects in memory only; no private key export, logs, repository, Render,
GitHub, browser form, or files. It exposes only publicConfig, request, admissionHeader, accept,
stop; it does not perform network or store provider tokens. Transfer only
publicConfig into the approved config through the existing authorized secure
setting mechanism. Record its digest, source and expiry. Do not paste raw
decrypted receipts, provider credentials or private keys into tool/chat output.

Each activation is pinned to the exact verified deployed Render
`RENDER_GIT_COMMIT`, fixed org/names and approved purpose; maximum 15min.
A signed challenge returns the random process boot ID only inside an AEAD
receipt. Each following request is Ed25519 signed over exact activation and
config digest, source, purpose, boot, claim/pair context, request phase,
prior candidate ID/creation-ack digests, nonce and <=30sec timestamp. One
challenge per process, no retry or re-handshake on unknown response or
unexpected restart; a new boot cannot accept prior-boot signed requests.
Local in-memory attempt state is not a durable global spent claim. The
operator must stop on unknown restart; the later v6 signed-main claim,
native review and exact per-run gate remain mandatory.

For the exact HTTPS POST, call controller.request(phase, args) and then
controller.admissionHeader() exactly once; set the returned value as
`X-YTMR-Turso-Metadata-Admission`, with content-type application/json and
exact UTF-8 content length. The header is a separate Ed25519 signature over
the exact activation, config digest, body SHA-256/length, phase, boot, time
and nonce. It grants no other request or replay. Invalid/saturated requests
install no body listeners, do not track relay traffic/work drain and cannot
call provider. Only one authenticated body is admitted at a time, at most
six pre-body verifications per monotonic 5sec window and 48 per temporary
activation (no new IP retention). An authenticated body timeout, disconnect,
tamper or unknown response spends the activation. The full body signature,
exact header commitment and phase still independently validate before any
metadata work is tracked. Challenge uses no provider/relay-work tracking.

The relay uses bounded fixed GETs with no redirects/cache, 6sec per call,
15sec per metadata observation, <=1MiB each. Invalid or unauthenticated
requests make no provider calls. An accepted provider denial returns only an
encrypted fixed blocked reason and spends the diagnostic activation. A
disconnected requester cannot continue the phase or receive a receipt.
Responses use ephemeral X25519, HKDF-SHA256 and AES-256-GCM with exact
activation/source/claim/request digest and ephemeral public key AAD, random
salt/IV, and a bounded ciphertext. TLS to the exact Render origin is required; validate the actual HTTPS
response origin and status without redirects. Recipient AEAD encryption
alone does not authenticate the server, and the forwarded-proto header is
not independent TLS/origin proof. This is not a newly trusted provider
signature. No public plaintext
diagnostics path; no CORS, arbitrary input SQL, or credential transfer.

## Exact chronology

1. Source signed main push checks green, including the admission saturation,
   invalid/malformed/tampered body, default-off and relay-work-only tests. Obtain separate owner authorization
   for the temporary **pre** operator activation (public-only keys and exact
   deployed source), arm, verify Render deploy/ready and challenge once.
2. Request `before` (zero candidate names: both fixed GETs 404). Independently
   verify exact usage fields/limits and original inventory. Only then, if root
   GO and existing explicit trial scope, create A in the existing default
   group in authorized dashboard. Its actual acknowledgement/time must be
   observed independently and hashed. Request middle with A acknowledgement
   digest; A exact identity and B absent. If verified, create B similarly
   then request after with both actual acknowledgement digests. Each phase
   exactly one request, <=9 GETs. Preserve private actual records and original
   hashed inventory; use quota timestamps at phase start conservatively.
3. Build v6 canonical preTokenRaw and staticPlanRaw from these actual
   observations and real creation receipts; never label the candidate
   readback as creation proof. Native exact owner dispatcher, inert target
   unique run/attempt, ordinary signed claim-only PR and native claim push
   Compatibility app 15368. The immutable claim binds pre-token evidence.
4. This normal main merge may redeploy Render. Do not silently reuse a
   previous process boot. Explicit separate **final** activation with fresh
   ephemeral keys, actual deployed claim-main SHA, claimDigest,
   accountDigest, pairDigest, both exact ID digests, both creation-ack digests,
   and SHA-256 of original v6 inventory array (same sorted canonical shape).
   Prestage protected GitHub vars, exact bundle templates, actual native
   protection evidence/access, secure secret destinations and final reviewer.
   Verify relay already awake/ready and one challenge **before** issuing any
   token. A final metadata request independently confirms the exact pair,
   preserved original inventory, true account quotas and both overage
   booleans. No actual data-plane token exists yet.
5. Final chronology requires fresh actual quota/protection observations;
   only then two DB-only Read-only <=5min tokens, actual issuance receipt
   digests and actual JWT exp, no new provider credential scope. Native v6
   retains 60sec maximum final evidence validity. Pre-staging reduces work,
   but provider/dashboard latency, secret deposit, genuine native approval,
   Actions runner queue/checkout/setup/authentication can exceed 60sec.
   **Completion within that window is not guaranteed.** If exact token UI,
   native review or actual freshness cannot fit, fail closed and revoke/
   cleanup; no stale-evidence waiver, retry, or longer lifetime. Securely
   transfer only the actual two scoped tokens to the exact protected native
   workflow and the private observation bundle after claim CI, never to this
   metadata collector/relay transport/controller/repo.
6. After exactly five authorized read probes or any failure, revoke/invalidate
   the two disposable database tokens only and delete exact disposable A/B
   under separate original authorization. If the same final activation/boot
   remains live and successful, request cleanup: both candidate GETs 404,
   exact hashed original inventory restored, actual post-cleanup quotas.
   Otherwise perform separately authorized ordinary dashboard cleanup and
   report missing exact encrypted readback honestly. Maximum five metadata
   observations (three pre, two final/cleanup), <=45 management GETs overall.
   No cleanup call or token revocation is performed by this source. Remove
   only the temporary operator config/flag and protected GitHub trial
   secrets/vars, discard both operator private key objects; retain hash-only
   one-shot signed-main claim. A local browser or runtime failure never
   authorizes a repeat or broader management credentials.

Official Platform API schemas:
- https://docs.turso.tech/api-reference/organizations/retrieve
- https://docs.turso.tech/api-reference/organizations/subscription
- https://docs.turso.tech/api-reference/organizations/plans
- https://docs.turso.tech/api-reference/organizations/usage
- https://docs.turso.tech/api-reference/groups/retrieve
- https://docs.turso.tech/api-reference/groups/list
- https://docs.turso.tech/api-reference/databases/list
- https://docs.turso.tech/api-reference/databases/retrieve

Synthetic targeted tests only. No actual config, HTTP endpoint request,
provider resource or token was created, no private owner key generated,
no actual production deployment was changed.
