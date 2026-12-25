# Hosted Turso console qualification (isolated synthetic data)

December 25, 2026: an independently authenticated existing Starter Free
organization showed its only application database, sufficient included
capacity and projected $0.00 invoice. No new organization, group or API token
was created.

One disposable database in the existing default group was created exclusively
for synthetic testing. The exact current Turso physical migration (24 SQL
statements) created 18 application tables and six indexes. All 18 synthetic
rows were inserted and independently read back, including signed int64
minimum/maximum, an integer beyond JS safe precision, Hebrew JSON,
and a microsecond UTC timestamp. An upsert/RETURNING worked. Invalid JSON
failed its constraint and remained absent.

**Important negative finding:** the dashboard SQL console refused explicit
non-trailing BEGIN/ROLLBACK transaction statements. Executing two INSERTs
with a duplicate primary key in a single dashboard "Run all" operation
reported UNIQUE failure, but independent readback found the first inserted
marker persisted. Do not treat this UI surface as an atomic transport or
use it to qualify production writes.

The application uses a separate Hrana HTTP transaction adapter with
BEGIN IMMEDIATE, conditional statements, COMMIT/ROLLBACK and close, not the
dashboard console. Eleven actual Turso capability operations were previously
verified, but an exact remotely authenticated full-app Hrana batch still
requires safe isolated provider qualification and a scoped ephemeral
credential. Do not infer either failure or success of Hrana from the
dashboard-only result. Do not relax the existing scoped test identity,
configuration, quota or transaction safeguards to achieve a passing report.

Only the disposable database was removed afterward. Actual provider
analytics for that temporary test database: 648 rows read, 70 rows written,
122.88 KB storage, zero syncs. The original application's database stayed
active with its previously observed counters unchanged; projected billing
remained $0.00. No production rows were accessed.

## Bounded candidate configuration correction

The documented Turso Platform API configuration endpoint supports a maximum size and a deprecated attachment flag. The isolated preflight now permits one exact synthetic-candidate-only PATCH when the first configuration read is available, all access/delete-protection flags are explicitly false, and the candidate, group and full inventory still match the acknowledged creation. After an acknowledged repair it independently checks identity/inventory again and requires the exact original strict configuration readback before issuing a short-lived database-only token. No existing database gets a configuration change; missing, denied, ambiguous, inconsistent or unsafe evidence remains blocked. A persistent identity mismatch prevents deletion as well. The by-name management API is not transactional identity CAS; isolation depends on the new random name, fixed request and independent provider readbacks. This change is tested with synthetic management responses only, not a hosted run. Sources: https://docs.turso.tech/api-reference/databases/configuration and https://docs.turso.tech/api-reference/databases/update-configuration.

## Explicit v2 administrative qualification (default off)

The second isolated proof accepts only the authenticated v1 terminal result for a configuration-unconfirmed attempt, zero data batches and independently verified disposal. It binds the new encrypted proof to the exact prior marker without changing that marker. Its separate non-application-shaped metadata table permits one atomic claim and cannot be rerun after a missing/uncertain acknowledgement; no data-plane request can run for an unconfirmed claim. A fixed 36-batch combined synthetic rehearsal verifies 18 application tables, 24 application batches, then 12 fencing batches (exact wide epoch, one synthetic CAS winner, stale/frozen/unfenced rejection, verified rollback and ticket clearance). The fence phase requires the exact empty application schema in the same transaction before installing any test-only triggers. Success also requires independent exact disposable database cleanup; proof is not production election eligibility.

The reviewed administration entry is unavailable unless the operator explicitly sets `CLOUD_TURSO_SYNTHETIC_V2_TEST=1` for a specific qualification. The old v1 test flag must be off. It runs asynchronously once after HTTP binding, never from liveness or a public route, with fresh independently verified free usage, a conservative 100,000-row headroom in each direction on top of ordinary quota reserve, hard 64 local data-plane/proof request cap, bounded responses and 25% local budget reserve, per-batch metering, and short-lived candidate-only token. Management verification calls are separately fixed and bounded. Optional Turso qualification, backup/replica checks and shadow maintenance defer while this finite task runs; normal application authentication, data, ownership and the protected recovery path are unchanged. Clear the flag after the exact result; do not retry on unknown creation, dispatch or cleanup. No authority activation or production data migration is performed by this test.

Hosted attempt on 25 December 2026 at 14:21:23 UTC (Render deploy dep-dcn7nifb9u1s73baj9lg, commit e1e43a13): blocked `test_database_configuration_unconfirmed`, cleanup verified, zero tables and zero data-plane batches, no fencing proof. The separate v2 attempt was disabled without a forced second deployment. The provider configuration could not be verified even with the bounded remediation path; no token or data-plane transaction was authorized. A separate optional `CLOUD_TURSO_SYNTHETIC_V2_REPORT=1` mode reads only the authenticated previously stored proof, with a hard eight-request local bound, only SELECT statements, no candidate creation or replay, and fixed enum configuration diagnostics. It is mutually exclusive with testing.

Actual read-only stored evidence log at 14:26:55 UTC confirmed endpointStatus available, sizeSyntax invalid, sizeWithinTestLimit unconfirmed, allowAttach absent, blockReads false, blockWrites false, deleteProtection false. The report flag was saved disabled after this read. The officially documented attachment setting is deprecated but absent is not evidence of disabled attachment; a database-scoped token cannot independently establish the missing provider storage limit. No documented alternative hosted Platform API can attest both values for the same candidate. Keep the v2 attempt terminal and do not enable or recreate until independently verified provider evidence exists. References: https://docs.turso.tech/features/attach-database and https://docs.turso.tech/sdk/authorization.
