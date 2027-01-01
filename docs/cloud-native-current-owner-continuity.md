# Native current-owner continuity boundary

This module is deliberately not connected to the server/router and does not
create or update any schema. No production owner changes. A pending majority
decision is never an active authority. Current legacy ownership is not an
independent grant. No D1 or Turso primary certification is implied.

The verifier consumes the signed canonical, resource-pinned
`native-current-owner-continuity-grant-v1` **only** for a separately and
durably finalized `native-accepted-active-head-v1` pinned to the preceding
accepted pending head and exact pending authority. The existing
`cloud-native-accepted-head-log.mjs` only finalizes pending heads; active
finalization, external retention/anti-rollback, independent grant issuance,
admission and renewal rules are missing. No signer is included. The verifier
must get its pinned Ed25519 key, active head and durable predecessor externally,
never from request input or current legacy checkpoint. A signed digest
describes evidence; it is not proof that the missing issuer actually has it.

A future separately approved native schema may contain fixed
`ytmr_coordination_private.current_owner_grant(namespace TEXT, generation
TEXT, grant_raw TEXT, revoked BOOLEAN, head_digest TEXT, epoch BIGINT,
PRIMARY KEY(namespace,generation))`, all NOT NULL; grant_raw canonical signed
envelope. Runtime SELECT-only plus schema USAGE, no updates (including column
grants), ownership, public/API access, DDL or grant option. This is not part of
the existing Supabase two-empty-table proposal. Admin/issuer revocation and all
activation/transfer/seal paths need native atomic fencing under the identical
transaction-scoped advisory lock (domain-separated hash of namespace and
generation). The current active owner's normal path calls no remote voters.
The native lock pins exact grant row and grants no right to renew, create,
retry, or bypass old ownership. Observed missing, conflicting, revoked or
backward-clock state poisons this verifier instance. Cold-start rollback
protection still requires independently retained live floor/anti-rollback proof.

A future trusted operation adapter may call `checkInsideTransaction(q)` after
writing the exact deduplicated, recoverable journal+app effect in the same
branded, active native PG transaction. The method checks native primary,
read-write, synchronous commit, exact pinned current login role digest and
non-elevated SELECT-only schema/table/column privileges (including denial of
PG17+ MAINTAIN privileges; older PG versions do not have that permission),
exact owner+epoch+head+signed grant, native
clock and authorization deadline; returns only a pre-COMMIT observation, never
an ACK. `inspect()` performs the same check with no app or journal writes.
It does not schedule calls or take a quorum. The lease is capped at 30s;
uncertainty <=250ms and assumed commit bound <=5s. Those numeric bounds are
signed assertions, not measured guarantees. No lease self-renewal.

**Required before any mutation or application ACK:** approved independent
active-head finalization+issuer+external floor, native role/DDL/pinned trigger
and exact monotone revocation enforcement, commit-time mandatory lease/fence
for every write path (including raw, maintenance and bypass), trustworthy
cross-domain bounded clock/rollback proof, non-overlapping grant/election rules,
independently established worst-case commit latency or native equivalent, and
canonical durable replayable write journal. PG deferred constraints fire
before actual durable COMMIT; a statement/trigger or client-side deadline alone
cannot enforce an absolute physical deadline under process/DB stall or
uncertain ACK. SQLite/D1/Turso statement-time clocks provide no stronger
proof. Even if deferred barriers are implemented, the new writer must not be
activated until predecessor expiry/retirement is proved under the same clock
bounds and old in-flight commit safety is established. Unknown COMMIT never
authorizes retry. No such provider proof or deployment is claimed here.
