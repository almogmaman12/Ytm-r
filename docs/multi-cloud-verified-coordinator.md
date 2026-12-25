# Independent witness coordinator candidate (isolated, never production authority)

The coordinator is a concrete crash-recovery protocol experiment using only one strongly consistent CAS namespace. It has no provider URLs, credentials, witness initialization, production router entry point, generic SQL, second lock, or fallback witness. All returned statuses explicitly contain productionEligible:false. No actual provider or production state changed.

## Authority identity and prerequisites

A preprovisioned read-only migration row must already exist in the **same authority namespace** as the retired legacy witness. Creating this row is intentionally not an API here: production adoption would require a separately qualified, reviewed same-row migration, retaining the legacy protocol identity and never silently enrolling a fresh namespace. The fixture sets its version 3 migration row at the advanced legacy retirement epoch (not the original legacy epoch), with exact version 1 witness digest and version 2 migration digest. A trusted retirement verifier must inspect and validate both durable legacy provider floors, the exact native and canonical data proofs, and the migration witness; the coordinator accepts no caller-provided arbitrary retirement proof. Its receipt binds namespace, migration ID, exact old/new witness identities, legacy epoch/source/checkpoint, both proved retirement floors and their proof digests. This fixture expects exactly the currently supported 18 tables and explicit schema version; unknown schemas need separate reviewed migrations.

The witness/adapter transport marker explicitly assumes strong primary-confirmed CAS, durability, and no storage rollback after acknowledgement. **This marker is only a synthetic contract assertion, not proof that any configured provider meets it.** The implementation detects rollback or same-index conflicts it has previously observed during the current process; it cannot detect a coordinated persistent rollback of the witness and local guard after restart without another independently trustworthy durable floor. Do not weaken the current anti-rollback model merely to enable cold startup. The design does not implement consensus or witness redundancy. Cloudflare D1 and a Cloudflare DO are not independent provider-failure domains. Provider failover of witness itself is not supported.

## Protocol

- Missing/corrupt witness or alternate namespace: protected; never initialize.
- Initial migration_read_only is not writable. The trusted verifier must confirm both legacy retirements; a dirty checkpoint, stale or unreachable legacy provider, mismatched canonical digest, incomplete schema, or partial retirement blocks this operation.
- Retired_read_only contains a bound immutable retirement receipt. Only the exact preverified retired checkpoint can seed a new candidate. A sealed authority after later activation/freeze can also elect a qualified, fully matching candidate. Before authority CAS, verify the candidate's exact local fence and complete canonical proof; during activation the candidate adapter repeats this check atomically.
- Transfer increments epoch and index monotonically and creates a fresh nonce-bound pending record via exact CAS in the one authority namespace. No writer is granted from pending until the exact same candidate has an independently verified durable activation receipt. Application writer activation must be atomic with the local guard update and receipt, rejecting stale epochs/bad digests or any other transfer.
- After lost CAS acknowledgement, the coordinator rereads the one authority and accepts only exact committed next state. After lost activation acknowledgement, inspect the candidate's local guard and receipt; if still sealed, later explicit recovery may perform the same guarded transfer, not elect someone else. Application writes must independently enforce active epoch and receipt in the same local transaction; the coordinator exposes no generic application write.
- A cold coordinator can verify the current exact active owner using the same witness and active local guard even while old PostgreSQL providers are inaccessible **only after the durable retirement proof has been published under the transport assumptions**. A pending/unavailable dirty writer cannot be replaced. A sealed source can be unavailable after a verified freeze receipt and exact authority publication, because it has been durably fenced; only a matching target with a complete canonical proof may activate.
- Freeze publishes nothing until the active provider's exact current epoch, receipt, revision and digest are frozen and the complete canonical digest is verified. Lost freeze acknowledgement causes local readback, never false authority publication. Target staging/replication is separate and must not overwrite active guards.
- No manual fallback, archive restore authorization, stale owner read grant, independent lock, or quorum claim exists. High-water rollback tolerance beyond in-process observations remains unproven and intentionally not claimed.

