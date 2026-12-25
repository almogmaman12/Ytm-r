# Disposable hosted D1 application capability fixture

Synthetic proof only, not a production API, writer, election, backup or migration.
The Worker exports a fixed 404 HTTP handler and one guarded scheduled callback.
No tokens, credentials, public SQL endpoint, remote fetch or paid dependencies.
No production application data may ever be copied into this fixture.

## Reproduce build and local tests

With Node 24+ and the reviewed checkout's source server directory:

```
node build.cjs /path/to/Ytm-r/server
node --test worker.test.mjs
```

The offline builder imports the current production D1 physical migration,
canonical statement builders, and named operation compiler. It produces
`schema.sql` and `worker.mjs` from `worker-template.mjs` and fixed fictional
inputs. Worker SQL uses actual `withSession('first-primary')`, prepare/bind,
atomic batch and strict result validation. The 18-table canonical values,
fixture digest, and named SQL are generated offline, not supplied by network
clients. The fixture proves actual Worker data-plane functions only when hosted
invocation, durable result and readback are verified; local test doubles do
not qualify a remote provider.

## Hosted test, only with explicit authorized lifecycle

1. Verify the free account is selected and has room for one temporary D1
   database, Worker, and cron trigger. Do not change a provider plan, production
   database, existing trigger, existing Worker, scheduler, or account.
2. Create a fresh uniquely named scratch D1 database. Record its exact UUID.
   Verify its table inventory shows only the provider's internal `_cf_KV`
   (or empty). Open only that database's console. Apply the exact one-line
   generated `schema.sql` including the isolated marker and corrected D1
   schema. Independently inspect schema, and confirm all application tables
   are empty. Do NOT add production guard/witness tables.
3. Select a future **UTC** minute at least 30–45 minutes after all deployment
   and binding configuration is complete, so the trigger can propagate
   (official docs: up to 15 minutes; event history may lag up to 30 minutes).
   Convert that UTC minute to integer epoch milliseconds ending in 000.
   Insert exactly one marker using that numeric value in place of TARGET_MS:
   ```sql
   INSERT INTO app_capability_marker(id,purpose,target_minute,state)
   VALUES(1,'ytmr-d1-app-capability-v1',TARGET_MS,'pending');
   ```
   Check marker id/name/time and all 18 empty app tables.
4. Create one temporary Worker, not the production scheduler. Deploy exactly
   generated `worker.mjs` (single ES module). Turn off workers.dev and preview
   URLs, and leave every custom route/domain absent. Verify there are no
   existing application/production bindings; configure only `CAPABILITY_DB`
   pointing to the exact disposable D1 UUID and nonsecret text variable
   `CAPABILITY_TARGET_MINUTE` equal to the marker epoch milliseconds.
   No secrets or API tokens. Confirm code/deployment identity and bindings.
5. Create one cron trigger for the precise UTC minute: minute hour day month
   *. Verify the saved trigger is displayed and the declared time matches
   the marker. This expression could technically recur another year, but the
   exact timestamp gate prevents any later database access; remove trigger
   promptly after testing. Do not use every-minute cron or modify existing
   scheduler. Check account quotas before invocation.
6. After the target window has elapsed, read the fixed marker and app counts
   in the disposable D1 console. The Worker uses a strict 60-second start
   window and 120-second completion window. The result is conclusive only if
   marker state is verified, target minute matches, completed_at is present,
   rows_verified=18, digest equals the generated fixture SHA-256
   `581d0f7ab9711eacdd0e04c7cf95550946da217fb43b66b8b4eca16a68148cf0`
   (regenerate/update this expectation when inputs or code change), each of
   rollback_verified/named_verified/cleanup_verified is 1, and the 18 app
   tables are empty. A dashboard error, missing scheduled event, pending,
   running, blocked or partial result is failure/uncertainty, not qualification.
   Do not retry an uncertain claim. Consult the actual invocation/CPU result
   if visible. Existing free Worker CPU budget is 10 ms; a failure there is
   not permission to upgrade.
7. Remove the exact temporary trigger, then delete only the exact new Worker
   and disposable D1 resource (if approved). Verify existing inventories
   and original resource counts; do not touch any retained production or
   scheduler resource. Never retain credentials, secrets, arbitrary SQL
   access or synthetic resources inadvertently.

## Scope and expected cost

Five local tests exercise real in-memory SQLite transactions but a simulated
D1 binding. Happy path: 13 binding batches, 101 SQL statements, 18 canonical
rows, representative named statements, one intentionally rejected transaction,
and complete row cleanup. Estimates: <2,000 rows read (repeated exact schema
guard), <150 indexed rows written, and <1 MB temporary storage; actual provider
metrics must be verified. One scheduled invocation. No account quota can be
assumed from these estimates.

Actual remote success would confirm D1 Worker primary sessions, exact
parameterized statements for the 18-table schema, wide integer and UTF-8
readback, rejected invalid timestamp with batch rollback, generated device
permission/rename/layout lease/revocation/no-resurrection statements, and
cleanup. It still does **not** qualify production runtime, transport
authentication, provider election/fencing/replication or independent
authority. The fixture cannot route a production operation.

References: https://developers.cloudflare.com/workers/configuration/cron-triggers/
https://developers.cloudflare.com/d1/platform/limits/
https://developers.cloudflare.com/workers/platform/limits/
