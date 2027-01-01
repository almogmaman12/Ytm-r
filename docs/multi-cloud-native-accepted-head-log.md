# Native accepted-head finalization, independent PG transport

This is one concrete native PostgreSQL append-only transport for the next
pending-election decision of the fixed native coordinator, not application
authority or an automatic journal/lease migration. It consumes the actual
branded native coordinator's exact current quorum receipt, the existing
privately branded AES-GCM archive codec (identical existing HKDF and wire format), an independently pinned Ed25519 *public* verifier,
and exact independently durable archive readback. No private signer key,
additional provider, new credential, DDL, production route or default
activation is introduced.

## Semantics
- Current independently retained predecessor is mandatory: precise authority
  index, authority raw digest, immutable accepted head raw bytes and digest.
  It must match the coordinator's externally proven prior accepted head and
  retired/sealed predecessor. An active legacy checkpoint is not a genesis
  or a substitute for that head. Missing or restored/deleted state fails
  closed; this adapter never initializes or repairs it.
- The pinned log endpoint is an existing actual branded Neon/Supabase PG
  primary *other than the prospective writer*. It is independent of the
  candidate owner in logical resource identity; actual fault-domain and
  restore/no-rollback qualification remains external. Only one PG log
  transport is implemented, so if that independent PG endpoint is offline,
  finalization may remain pending even if the election quorum was reached.
- Seal exact receipt once using the existing archive codec and its distinct
  context; retain exact ciphertext across ambiguity. The independent
  archive publication must already be authenticated, durably persisted and
  read back under another fixed voter/resource identity. A periodic snapshot
  or hash-only archive is not enough. The separately reviewed external
  verifier signs the exact canonical evidence body binding slot, membership,
  prior head, candidate/receipt/ciphertext, archive publication/resource,
  destination log resource and bounded freshness. The module only verifies
  Ed25519 signature against its independently pinned public-key fingerprint;
  no signer is created. A future admitted caller must use genuine evidence,
  not local/test signatures.
- Finalization verifies the actual native election quorum receipt and archive
  before mutation, uses a primary-confirmed synchronous PostgreSQL
  transaction, checks exact retained predecessor, appends one immutable next index with
  native conditional insert and uniqueness. Plain SELECT plus unique
  conditional INSERT avoids FOR UPDATE and requires no UPDATE privilege. It separately reads
  committed row, checks current archive and native decision again. Any
  lost/ambiguous commit is not resent. Exact stored signed/encrypted bytes
  can be read later without querying any voter quorum. A historical read
  confirms only locally durable log bytes and authenticated proof, never
  current archive availability, current ownership authorization or ACK.
- This is not a lease. Ongoing current owner may in future use a previously
  accepted active grant and independently verified durable operation journal
  without a fresh majority only while conservative time/fence/authorization
  guarantees hold. This transport finalizes a pending election, does not
  activate writer, issue lease or enforce native commit-time expiry. Existing
  normal owner stays on unchanged legacy guarded path. A live active grant
  and native commit-time fence must be separately implemented/qualified.

## Later explicitly authorized provisioning only
Fixed relation ytmr_coordination_private.accepted_head_log is outside every
legacy application discovery/replication namespace. Required native table
columns: namespace TEXT NOT NULL, generation TEXT NOT NULL, idx BIGINT NOT
NULL, authority_digest TEXT NOT NULL, head_digest TEXT NOT NULL,
record_raw TEXT NOT NULL, PRIMARY KEY(namespace,generation,idx).
A trusted admin performs exact reviewed initial row provisioning only from a
genuine independently committed authoritative head. Runtime use should have
schema USAGE and table SELECT/INSERT alone; no UPDATE, DELETE, TRUNCATE,
DDL/ownership, grant option or broad credential. Check immutable role scope,
primary routing and restore behavior. The fixed transport does not execute
DDL or insert the retained predecessor. Budget is independently reserved
for the exact read or append (two log transactions, at most one row insert),
plus separate existing native election/archive evidence reserves. No resources
or usage are created by committing code.

Actual hosted active authority, accepted multi-slot ordered operation log,
independent archive transport for per-decision ciphertext, epoch/lease
enforcement and application ACK are still not qualified. This supplies a
real reusable append/finalization boundary, not a claim they already work.
