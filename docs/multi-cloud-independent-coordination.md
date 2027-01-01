# Fixed native coordination: Cloudflare D1, Neon, Supabase

This module stages the independent coordination layer only. It does not
call the existing production router, provision authority, perform automatic
elections, install a lease, acknowledge writes or modify application records.
The existing normal-owner path remains unchanged; merely checking passive
coordination status cannot query or wake any voter. Two of these three
logical services are required for a *new pending-writer decision*, not for
normal operations by an already-authorized owner. This does not yet remove
legacy startup/witness requirements or prove continued owner authorization
during a partition. Genuine time/fence/journal guarantees remain prerequisites.

## Exact native factory

The existing isolated single-decree Paxos prepare/accept algorithm is
extracted unchanged into the reusable core, without SQLite or filesystem
imports. The native profile always requires a fresh exact accepted ballot
and value readback from a majority, and revalidates independently qualified
target data/fences for any adopted highest accepted candidate. A candidate
can only be an exact retired/sealed -> pending transition checked by the
existing authority journal parser. Current writer targets are Neon/Supabase;
no D1/Turso primary activation is admitted. A decision cannot activate a
writer, grant an ACK or authorize failover.

Fixed membership is Cloudflare, Neon, Supabase, under a coordination-specific
namespace derived from an independently pinned deployment identity. The
actual D1 endpoint hashes its exact configured account/database; native PG
endpoint hashes its actual pool host/port/database/principal. Resource digest
is not physical independence proof. Membership identity is immutable; refreshed
qualification digest does not generate a new slot. The pin binds the exact
committed, externally retained accepted-head digest, canonical prior authority
raw bytes, generation, next index and epoch. Qualification renewal changes
only the proof request subject. Never substitute a transient majority receipt
or a guessed/empty head for a committed head. The new generation/membership
must already be independently verified against that unique accepted head;
joint membership transition is not implemented.

Three trusted verifiers are mandatory: independently authenticated exact
membership/head/hosted scope, each resource-bound retained voter floor, and
exact candidate latest-seal/native-fence eligibility. Their accepted evidence
envelope binds kind, exact subject digest, evidence digest and a bounded
five-minute freshness window; the verifier must actually verify evidence
provenance/signatures and the independently committed scope. The interface
does not generate or elevate evidence, and no API or environment boolean
creates permission. Current production has no such qualified verifier or
authorized enrollment. D1 also requires an exact quota reservation callback.
Explicit election call only after real separately reviewed owner authorization;
never pass synthetic callbacks in production.

The result includes a canonical pending-election receipt digest over the
exact immutable slot, prior head, ballot, read-backed voting domains and
chosen validated pending value. It can be reverified with exact native
majority readback. Votes are durably stored by the acceptors; the receipt
itself is not declared appended to the independent accepted log. Retain
the exact receipt externally and bind it into the future durable accepted
ordered log. Later superseding ballot means earlier exact receipt may need
fresh same-value proof; never regenerate an alternate slot or alternate head.

## Later separately approved production-shadow provisioning

Do not run any migration in the current task. Required actual existing
provider resources/roles, after exact independent scope and budget review:

- Existing configured Cloudflare D1 database only (same hashed account/DB
  identity, one Cloudflare vote; never count DO/KV again).
  Fixed non-application relation coordination_private_acceptor_state,
  slot TEXT PRIMARY KEY NOT NULL, identity_raw TEXT NOT NULL,
  state_raw TEXT NOT NULL, WITHOUT ROWID, exact DDL as pinned by the
  D1 transport; no trigger, custom index, cross-table dependency or
  generic SQL API. Existing REST credential is account scoped, not a
  separate table-level grant. Do not mint another broad token. Existing
  trusted server boundary and actual restoration/quota behavior require
  independent proof. Current legacy D1 witness and application data
  remain unchanged.
- Existing configured Neon and Supabase native primary PG endpoints only.
  Separate schema ytmr_coordination_private, table acceptor_state, slot TEXT
  PRIMARY KEY, identity_raw TEXT NOT NULL, state_raw TEXT NOT NULL. Neither
  namespace nor relation participates in legacy app reflection or copy.
  Exact approved admin provisioning should separate DDL ownership from
  runtime role: schema USAGE and table SELECT plus column UPDATE(state_raw)
  for the exact restricted runtime principal; no runtime CREATE,
  INSERT, DELETE, TRUNCATE, owner, grant-option or broad permissions.
  Existing Supabase ytmr_live role may presently lack this access; do not
  assume or create an elevated token. Existing Neon credentials and role
  scope also need exact audit before admitting voting. Any owner-granted
  migration must explicitly install the exact independently pinned initial
  row, not infer missing rows or copy another voter state.
- Three distinct immutable voter IDs, namespace and generation, unique
  endpoint/principal resource digests, independently reviewed qualification
  and unique accepted-head proof precede row seeding. Existing legacy active
  owner is not a retired/sealed v3 authority, so no actual migration can
  derive a seed today merely from its current checkpoint. Unknown existing
  row, restore or missing proof means quarantine, never re-seed.

No paid provider, new service, cloud test, production mutation or manual PC
work is required by committing this code. Actual hosted scope, no-rollback
and restore/rejoin, physical fault-domain independence, independently
accepted durable ordered operation log, lease expiry and stale writer
native fencing must still be qualified before production authority. The
normal application remains on its already verified existing owner.