## Tests
Run node --test coordinator.test.mjs (Node 24). Tests use actual local in-memory SQLite CAS and transaction-enforced provider fixtures with 18 synthetic records and content hashes. They exercise missing witness, invalid/partial retirement, unreachable old legacy providers after full retirement, concurrent competing transfer, lost/failing witness CAS and activation ACK, dirty writer outage, stale/corrupt target rejection, lost freeze ACK, old writer fencing, forged activation receipt, witness outage, observed rollback, and alternate namespace/unqualified contract rejection.

Not yet qualified: provider nonrollback durability, provider application query/transaction compatibility, real retirement proof issuance, exact deployed migration transport, direct production integration, arbitrary witness/local state restoration, or live provider failure recovery. Maintain the existing protected behavior until those are independently verified. No production promotion is authorized.

## Schema and retirement bridge follow-up

The isolated coordinator and its mandatory independent high-water journal
accept only the exact current canonical schema version and number of tables.
Cold sealed metadata is explicitly report-only, not verified read or write
authority. Both bind the exact retired witness body digest as well as the
legacy and migration witness digests. A fixture-only derivation on the
existing v2 retirement implementation reads the exact final v2 row and both
locked, independently validated PostgreSQL floors. It returns a candidate
for a single same-row fixture CAS and no production activation API.
SHA-256 evidence binds bytes, but is not a signature or authorization:
the underlying transports/authority and retirement verifier must be trusted.

The independent high-water journal is not a second source of authority.
It preclaims the exact next state before the one witness CAS and accepts
only a matching committed receipt. Independent restoration or absence of
one store blocks the writer; a coordinated rollback of both stores across
a cold restart cannot be detected by these assumptions. See
[multi-cloud-high-water-journal.md](multi-cloud-high-water-journal.md).

## Isolated automatic recovery policy

The recovery controller selects from Neon, Supabase, D1 and Turso only when the exact current authority is already retired-read-only or sealed. It requires a healthy provider, fresh provider-reported verified quota, finite latency, reserved quota headroom, exact local guard and complete verified checkpoint. It ranks available capacity in coarse bands, then the preferred provider order. After selection, the coordinator verifies the exact authority bytes again and rechecks candidate observation freshness immediately before attempting the single authority CAS. A lost or uncertain CAS does not trigger an alternate election; the existing independent journal alone can recover its exact previously authorized non-retirement proposal. Active/dirty unavailable owners remain protected, and the controller cannot freeze an active owner or retire legacy authority itself. Failback requires an explicitly frozen, independently sealed current source and a fully staged target.

Tests exercise all four names with separate isolated SQLite fixture providers, the exact journal, stale/unknown quota, corrupted/lagging replicas, a dirty inaccessible writer, journal and witness outage, an interrupted legacy retirement, competing authority changes, stale evidence during seal verification and the previous writer fence. The cooldown is initialized conservatively after controller construction, but production persistent failover cadence, real provider adapters, verified migration and independent disaster-domain qualification are not implied. All results remain production-ineligible.

### Bounded paginated canonical capture

The isolated portable adapter now reads first pages of all 18 tables and exact schema/guard/receipt in one atomic transaction, retaining an efficient small-snapshot path. Larger tables continue via strict SQLite binary text keyset ordering, with exact identical guard, ticket count and receipt before and after every atomic page. Snapshot change, duplicate/out-of-order key, unsupported key type, stale revision, provider failure, time or budget exhaustion stops capture. The final exact schema recheck is required for a continued capture. The digest preserves the original UTF-16 JSON key sorting and hashes even where Unicode SQLite BINARY order differs. Default upper bounds: 128 rows/page, 256 atomic reads, 32,768 canonical rows, 16 MiB canonical bytes and 30 seconds with a trusted pre-dispatch permission callback; a remotely qualified transport must separately enforce response/time limits. Freeze verifies the exact captured guard before CAS and receipt identity again on sealed readback. A fenced writer advancing revision rejects a mixed-revision capture or stale freeze. Tests include >700 Unicode keys, 300 composite metrics rows with exact int64 values, a concurrent fenced write between pages, receipt and cursor tampering, and bounds. This is still isolated; it does not protect against privileged provider-side raw mutations or restore without revision/authority evidence.
