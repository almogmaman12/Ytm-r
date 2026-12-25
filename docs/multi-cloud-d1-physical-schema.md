# D1 hosted physical schema compatibility

D1 and upstream SQLite do not have identical runtime limits. The current
[official D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
include a 50-byte LIKE/GLOB pattern, five SELECT terms in compound statements,
and 100 bound parameters per query.

On December 25, 2026 an isolated real Free-plan D1 database accepted all 18
application CREATE statements, but a synthetic all-table insert batch failed
with "LIKE or GLOB pattern too complex". All 18 table row counts remained
zero after that unsuccessful batch. Individual hosted queries accepted a
50-byte GLOB pattern and rejected 51 bytes; five compound SELECT terms worked
and six were rejected. No production database was queried or changed.

The original timestamp check for the nullable phone-layout lease uses a
65-byte pattern. The D1 physical schema now uses two anchored shorter
patterns, an exact length, date validation and range checks. No date, time,
precision or nullable rule is weakened. The maximum literal GLOB pattern in
new D1 DDL is 42 bytes. The logical canonical schema version is unchanged.
Turso's existing exact DDL is deliberately unchanged, because replacing its
physical layout or loosening exact schema verification would risk the real
historical replica and archive.

Schema verification and prospective shadow/fixture provisioning select the
exact physical dialect, and reject mismatched definitions. In particular an
existing D1 table with old DDL is never silently dropped, rewritten, or
promoted. There is no production D1 application migration in this change.

The bounded named-operation and canonical backup paths continue using
provider-specific statement builders. Local tests inspect generated DDL and
exercise invalid timestamp checks directly against SQLite. Actual remote D1
console SQL compatibility is a separate layer from real Worker-bound atomic
application transport, replication, and writer authority qualification.

## Remote verification after correction

The same disposable empty phone-layout table was replaced with the exact
provider-specific generated DDL. All 18 canonical table upserts succeeded
on hosted D1 and an independent query confirmed exactly one row per table.
Readback preserved the integer and JSON integer 9007199254740995, Hebrew
Unicode, an exact six-digit fractional UTC timestamp, and listening/request
counters. A negative multi-statement batch first attempted to change a
synthetic device row and then supplied an invalid 24-hour lease. D1 returned
a CHECK failure and both preexisting synthetic values remained unchanged.
This is a real hosted-console test, not a claim that Worker session.batch
transport, real application use, or production promotion are qualified.

Named-operation SQL emitted by the repository's Cloudflare D1 adapter was
also executed with fictional literals on the same hosted fixture:
device insertion, calendar permission, rename, layout write and lease read,
revocation and delayed permission update. A runtime-generated six-digit
fractional UTC lease was accepted, and the revoked device remained absent.
The disposable database was then deleted by exact identity and original
inventory verified (two existing databases unchanged). No provider tokens,
production rows, or additional persistent resources were created.

## Local Workerd primary-session integration

The actual local Workerd D1 primary-session binding creates an internal `_cf_METADATA` table after first-primary session access. The isolated portable election refuses unknown schema objects, and now accepts only the observed exact provider-managed metadata definition in D1, plus the existing D1 internal `_cf_KV` table identity. Turso does not receive either exception; malformed metadata, unknown tables and lookalikes remain rejected. No production qualification is inferred.

The full local Workerd test exercises repository migration, all 54 fence triggers, real atomic D1 session batches, wide epochs, stale/frozen/missing guards, rollback, uncertain acknowledgements and persistent runtime restart. A second workload uses all nine existing named services, populates 16 of the 18 tables through service calls, and fills the two remaining tables with guarded canonical synthetic fixtures. It verifies every table, exact canonical snapshot and readback after an actual local Workerd restart, no raw query fallback, cross-scope isolation, read-only named query revision and freeze rejection. This is local Workerd, not remote D1 or independent authority enablement.
