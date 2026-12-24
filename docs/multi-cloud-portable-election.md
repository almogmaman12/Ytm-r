# Isolated portable election protocol

**Experiment only.** This module is not imported by production routing and has
no production credentials, connection, activation configuration, witness
initialization, deployment command, or fallback witness. The existing D1
authority and PostgreSQL ownership protocol are unchanged. The current live
SQLite shadow manifest is non-authoritative and must not be treated as this
proof.

## Protocol

The experiment requires exactly one injected linearizable D1 CAS authority,
with readback and exact serialized compare-and-swap semantics. It uses an
isolated v1 authority shape with source identity, monotonically increasing
exact 64-bit epoch, phase (sealed or dirty), canonical previous checkpoint
(epoch, revision, schema version, table count, SHA-256 digest), and unique
transfer nonce. It does not read or write the production witness format.
A future deployment would need an explicit backward-compatible migration of
the existing single authority while old relay versions are fenced and
incompatible syntax is rejected. **It cannot create a second election row or
alternate authority.**

A cold start observes all four durable local guards and verifies the sealed
source or exact already-elected owner's activation state. Any missing
provider, unexpected active peer, newer epoch or mismatched receipt blocks
the cold start. A running previously verified coordinator can use the
identical certified **sealed** checkpoint when another provider becomes
unreachable. This relies on the single D1 authority's durability and
linearizable CAS, not on an eventually consistent cache or independent fallback
witness. A witness unavailable or changed at any authorizing read blocks
new operations. External rollback of the authoritative D1 database is not
a supported recovery method: a running process only has an observed
high-water mark and cannot detect an unobserved advance followed by an
external restore with inaccessible peers. Cold start requires all guards;
if all evidence is lost/restored, explicit independent disaster recovery is
needed, not automatic promotion.

1. An active owner holds a local guarded epoch already elected by D1. Each
   application mutation goes through the atomic ticket fence. The coordinator
   checks the live authority and exact activation receipt before dispatch.
   No application operation is automatically replayed on an ambiguous result.
2. Freeze captures a bounded consistent SQLite transaction containing the
   guard, receipt, portable schema and every row in all 18 tables, then
   computes the canonical digest. It atomically transitions the active
   guard to frozen **only if its epoch, revision, previous digest and empty
   ticket state still match**. A concurrent newer write increments revision
   and invalidates the freeze. Exact frozen data/guard are read back and the
   live authority rechecked; no witness readiness is published by freeze.
3. An independent replication engine must safely create a candidate
   standby at the exact frozen epoch/revision/schema/digest. This experiment
   deliberately does not implement that production replication/mutation
   path. Fixture-only replica preparation stands in for independent
   verified replication; portable application triggers otherwise prevent
   writes to frozen/standby tables.
4. Publish verifies the source is frozen with exact actual data and receipt,
   verifies at least one named standby has identical actual schema/data
   and guard proof, and uses exact D1 CAS to mark the epoch sealed. A dirty
   or merely copied backup never grants promotion. A lost publication ACK
   is handled only by exact authority readback.
5. Promotion requires a locally certified sealed witness and newly verified
   candidate standby (or the original frozen owner when resuming the same
   source). It consumes that exact sealed witness via D1 CAS into a dirty
   elected epoch one higher with a fresh transfer ID. Competing contenders
   cannot win this same CAS. A failed or lost response cannot authorize a
   speculative writer; validate the exact new witness and transfer ID
   before any local activation.
6. The candidate atomically verifies its immutable sealed guard and activates
   from the exact previous epoch/revision/digest/phase. In the **same provider
   transaction**, persist a local activation receipt with the transfer nonce,
   previous owner, previous digest/revision and new epoch. A missing guard,
   orphaned ticket or failed update prevents the receipt and transaction;
   a lost ACK requires readback recovery, not re-election or app replay.
   Immutable standby/frozen data must not be mutated without first
   invalidating its local guard. An administrator outside the protocol can
   bypass that assumption and must not be treated as a safe failover.
7. Recovery of a dirty elected epoch requires the identical live D1
   authority, exact local receipt if already activated, or the exact
   preceding immutable sealed guard if activation never happened. If
   freeze committed but its ACK was lost, re-verify the exact frozen data
   and receipt, then independently publish only after verified replication.
   No automatic thaw, no promotion of an unverified dirty epoch.

A previously authorized in-flight write can finish after a network loss,
but a new one cannot be dispatched with unreachable authority. Local atomic
fencing serializes freeze/write operations; the single authoritative D1 CAS
prevents a conflicting election. The fixture checks all mutation trigger
and table/index DDL, exact 64-bit encodings, actual full canonical row
digest, matching checkpoint fields, and exact activation receipt. SQLite's
provider transaction size limits still require dedicated scalable snapshot
and replica repair adapters; this prototype deliberately bounds one
single-transaction capture to fewer than 512 rows per table, 8,192 rows
total and 16 MiB canonical bytes. It is **not** a complete production
PostgreSQL/SQLite writer transition or data replication implementation.

## Verification

```sh
cd server
node --test cloud-portable-election.test.js
```

The four provider roles are simulated with four independent **real in-memory
SQLite** databases and a separate real SQLite database implementing one
atomic CAS authority (a D1 witness stand-in). This is not a live D1 binding
or real PostgreSQL/Turso provider transition. Tests verify four-role
takeover and failback with both PostgreSQL-role stores unavailable after a
certified sealed checkpoint, concurrent election contenders, lost CAS and
activation/freeze acknowledgements, receipt corruption,
unavailable witness, stale/corrupt/schema-divergent standby, restored stale
authority on cold start, revision race and maximum epoch. Production
eligibility is always false and no provider or user data is contacted.

## Remaining production gates

- Independent provider transport/transaction proof, fencing trigger
  installation, schema migrations and portable replication/repair for all
  supported tables and operations.
- Explicit backward-compatible migration of the **single** live D1 witness,
  retaining full high-water ownership evidence and rollout fencing,
  with no dual-witness fallback.
- Actual source/target adapters for PostgreSQL and D1 Worker/Turso across
  independently verified runtime outages and restart/commit ambiguity,
  including bounded snapshot capture, replication invalidation and quota
  reserves. No live destructive test.
- Independent code/security review and permission verification, with
  promotion disabled until the above are established. The isolated fixture
  must not be wired directly into existing production routes.
