# Disposable one-shot D1 fencing transport fixture (not production)

This bundle contains only fictional data, no API tokens, network client,
production credentials, authority witness, or public SQL endpoint. It is a
test of a local data-plane fencing mechanism on a fresh, explicitly authorized,
disposable D1 database, not a production ownership/election proof.

## Reproducible offline build and local evidence

Requires Node 24 and the current reviewed repository server source. Run:

    node build.cjs /path/to/Ytm-r/server
    YTMR_FIXTURE_SERVER=/path/to/Ytm-r/server node --test worker-runtime.test.mjs

The test uses the existing Miniflare installation from
`server/relay-scheduler-worker`. It invokes the fixed scheduled handler with
actual local workerd SQLite D1 binding sessions, not fake batch results or a
remote provider. The Worker JavaScript is invoked from the test runner;
hosting the scheduled callback and its CPU/time/quotas on Cloudflare is
separate and unverified. Both original and dashboard-normalized fixtures
passed in local workerd (2/2). The dashboard variant differs only in the exact
line-ending representation of schema DDL captured and checked by the builder.
Do not mix the variants:

- `schema.sql`, `schema-statements.json` and `worker.mjs`: original schema.
- `dashboard-schema.sql`, `dashboard-statements.json` and
  `worker-dashboard.mjs`: LF-elided SQL for the dashboard's one-line field.

The builder imports and executes the repository's exact D1 application
migration, 54 fence triggers, activation/receipt CAS, guardedBatch open/close
SQL, canonical value compiler and freeze CAS in bounded in-memory SQLite.
Runtime fixture checks the 82 exact user schema objects (18 application
tables, six indexes, 54 triggers, guard/ticket, receipt and its own marker).
D1-managed metadata is excluded only for exact known table identity and,
for the local workerd `_cf_METADATA`, its observed exact DDL. No unknown
application or other provider object is ignored. Actual local workerd
rejected the initially flat exact schema/empty/preclaim criteria with
`Expression tree is too large (maximum depth 100)` despite successful
schema-only SELECT; the corrected builder creates a balanced AND tree retaining
all predicates. Every guarded runtime batch uses the complete exact schema and
marker test, never a generic SQL interface.

## Future one-shot hosted test, authorization required

Do not create any resource or deploy merely because this document exists.
Obtain owner approval for this separate temporary pair. Do not reuse the
previous scheduled app fixture, production D1 witness, existing Worker,
scheduler, database, API key, or authorization. Confirm free plan and provider
quota reserve, including enough room for one distinct new disposable D1 DB
and one temporary Worker with one trigger. Never add a payment method or
upgrade the plan.

1. Create a uniquely named empty disposable D1 DB and record its exact UUID.
   Verify its table inventory and absence of any application/witness schema.
   Prefer the matching one-line dashboard variant; execute its exact schema
   only in this fresh DB. DDL includes the synthetic local guard initialized
   to sealed standby epoch 9007199254740992. No real authority is created.
   D1 dashboard handling of compound trigger DDL has not yet been tested
   remotely. If the dashboard rejects it, do not weaken/modify schema or
   re-execute an uncertain batch. Inspect exact isolated state and report.
2. Choose UTC target minute at least 30–45 minutes after deployment/config
   to allow Cloudflare cron propagation. Convert to numeric epoch milliseconds.
   Verify empty app/ticket/receipt tables and 82 exact user schema objects.
   Use the newly created D1 UUID, not a random guessed database identifier.
   Insert exactly one marker after schema setup:

       INSERT INTO fence_capability_marker
       (id,purpose,database_id,target_minute,state)
       VALUES(1,'ytmr-d1-fence-capability-v1','DISPOSABLE_UUID',TARGET_MS,'pending');

   Substitute the dashboard-displayed UUID and target millisecond integer.
   Independently read back the marker (id, purpose, DB ID, target, pending).
   The UUID is nonsecret fixture correlation, not proof of provider binding
   identity by itself; verify the actual dashboard binding separately.
3. Deploy exact `worker-dashboard.mjs` to that separate temporary Worker,
   disable public workers.dev and preview URLs, no custom domain/route. Its
   HTTP handler always returns 404. Verify exact source hash/editor copyback.
   Bind only `CAPABILITY_DB` to the freshly created UUID. Set production
   nonsecret `CAPABILITY_DB_ID` to the exact UUID and
   `CAPABILITY_TARGET_MINUTE` to the marker's numeric value as a string.
   No secret/key or external service.
4. Save only one exact UTC cron for that date + minute (minute hour day month
   *). Read back the next event and confirm it equals the marker. There is no
   recurring test; the timestamp guard limits the callback to that minute
   and a strict 60-second start/120-second completion window.
5. After the event, read the marker directly from its exact D1 console.
   Only one verified state, target/UUID matching, completion within 120s,
   winner a or b, all seven flags equal 1 and exact frozen seal digest prove
   the test. Pending/running/blocked, a lost ACK or a timeout is uncertain
   or failure, not proof. Never retry an uncertain test.

       SELECT * FROM fence_capability_marker;
       SELECT CAST(epoch AS TEXT) epoch,phase,CAST(revision AS TEXT) revision,digest
       FROM ytmr_portable_writer_guard_v1;
       SELECT COUNT(*) n FROM ytmr_portable_writer_ticket_v1;
       SELECT transfer_id FROM portable_election_fixture_receipt;
       SELECT COUNT(*) n FROM ytmr_ops_prefs_v1;
       SELECT COUNT(*) n FROM sqlite_schema WHERE type='trigger';

   Expected verified values:
   - marker `state=verified`, activation/write/direct/rollback/stale/freeze/
     cleanup flags = 1, winner a or b, digest
     `5f2bb1e8b56d85d656c9fffeb35f3fbd2d2068d22acc356689a85b20ae590246`
   - guard phase frozen, epoch string 9007199254740993, revision string 2,
     same digest; no ticket; receipt transfer_id equals winner letter repeated
     64 times; preference count zero, exact 54 triggers. Also confirm all
     other 17 application tables empty. Receipt and marker are synthetic proof
     rows, not disposable app data.
   - inspect actual invocation status/CPU if available; free CPU budget may
     block the hosted test. Never upgrade or speculate that local test passed
     remotely.
