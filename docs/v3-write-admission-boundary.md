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

## Required production contract (not implemented)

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


## Closed +1 native preference transaction fixture

The separate `v3-native-tx-predecided-alert-read-receipt-fixture-v1` model is
now exercised in embedded PostgreSQL. It is not a reinterpretation of any
legacy accepted +2/+3 decision. It accepts only an existing strictly scoped
alert-read preference, preserves the other preference fields, and adds its
own immutable receipt in the existing private-config table. The native guard
revision advances once in the same actual PostgreSQL transaction as the effect
and receipt, with exact full-inventory checks before and after.

The bounded synthetic journal has a separate encryption key, HMAC receipt
key and owner-challenge key. An explicitly retained canonical seed/floor and
current external head pin are mandatory. The native adapter reads the exact
independently retained fixture pin before and after authenticating each
current journal record; a caller's matching pin by itself is insufficient.
The encrypted records bind the
activation claim, migration, namespace, transfer, provider, epoch, scope,
owner, native predecessor revision and inventory, prior accepted decision and
physical record digests, prior receipt, operation, reservation and full
expected post-state. Two accepted entries are tested with a real separate
SQLite journal file and a second local retained-pin SQLite file, with
monotonic pin CAS and both files reopened after a simulated lost native acknowledge.
An initially unpinned durable entry cannot materialize; withdrawal of the
retained pin during verification or after native receipt insertion rolls back.
A warm verified head refuses alternate coherent signed histories or rollback.
No new genesis is inferred over retained older V3 receipts.

The current native transaction verifies the accepted record, fresh exact
synthetic owner challenge and native authority at multiple boundaries.
The test intentionally withdraws evidence or owner authority after native
effect/receipt SQL and confirms the full native state and revision rolled
back. Lost application acknowledgement is recovered by exact current receipt
readback; the old operation cannot execute the mutation again. The optional
compound-specific local adapter allows only its explicit `loadPreferences`
synthetic named read, with no other named dispatch beside the closed compound
effects; the normal V3 fixture behavior is unchanged without this opt-in.

A separate explicit `v3-native-tx-predecided-mixed-preferences-receipt-fixture-v1`
contract extends the bounded local history to two closed effect types:
existing alert-read and existing cloud-warning enable (one known false
category becomes true; no notification delivery or unrelated preference
patch). Mixed records bind the explicit effect type in the operation, receipt
and fresh owner challenge, use a separate encrypted history/receipt namespace,
and cannot be admitted under the old alert-only contract. Old alert-only
binding, seed, canonical decision, ciphertext verification and owner MAC
remain compatible. Neither contract invents a new genesis over retained V3
receipts of the other.

Both mixed orders (alert-read then warning-enable, warning-enable then
alert-read) execute against actual embedded PostgreSQL, one under a
Supabase logical claim and one under a Neon logical claim (neither is a
hosted-provider test), preserving the other preference row and fields. The warning transaction rolls back if proof
is withdrawn after native effect or receipt SQL, requires its own fresh
mixed-domain owner MAC, and recovers a lost committed acknowledgement by
exact receipt readback without repeated SQL. Every successful distinct effect
advances exactly +1 revision. The independent local journal and retained-pin
files are reopened in both order tests. No generic preferences-write mode,
security-sensitive delayed replay, or application ACK is supplied.

**Remaining boundary:** the verifier uses local test keys, two separate local
files and a synthetic authority callback. Its native
database is embedded and this test does not reopen a persisted native primary,
establish an independent provider quorum/retention guarantee, or prove a
commit-time distributed lease. A new head whose predecessor has not yet
materialized fails closed; historical out-of-order replay, journal expansion
beyond two entries, cross-generation V3 lineage transfer, cloud-provider
transactions and application routing/ACK admission remain unimplemented.
No caller may infer production authority or acknowledged data durability
from this experiment.

### Physical accepted-head atomic slot (alert-only local contract)

The isolated SQLite slot now commits the exact encrypted V3 alert-only
record and authenticated accepted head together in one native transaction.
It verifies the complete bounded encrypted prefix using a detached codec
and a distinct slot key, checks exact predecessor CAS, and refuses a
different ciphertext even when its logical effect is equivalent. The
warm retained floor advances after known commit before simulated lost ACK;
a coherent rollback before readback therefore cannot admit a fork. Reopen
requires an independently retained exact physical head. Missing evidence
never automatically seeds a new accepted journal.

The integration reopens two separate local files (slot and retained pin)
and proves that embedded PostgreSQL cannot materialize without the retained
pin; committed native lost ACK is read back without replay. This is a
local atomic slot, not a distributed quorum or provider-level durability
guarantee. The mixed preference contract is deliberately excluded from this
specific slot version. It has separate isolated compound transaction tests.

### Persisted native read-only reopen

A separate explicit synthetic persisted PGlite lifecycle can reopen an
existing cooperative private temporary directory without recreating or
seeding it. The readback-only handle requires independently retained exact
native floor and current accepted pin, plus fresh owner proof. It validates
all 18 tables and the immutable receipt after lost acknowledgement, rejects
restored base after an independently observed post-state, and reports a base
without observed post evidence as pending rather than permission to replay.
Missing or invalid native markers and concurrent lifecycle claims are
protected. No production writer, hosted durability, adversarial filesystem
or abrupt power-loss guarantee is inferred. Existing in-memory fixture
behavior and mixed/alert contracts remain unchanged.
