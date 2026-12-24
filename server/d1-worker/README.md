# D1 binding capability proxy

This isolated component is **not deployed**, is not part of writer election, and
does not grant access to the application database, D1 ownership witness or
backup content. It verifies the specific Cloudflare D1 Worker binding capability
which the REST SQL control-plane endpoint does not establish. Do not enable D1
production writer routing based on this result.

## Design

Only `POST /v1/capability` on HTTPS accepts the JSON body
`{"version":1,"op":"health"}` or `{"version":1,"op":"verify-batch"}`.
No public or authenticated generic SQL endpoint exists. Body and response sizes
are bounded. A random, dedicated 256-bit HMAC key signs method, exact route,
audience, timestamp, random request nonce and SHA-256 of the exact body.
Verification uses Web Crypto, with a 90-second time window. A unique nonce is
claimed in one atomic SQL write, alongside rolling limits of two accepted
requests per minute and twelve per hour. Replay protection survives worker
restart. Expired nonce/probe rows are pruned in small batches only. Invalid
authentication is rejected before any database contact. Valid but rejected
requests still consume some request/read quota; the admission limit is not a
network-level DDoS defense. Rotate the dedicated key if leaked.

The Worker accepts exactly one binding: `CAPABILITY_DB`. This must be a
dedicated, otherwise empty, **synthetic** D1 database with only the marker,
nonce and probe tables from `migrations/0001_isolated_capability.sql`.
It refuses any application/witness or other non-internal table and never
falls back to a production binding. It deliberately exposes no database ID,
row contents, provider errors, credentials, paths or SQL. It has no access to
Render or to the ownership ledger.

For a batch proof it writes two uniquely identified synthetic rows in one
successful D1 session batch, then confirms both rows from a fresh primary
session; it separately checks that a valid first insert is rolled back after
a second insert explicitly violates a check constraint. An unknown transport
failure alone does not prove rollback. The probe deletes only its own rows
and verifies cleanup. Any failure returns an unverified response. The exact
nonce must match in the trusted server client's response and
`productionEligible` is always false.

## Verification (no credentials; no network)

Run from `server/`:

```sh
node --test d1-worker/worker.test.mjs
```

The fixtures use real local in-memory SQLite with an emulation of D1
`withSession("first-primary").batch()`; they test actual SQLite rollback and
synthetic partial-commit/ambiguous-result faults, not remote Cloudflare runtime.
A future authorized remote run is required to claim real D1 binding behavior.

## Future optional isolated remote validation

Only proceed following explicit approval for the isolated resource setup and
after confirming the existing account remains free-tier, has sufficient storage,
database count, Worker requests and D1 read/write allowances, including the
ownership-witness reserve. Do not reuse or migrate the witness database. Do not
modify any existing Worker, route, database, Windows setting or permanent URL.
If the account currently has only enough remaining capacity for the witness,
defer the probe.

- Required permissions: a scoped existing Worker needs Workers **Editor** for
  deployment and its secret management. Creating a new Worker requires
  Workers product-level **Admin** (rather than an individual-Worker role).
  Direct D1 creation and synthetic migration need D1 Edit/write permission.
  Binding a pre-existing D1 resource from an existing Worker is authorized by
  its Workers role; it does not require direct D1 access. Prefer scoped
  credentials and avoid widening an existing monitoring-only token.
- Confirm permission with read-only metadata on the intended account/Worker
  and database configuration before doing any write. Never enumerate or print
  credentials. Do not assume current monitoring token can deploy.
- If authorized, create a dedicated synthetic D1 database, apply the supplied
  migration only to its verified unique ID, and provision a dedicated Worker
  on an isolated workers.dev URL (no production routes). Configure exactly
  one D1 binding named `CAPABILITY_DB`, the fixed nonsecret
  `CAPABILITY_AUDIENCE`, and an independently generated random
  `CAPABILITY_HMAC_KEY` as a secret (64 lowercase hex characters, not a room
  token, not in source, logs, URL or phone). No actual IDs or deployment
  configuration are committed here. Disable invocation request logging and
  keep the HMAC key only in secret storage. No automatic public deployment.
- Run only one authenticated `verify-batch` from the trusted relay helper
  `client.cjs`; inspect its booleans and the provider's actual account usage
  before/after. Confirm remaining synthetic rows are absent; repeat a single
  signed nonce to verify denial if capacity allows. Do not intentionally
  exhaust any quota. Keep failures redacted.
- If the result is not confirmed or any quota/permission issue occurs, leave
  the production provider configuration unchanged. A separate guarded,
  operation-specific application transport, data schema/replication and
  fencing evidence remain mandatory; even a successful probe cannot establish
  promotion safety or bypass the existing D1 ownership witness.

Official references (verified 2026-12-24):
[Workers roles and permissions](https://developers.cloudflare.com/workers/authorization/workers/),
[D1 Worker binding and atomic batch](https://developers.cloudflare.com/d1/worker-api/d1-database/),
[D1 transaction limitations](https://developers.cloudflare.com/d1/sql-api/sql-statements/),
[D1 read replication and primary sessions](https://developers.cloudflare.com/d1/best-practices/read-replication/),
[D1 pricing and allowance handling](https://developers.cloudflare.com/d1/platform/pricing/),
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

### Optional scheduled-only isolated capability fixture

This is a disposable test, **not** a second production service or a writer.
Use only an individually verified empty synthetic D1 database, no application
tables or witness, within verified free-plan quotas. Do not apply these
alternative schemas through the ordinary migration directory.

- `scheduled-fixture/schema.sql` corresponds to `scheduled.mjs`.
- `scheduled-fixture/dashboard-schema.sql` and `scheduled-dashboard.mjs`
  correspond to the dashboard's exact LF-elided SQL input.
- Verify all five expected user schema definitions before any trigger is set.
- Bind only the exact synthetic database as `CAPABILITY_DB` and configure the
  same authorized UTC epoch millisecond minute as the durable marker and
  `CAPABILITY_TARGET_MINUTE`. A scheduled invocation outside that minute does
  nothing. Do not use a recurring test schedule.
- No public route, custom domain, workers.dev or preview URL; no external
  secret or provider/room credential is needed. The worker's external HTTP
  handler always returns 404.
- Read the fixed marker state using the provider console, along with the
  request and probe row counts. Only `verified`, exactly one synthetic request
  and zero probe rows prove the test. `pending`, `running`, or `blocked` are
  not successful outcomes; no retry from an ambiguous claim.
- Remove the trigger, disposable Worker and exact synthetic D1 database after
  observation. Never infer production election, application compatibility or
  queue durability from this fixture alone.

The generated dashboard bundle is compared byte-for-byte with the separately
reviewed Worker + harness in the test suite.
