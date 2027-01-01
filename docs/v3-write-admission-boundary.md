# V3 native write-admission boundary (isolated evidence)

This documents a **remaining** safety boundary. The retired-lineage and native-floor
diagnostics are read-only local fixtures; they do not authorize a production
writer, establish hosted durability, or permit an application acknowledgement.

## Current incompatible revision models

The typed history registry in `server/cloud-typed-effect-registry-fixture.mjs`
has explicit legacy PostgreSQL cursor models: layout update/create +2 (effect
statement plus receipt insert); existing preference UPSERT for alert-read and
cloud-warning +3 (legacy insert/update statement fences plus receipt insert).
The calendar and ops totals legacy UPSERT models also use +3. These are exact
measured models, not portable defaults.

The separate V3 PostgreSQL fixture in `server/cloud-pg-v3-fixture.mjs` increments
its native revision once per successful mutating **named-operation transaction**.
Its existing `invoke` API does not expose an atomic pair of a selected effect
and its independent typed receipt. Calling two named operations separately
would create two native transaction boundaries (+1 then +1), with a possible
crash/uncertain-acknowledgment gap between them. Reinterpreting an accepted
legacy typed decision as a V3 operation, changing its cursor, or counting two
different transactions as one receipt would break its immutable proof.
The old typed-effect names are not V3 named operations.

## Required next distinct contract (not implemented)

A future versioned model, for example
`v3-native-tx-predecided-effect-receipt-v1`, must be separate from the legacy
codecs and histories. Start with one closed, explicitly authorized effect (such
as an exact existing alert-read preference update), not arbitrary commands,
security-sensitive delayed replay, or whole-application write admission.

A canonical admitted decision must bind:

- Exact namespace, migration and activation transfer, target owner/provider,
  epoch, schema, operation ID and request digest. An old ID cannot be reused
  with a different request or rebound to another authority generation.
- Independently retained exact native base revision, full canonical inventory
  digest, scoped predecessor, expected result and receipt digest, immutable
  reservation, prior accepted-decision digest, and independently verified
  encrypted accepted journal record and durability evidence.
- Exact V3 native transition model, in which this selected effect, immutable
  receipt insertion, and native guard revision increment happen in **one**
  native atomic transaction. Its expected delta is +1 only if that distinct
  transaction model is actually implemented and independently verified.
  The post-transaction canonical inventory must include the receipt.
- Fresh independent owner authorization for the exact operation and native
  authority/fence; a previously verified read-only diagnostic, room token,
  or cached permission is not admission.

There must be qualified exclusive ownership and a commit protocol preventing
stale writes across transfer, crash and network partition, with actual
provider-supported transaction/commit semantics. Checking authority before
and after a transaction body is not by itself proof of a commit-time lease.
If exclusivity or durable ordered history cannot be established, no writable
operation may be authorized. Recovery needs exact native receipt/result and
current accepted journal evidence; uncertain acknowledgment is never a new
operation, arbitrary replay, or proof of rollback.

## Verified local boundary

The native migration fixture retires both legacy PostgreSQL fences; it then
retains an exact active Supabase native inventory checkpoint **before** losing
the original terminal receipt. The read-only archived-lineage diagnostic can
observe the same current authority/journal and exact native floor without a
legacy database callback. It rejects an older restored native database and
subsequent native data revisions against that retained floor.

The added regression attempts a genuine V3 named preference mutation under
that otherwise matching observation when the original terminal store is
unavailable. The existing native authority callback rejects it; the native
guard and full inventory remain identical. Attempting a legacy typed effect
name through the V3 named dispatcher also rejects. The original runtime
authority gate is unchanged. A retained pre-outage native checkpoint is not
an independent durable journal of acknowledged writes.

The terminal archive's Cloudflare, Supabase and Turso fixture identities are
logical stores, not proof of independent supplier domains; Supabase and
Turso are correlated at the corporate-supplier level, and Cloudflare services
share Cloudflare. No supplier-independent election or full live coverage is
established by this test. No production route or new writer grant is supplied.