6. Delete only the exact temporary trigger, Worker and database after
   inspection, subject to approved lifecycle. Verify original retained
   resources remain unchanged. No automatic production election or failover.

## Scope, budgets and constraints

The actual fixture demonstrates competing local activation CAS (exactly one
winner under two distinct primary sessions and exact standby proof), a wide
integer epoch above 2^53, direct INSERT/UPDATE/DELETE trigger refusal,
stale and frozen ticket rejection, atomic rollback on invalid later statement,
one authorized write and cleanup write with revision increments, local freeze
CAS and readback. Both contenders must clearly settle; a transport error is
not accepted as a losing constraint result. Wrong DB marker, wrong minute,
or duplicate invocation is denied.

Typical happy path under 30 D1 batch requests, fewer than 140 statements
(excluding schema setup), 82 objects, fewer than 100 modified rows/index
effects, well under 1 MB synthetic storage. Accounting for repeated exact
schema checks, reserve conservatively up to 250k row reads and verify actual
provider-reported metrics; estimates are not provider guarantees. Every
individual query is below the 100 KB SQL length limit. Unknown run/cleanup
acknowledgements fail closed.

This is still not production eligibility, external authenticated transport,
ownership witness qualification, distributed failure-domain consistency,
migration, failover, or disaster-recovery proof. This isolated local contract
cannot license a live writer or bypass the existing D1 authority.

Official references:
https://developers.cloudflare.com/d1/platform/limits/
https://developers.cloudflare.com/workers/configuration/cron-triggers/
https://developers.cloudflare.com/workers/platform/limits/

## Alternative local-only HTTP qualification

The two hosted dashboard-created annual triggers (Dec 25) initially displayed
the correct UTC minute, but fresh dashboard readback later showed no configured
trigger. Both disposable Worker/D1 pairs were removed; neither synthetic
marker recorded an invocation. This is missing scheduling evidence, not a
failure of the fencing runtime. Cloudflare documents propagation of cron
changes and a lag in event history:
https://developers.cloudflare.com/workers/configuration/cron-triggers/
The supported schedules GET API requires the corresponding authorized scope:
https://developers.cloudflare.com/api/workers/scripts/schedules/methods/get/

`worker-http-local.mjs` is a LOCAL-ONLY test wrapper, not a production route,
deployment target, scheduler, or general database interface. The dedicated
local test verifies the exact existing fixture/schema hashes, fixed POST path,
short target-minute window, ephemeral 256-bit challenge hash, DB identity,
absence of body/query input, and existing atomic claim. All returned HTTP
acknowledgements are deliberately non-evidentiary; only independent durable
marker readback proves success. Wrong binding/marker, duplicate invocation,
expired or malformed challenge leave the marker unchanged or fail closed.
No API tokens, real nonce, account identifier, live database ID, user data,
or remote configuration are included in these files.

An owner-approved future hosted test could evaluate official remote
development preview of only a fresh disposable DB, using scoped authentication,
exact database and preview binding, zero production bindings/routes, fixed
request budget and independently verified cleanup. However, the provider's
documentation does not establish zero public preview reachability or automatic
removal of every service resource for the exact account. Do not remotely
deploy this local wrapper without a separately reviewed, explicitly approved
hosted lifecycle and independently verified isolation/cleanup. Do not use
a dashboard cookie or new permanent token. The fixture remains off in
production, and local Workerd proof is not hosted qualification.

### Scoped scheduled-control alternative (not a hosted qualification)

The official [Workers roles](https://developers.cloudflare.com/workers/authorization/workers/) and [GET](https://developers.cloudflare.com/api/workers/scripts/schedules/methods/get/) / [PUT](https://developers.cloudflare.com/api/workers/scripts/schedules/methods/update/) schedules endpoints support **Individual Workers Editor**. This is narrower than Wrangler account-wide OAuth; do not use broad credentials. An operator must create and independently verify the exact disposable Worker and its one isolated D1 binding *first*, disable workers.dev/preview/custom routes, and approve a short-lived editor token scoped only to that Worker. No D1 REST or production Worker access is needed by the token. Never expose token material in screenshots, tool results, workflow inputs/logs, repository source or artifacts. If no secure handling path exists, stop. A protected main-only temporary Actions environment/secret and reviewed manual workflow may be considered with appropriate owner approval; no token is stored or workflow activated by this fixture.

The local `cron-scoped-client.mjs` only permits the named synthetic Worker pattern and exact one-shot pending marker, target between 45 min and 24 h ahead, fixed official schedules endpoint, explicitly confirmed installation and durable one-time claim before PUT. It requires GET empty then PUT the single exact schedule and independent GET readback; uncertain response does not authorize a blind retry or duplicate experiment. Cleanup is explicitly confirmed, GET first, remove only the exact schedule, confirm empty; unexpected schedules block rather than overwrite. `cron-scoped-client.test.mjs` uses an injected fake HTTP transport and actual independent SQLite preclaim; it makes no network requests. The hosted durable claim mechanism is not provisioned by this module. Cloudflare notes propagation can take up to 15 minutes and new events may take longer to appear, so the existing strict exact-minute marker remains mandatory. Revoke the token immediately after cleanup and independently verify temporary Worker/DB removal. This is not a proof of hosted runtime, quota or database authority eligibility.
