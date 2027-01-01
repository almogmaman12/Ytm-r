# Separate wake broker hosted qualification artifact (not production activation)

The standalone Worker entry `wake-broker-isolated-worker.mjs` is deliberately not
imported by the live scheduler. The only proposed deployment config is the
separate `wrangler.wake-qualification.toml`; it creates an isolated Durable Object
namespace and defaults to disabled. No existing worker, route, data, grant or
client is modified. Deployment and access-token creation still require explicit
authorization and independent free-plan/capacity verification.

The implementation lifts the existing P256 WebAuthn owner / issuer / device proof
/ hibernating socket / signed notice / SQLite transaction integration. The owner
assertion verifier is the existing strict ES256 verifier from
`extension/background.js` (`vaultDecode`, `vaultDerSignature`,
`vaultVerifyAssertion` and encoding helpers). The isolated artifact adds:

- An exact activation marker, 24-hour maximum configuration horizon, unique
  qualification identifier, pinned HTTPS origins, role and synthetic identity.
- An independent random 32-byte operator capability in the Authorization header
  for EVERY route, including the WebSocket upgrade. This is an isolated test
  operator credential, NOT a room token or a supported production client login.
- Separate scoped durable state; no automatic initialization. Explicit bootstrap
  checks that private signer keys match their public pins, the passkey is
  independent, and accepts initialization only once in an empty namespace.
- Fixed bounded request paths and maximum JSON/header sizes. No arbitrary URL,
  command forwarding, data reading, production authorization, debug corruption,
  re-generation, lost-ack injection or diagnostic enumeration endpoints.
- The existing monotonic transaction marker, bounded replay records, exact grant
  and attachment checks, owner passkey and separate device possession, signed
  control/reservation/confirmation, and persistent revocation. An actual notice
  is reconnect-only and never acknowledges execution or grants authority.

## Qualification operator prerequisites

Use only synthetic identities in a separately authorized disposable Worker/DO.
Verify the account's free plan, no paid or billing activation, isolated namespace,
and remaining request/storage quotas. Never reuse existing application/relay
credentials, user passkeys, live rooms, database bindings or private application
data. Generate fictional scoped identifiers and independent test-only P-256 key
pairs. Keep secrets out of Git, command output, URLs, telemetry and invocation
logs. The isolated artifact expects the following runtime bindings; none are
populated by the repository:

- `WAKE_QUALIFICATION_ENABLED`: exactly `isolated-p256-v1` (otherwise 404).
- `WAKE_QUALIFICATION_ID`: fresh 32-character lowercase hex identifier.
- `WAKE_QUALIFICATION_EXPIRES_AT`: exact decimal UTC epoch milliseconds, in the
  future but at most 86,400,000ms away. A single qualification expires and cannot
  be renewed by editing configuration; use a new disposable isolated namespace.
- `WAKE_QUALIFICATION_ORIGIN`: exact HTTPS origin of the isolated broker.
- `WAKE_QUALIFICATION_TOKEN`: random 64 lowercase hexadecimal characters, stored
  only as a Worker secret and supplied in the Authorization bearer header.
- `ROLE`: exactly `agent` or `native`; `SCOPE`, `INSTANCE`, `OWNER_SCOPE`:
  independent 32-character lowercase hexadecimal synthetic identifiers.
- `OWNER_ORIGIN`: separate synthetic test owner HTTPS origin (WebAuthn RP).
- `CREDENTIAL`: canonical base64url synthetic passkey credential ID;
  `PASSKEY`: the corresponding P-256 SPKI base64url public key. Use a disposable
  test authenticator, not a real production passkey.
- `OWNER`, `ISSUER`, `BROKER`: independent uncompressed raw P-256 hexadecimal
  public keys. The corresponding issuer and broker private JWKs are stored as
  Worker secrets `WAKE_QUALIFICATION_ISSUER_PRIVATE` and
  `WAKE_QUALIFICATION_BROKER_PRIVATE`. Owner control private key stays with the
  isolated test operator; no private device or passkey key is uploaded.

Every request must use the exact origin and `/qualification/wake/v1` prefix,
no query string. All non-WebSocket requests are POST application/json
(`{ }` for empty requests), with the secret operator bearer. Call `/init` once,
then `/owner-begin`, `/owner-issue`, `/enroll-challenge`, `/enroll-finish`,
`/challenge`, WebSocket GET `/attach` with the signed challenge in canonical
base64url header `x-wake-qualification-attach`, and signed `/control`. Reject
incorrect owner assertion, device proof, role, grant, replay, and control
signatures. Verify notice signature and scope independently and test no-activity
delivery across hibernation, runtime teardown/restart, and persistent revocation.
Use the existing bounded nonce limits (16 owner/issuance/approval records, 32
socket challenges, 64 controls). No client receives any actual command. Finish
with operator `/revoke`, disable gate, remove temporary secret/binding/Worker
resources under the authorized isolated cleanup plan.

## Local testing and remaining safety gates

`node --test wake-broker-isolated-worker.test.mjs` uses an actual local Workerd
SQLite DO, not a memory-only fake: disabled and mismatched signer gates, wrong
operator/origin, denied debug routes, single initialization, invalid owner
passkey, exact role, independent device proof, real WebSocket upgrade, signed
native reconnect notice, agent rejection of native notice, replay and persisted
revocation after a Workerd restart. The earlier Workerd fixture separately
demonstrates observed hibernation constructor recreation. Actual hosted
hibernation, independent resource/cost measurements, coherent storage rollback
resistance, production owner enrollment/revocation and key rotation policy,
real protected local enrollment stores and client delivery, all-client voluntary
handover, physical versions and actual overnight Render sleep are not established
by this artifact. Never detach existing direct sessions or alter keepalive
behavior from this isolated qualification. No normal user-facing route is enabled.
