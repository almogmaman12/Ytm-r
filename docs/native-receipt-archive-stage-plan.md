# Immutable legacy receipt archive staging plan

This source-only plan reauthenticates the exact encrypted historical segment
and every embedded legacy receipt against the existing strict candidate
helper, including nonoverlapping revision intervals. It exposes fixed
preflight, single INSERT and postflight statements plus exact result
validators. There is intentionally **no executor, router integration,
authority callback, publication, compaction or application ACK**.

The source capture is an already verified frozen legacy owner seal. Staging
is a new write: the real legacy router must first independently verify the
exact source owner/resource/epoch/revision/digest, retain exclusive native
guard, and commit the normal same-owner witness CAS to the next epoch. It
must set the actual native writer epoch, then execute all plan statements
within that single guarded native transaction. The plan's local evidence
does not establish source membership, grant the CAS, or authorize any
transaction in a hosted provider.

The preflight locks/checks the native guard at that expected active next
epoch, prior revision and source digest. It checks exactly the original hot
UUID rows/ciphertexts and proves the segment row absent. The single INSERT
selects only when all those exact originals still match canonical JSONB and
the configured writer epoch matches. Existing segment names are never
overwritten. No original UUID row is updated/deleted, and unrelated rows
are untouched. The actual legacy BEFORE STATEMENT trigger advances revision
once and clears digest; even a zero-row or conflicting INSERT can run that
trigger, so any verification failure must roll back the entire transaction.
Postflight confirms all originals remain identical, segment exactly equals
the immutable encrypted value, and the active guard revision advanced by
exactly one. Never retry a lost/unconfirmed commit or treat an existing
segment as a new staging admission.

## Explicit publication blocker

The existing archive publication verifier requires staged checkpoint to
have the **same epoch and authorityDigest** as the source checkpoint.
A legacy frozen-to-write CAS necessarily advances the epoch; the later raw
sealed witness digest also changes with the checkpoint. Thus a successful
legacy stage cannot satisfy that verifier as written. The original
historical source seal and exact next active transition, stage receipt,
new independently verified sealed checkpoint and copies need a separately
reviewed authenticated **same-owner cross-epoch lineage** contract.
Do not edit the old publication verifier into accepting an arbitrary later
epoch or fabricate matching digests. This plan does not do so.

A qualified publication must authenticate the exact staged checkpoint,
independent durable copies/readback, signed immutable binding and recovery
custody. Existing UUID reservations stay in place. No pointer replacement,
deletion, count/cap change or ACK is authorized before that complete proof
and all live readers support the archived pointers.

The targeted test executes the actual legacy PG statement trigger in a
local PGlite database, including preflight/INSERT/postflight and rollback
on conflicting source row or segment. It proves the local atomic statement
plan only. No provider connection, live data, credentials, production
write, archive publication or hosted certification occurred.
