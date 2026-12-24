# Read-only retirement continuation — isolated experiment only

This extends the single-witness migration proof, not the production router.
All tests use two disposable PGlite engines and one disposable SQLite
singleton; no provider clients, credentials or live state are used. There
is deliberately no writer activation/election/restore API.

After the existing v1→v2 exact CAS, the v2 authority remains
`migration_read_only`. Its prior native seal and canonical portable proof
are distinct evidence. Explicit confirmation must match source, epoch,
migration identifier, cursor and portable digest. Before work and at every
stage, confirm the exact existing authority. Read both PostgreSQL guards and
native/canonical inventories under fixed Neon then Supabase transaction/row
and application table locks. A guard must either match the prior frozen/
standby state or the exact retired migration floor.

Retire each local guard with a bounded CAS to the exact migration epoch
and migration-bound phase `retired_v2:<id>`. Never reset a guard, update an
application table, or acknowledge a retirement without independent
post-commit readback. A failed or lost commit acknowledgement triggers
independent readback only. It never blindly resends the retirement update.
A subsequent explicit call may continue only after fresh authority and
native/canonical proof confirmation.

Both independently verified floors are required in fixed-order locked
transactions before the *same* singleton witness row is changed by one
exact CAS to `retired_read_only`. Its epoch, source, migration ID, original
legacy body and portable proof remain unchanged. The new body still fails
the old parser and is never a writer authorization. A missing CAS ACK
requires exact independent readback; if unconfirmed, report it. Cold
inspection revalidates both local guard floors, native seal and canonical
proof, never trusts the terminal marker by itself. All status reports
explicitly remain ineligible.

## Partial retirement limitation

One retired floor is not a complete fence against catastrophic witness
restoration. The isolated regression deliberately preserves a previously
initialized old router, externally restores the old v1 witness mid-retirement,
makes its retired source unavailable and confirms that the old v1 router can
still elect the unretired standby and write newer data. This is a documented
limitation of old-runtime compatibility, **not** a proposed deployment
behavior. The v2 experiment cannot authorize writes at any stage; an old
legacy write changes the relevant native guard and data proof so even
externally restoring the stale read-only v2 marker cannot resume retirement
or overwrite that new data. Reconciliation of newer application generations
would need a separately reviewed protocol; it must not silently restore an
old archive or witness.

After both floors are independently verified (with no old legacy activity
able to change the exact seal), the tests demonstrate that a previously
initialized v1 router cannot elect either retired guard on restoring v1
and losing one provider. This does **not** prove resistance to a rollback
of all independent stores, arbitrary legacy software/privileged writes,
all possible migration races, or any future v2 writer. The system still
needs a verified fleet drain/compatibility gate and explicit safe cutover,
full distributed recovery/reconciliation design, real provider guarantees,
and independent review before deployment.

## Tests

`node --test cloud-witness-retirement.test.js` in the server directory:
- Lost PG commit and D1 CAS acknowledgement after commit, both independently
  verified, no extra retirement write; cold terminal receipt revalidation
  requires both guards; stale running v1 rejected with both floors.
- Partial retirement crash, real old-runtime promotion after external
  witness restoration in disposable fixtures; preserve new data and block
  stale recovery.
- Partial retry, unavailable witness/provider, final precommit ACK loss,
  explicit resumable completion without blind replay or duplicate floor writes.

The fixture module is not imported by any production router. Keep it
non-electable, and do not enable this sequence on live data.

## Exact legacy guard catalog qualification

The fixture's PostgreSQL proof additionally verifies the original function
definition from the existing `cloud-postgres.js` endpoint initializer,
against actual `pg_proc` catalog text and metadata. This includes exact
PL/pgSQL body, provider schema-specific search path, invoker semantics,
trigger return/signature, volatility, parallel behavior, and exact owner
matching the current fixture database role. It verifies the ordinary
permanent guard relation is in that same trusted schema and owned by
the same role; no rules, extra triggers, inheritance or incoming foreign
keys; row security is disabled; exact original column shape, NULL and
default/identity/generated semantics; exact primary-key constraint and
valid single key index; and exactly one guard row. Supported PostgreSQL
catalog variants express column NOT NULL constraints either in
`pg_attribute` alone (older versions) or additionally in `pg_constraint`
(v18 observed in the local PGlite fixture). Both require exact nullability.
A shared lock on the guard table supplements the guarded row and application
table locks during verification.

Local mutation tests alter the guard function body, owner, search path,
relation RLS state, index, singleton contents and column schema. Every
altered case blocks before attempting a retirement update or changing the
witness. This is deliberately strict and may reject a real deployment that
uses different legitimate roles or catalog versions; that requires
separate qualification. It does not claim resistance to concurrent
privileged function/schema alteration by a database administrator, nor
qualify production provider permissions or cross-cloud retirement.
