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
