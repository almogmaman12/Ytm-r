# Named D1 outbox transport fixture (never enabled in production)

This scratch component is a local test candidate, not a deployed route,
application database, ownership witness or production durable queue. It uses
the existing encrypted layout-only outbox core and a derived dedicated
three-table D1 adapter. Production adapters and application schema are
unchanged. Neither client nor worker exposes a generic SQL operation.

The worker accepts only signed POST requests at /v1/outbox-fixture when its
explicit test gate is set. A separate random 256-bit HMAC secret authenticates
the trusted relay's exact audience, queue generation, route, timestamp, nonce,
and body digest. The body/response are bounded; extra fields and methods are
rejected. Every mutation repeats the exact dedicated-schema name and marker
guard. The fixture rejects foreign tables, views, triggers and invalid
generation. A durable unique nonce is committed before dispatch, with
8/minute and 32/hour admission limits and bounded cleanup of old synthetic
nonces. A lost nonce or operation result is unverified; there is no
automatic retry. Queue records remain until verified terminal receipt handling.
Status exposes only bounded aggregate queue counts (it consumes a nonce but
does not change queue payloads). No plaintext payload, provider error, key,
credential or operation data is written to logs.

The HMAC authenticates the **trusted server transport**, not the owner. Phone
clients never receive its key or this route. The server must separately verify
fresh owner authorization and exact scope, and only the existing fenced receipt
transaction may decide a real layout mutation or terminal queue disposition.
A leaked transport key could affect the fixture; it must never be reused as a
production owner credential, room token or provider-wide secret.

## Durability and prerequisites

D1 Worker bindings support atomic batch commits and rollbacks, and fresh
first-primary sessions. A successful isolated runtime test proves specific
binding behavior only. Time Travel for current storage provides seven days on
Free, but restoring an older snapshot is not proof of no unreplicated writes
or queue completeness. It must never permit blind replay. D1 outage or
account-wide daily quota exhaustion also blocks the queue. No absolute
non-loss or complete availability across provider outage is claimed.

Before any separately authorized provider test, use an independently verified
Free account, reserve quota for the existing D1 witness/application, check
database count and storage, provision a distinct temporary fixture database
with the exact DDL exported by cloud-outbox-d1-transport-store.cjs and one
independent generation marker. Verify exact schema/check constraints, binding
identity and exclusive control; do not use application, witness, backup or
scheduled capability storage. Deploy only after review with isolated route
scope, dedicated ephemeral HMAC secret, no production custom routes and no
invocation request logging. A publicly reachable workers.dev URL would still
reject anonymous requests but creates denial-of-service exposure; restrict
network access where available and prefer nonpublic scheduled tests. Do not
allow generic phone access.

The client reserves conservative estimated units before each request (one
Worker request, 8192 D1 row reads, 256 row writes), including nonce cleanup
and index cost; these are not measured provider allowances. Independently
measure actual account-wide D1/Worker usage and preserve reserved capacity.
Never intentionally exhaust quota. Remove test resources after verified
results and synthetic cleanup only. Actual durable eligibility additionally
requires verified queue persistence after reconnect/restart, exact failure
model, independent receipt authorization, inspection of uncertain outcomes,
and zero duplicate application writes. Durable acknowledgement remains
unconditionally disabled in this code.

## Local verification

Run cloud-outbox-d1-transport.test.mjs with Node 22+ (node:sqlite). The tests
use synthetic HMAC values and a local SQLite D1-binding shim. They exercise
anonymity rejection, malformed/generic SQL requests, wrong signatures and
generation, nonce replay and lost acknowledgement, isolated bounded capacity,
claim CAS and expected ciphertext, readonly status, rate limits, core owner
authorization, encryption and uncertain recovery. No live Worker or D1
provider is contacted. A test-only local adapter override of durable:false
cannot be used for actual deployments.

References:
- https://developers.cloudflare.com/d1/worker-api/d1-database/
- https://developers.cloudflare.com/d1/best-practices/read-replication/
- https://developers.cloudflare.com/d1/reference/time-travel/
- https://developers.cloudflare.com/d1/platform/pricing/
- https://developers.cloudflare.com/d1/platform/limits/
