# Isolated single-witness migration bridge (non-electable)

The only existing authority is the pre-provisioned D1 singleton
`ytmr_writer_v1` row `id=1`. This experiment accepts an injected
primary-confirmed raw-read/exact-CAS fixture transport; it does not construct a
provider client, create a witness, route requests or authorize writers.
There is deliberately no production activation flag.

## Protocol

1. Read the exact old serialized JSON body. Accept only the narrow existing
   fully sealed PostgreSQL state with recognized source, valid epoch/cursor,
   18 tables, native digest, verified timestamp and bounded legacy history.
   Missing, dirty, unknown or malformed state is never initialized.
2. Obtain both PostgreSQL transactions via the fixture capture adapter, in
   fixed Neon then Supabase lock order. Verify native digest/frozen owner and
   exact standby guard, then obtain independent canonical portable inventory
   on each. Both must match. The portable digest is **not** the legacy
   PostgreSQL digest. Keep the original native evidence intact.
3. Preview a compact confirmation tuple: source, old epoch, exact cursor,
   native digest and portable digest. A subsequent migration requires
   explicit confirmation of this exact tuple and recomputes both proofs
   under both locks. A stale confirmation has no side effect.
4. Build the terminal read-only v2 marker, with monotonic string epoch,
   prior exact raw legacy body, portable checkpoint, unique migration ID
   and timestamp. The v2 epoch is intentionally a decimal **string**;
   the legacy loader rejects it. Top-level legacy cursor and digest are
   absent. This is not an active v2 writer/ready seal.
5. Re-read the single authority before the CAS. Execute exactly one atomic
   compare-and-swap of the same preexisting row with byte-identical old
   body. Never create a second witness, seed a missing row or retry a
   possible commit. An independent primary read of the exact candidate
   confirms even a lost ACK; an unavailable or differing read yields
   unconfirmed. The local guard readbacks and transactions must also
   complete; a late failure remains unconfirmed, never authorizes writes.
6. A cold read of a v2 marker must revalidate its strict schema, nested
   legacy seal, monotonic epoch, both native guards and exact canonical
   inventory against the stored proof. Recheck the same immutable witness.
   It reports read-only status only. There is no recovery/activation API
   and the v1 router may not parse the new shape.

The fixture transport tests the existing SQL semantics using real in-memory
SQLite and the actual legacy ledger parser/CAS over a stubbed local HTTP
response. The integration test uses actual PGlite on both PG provider roles,
the existing PG replication and guard triggers, and the real portable
canonical inventory while both transactions remain open. It deliberately
loses the CAS acknowledgement after the SQLite commit. A stale legacy
CAS and direct legacy app write both fail; cold v2 inspection succeeds
only while both native and canonical proofs agree.

## Remaining limitations: do not deploy

The migration bridge is not a complete four-provider election or retirement
protocol. A catastrophic external restoration of the single witness row to
its exact previous v1 body could leave the old guards apparently valid, so a
newly restarted legacy relay cannot detect that old witness from its own
guard evidence alone. The test explicitly reproduces this. Once the
experiment has observed v2 it rejects a different raw witness in-process,
but this is not durable rollback protection.

Before activation, design a durable retirement fence in both old PG
providers whose state cannot match **any** legacy witness, with safe
partial-write/crash handling. There must be no window where an old
legacy process can consume a stale sealed generation after retirement,
including lost acknowledgement and witness restore. This requires a
reviewed staged protocol, exact local guard transaction semantics,
proofs of both retirement commits, and an explicit availability tradeoff.
Do not implement automated restoration of v1 authority or progress to
v2 writes on ambiguous retirement evidence. This fixture changes neither
PG guard, grants no new election authority and cannot meet those stronger
production guarantees.

The operator also needs independently verified four-provider schema,
write transaction, replication and ownership proof, secure deployment
coordination and rollback procedures; the canonical portable checkpoint
is not sufficient. The current PG router and production D1 witness remain
unchanged. No credentials, live database calls, group changes or provider
mutations are present in these tests.

### Additional retirement regression (fixture only)

After obtaining a read-only v2 authority in an isolated dual PGlite fixture,
an experimental retirement guard advances the native epoch and sets an
incompatible non-writable phase bound to the exact migration ID. The test
revalidates the native and portable digest before the update and observes
the exact guard after commit; before each step the single witness must
still contain the read-only v2 body. A synthetic D1-only restore of the
older v1 body after one guard and after both guards have retired causes a
fresh real legacy router's initialization to reject the fence. The fixture
also verifies original data survives and direct writes remain fenced.
No activation, production retirement DDL, automatic repair or rollback API is
provided. This does not prove recovery of a live v1 instance under every
partial-retirement race, or safety after restoring all stores to old data.
