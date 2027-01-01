# PostgreSQL independent acceptor transport
This native transport binds exactly the existing cloud-postgres.endpoint
branded Neon or Supabase transaction transport. It does not connect at
import, install tables, add an env flag, poll providers, modify legacy
ownership or authorize production. No credentials or deployment changes are
needed merely to commit this code. Do not call it in production before
reviewed native provisioning and independent scope/rollback/lineage qualification.

The exact pinned identity binds provider, domain label, voter ID, namespace,
generation, membership digest, retired genesis/head pin digest and slot.
A future owner-authorized migration must provision a separate table in the
dedicated schema ytmr_coordination_private, with the exact
externally accepted identity and initial state; missing rows never seed.
Required relation: fixed ytmr_coordination_private.acceptor_state, slot text
primary key, identity_raw text not null, state_raw text not null.
The schema is outside both legacy application schemas (public/ytmr_live)
and the name cannot match legacy ytmr_*_vN discovery. Legacy copy/install
must never discover this table. The existing restricted Supabase endpoint
may not yet have table-specific access; future reviewed provisioning must
grant only necessary narrowly scoped access, not broad credentials.
No migration SQL is executed or bundled by the adapter. Review native role
ownership, restrictions against ordinary DML/delete/recreate, durable provider
restore/rejoin semantics and immutable accepted lineage before provisioning.
Application roles should not gain generic update/delete privileges on voter
state; the existing endpoint's qualification for other data is not proof of
this role qualification.

Constructor requires a retained exact state from independent durable proof,
an independent floor verification callback, and a closed typed encrypted
candidate validator. Proof checks run before and after provider operations.
The adapter does not produce those proofs or accept a boolean setting as an
authorization. It checks native primary status and uses synchronous_commit=on,
row locking, exact identity + predecessor CAS, bounded state, monotonic
promise/accept identity and separate committed readback. The transport
accepts no SQL, role/table name or DB URL. A lost/unknown COMMIT ACK is never
resent: the proposer must recover via exact native read-back or a subsequent
higher ballot using the consensus protocol. Warm rollback/conflict poisons the
adapter instance; cold restoration older than independently retained floor
is rejected. Privileged simultaneous provider rollback beyond externally
retained proof is not detectable by this transport alone.

Two PG products must not be assumed independent solely because names differ.
Actual single-decree quorum/membership, inter-domain durability, accepted
ordered journal and safe native fencing are still mandatory. This adapter
grants no application ACK or authority and does not replace legacy guards,
witness, or independent_required admission. Local integration testing uses
real PostgreSQL semantics in PGlite and the same branded endpoint; it is not
hosted provider certification. Candidate cap is 128 KiB; reject above cap
rather than truncate.
