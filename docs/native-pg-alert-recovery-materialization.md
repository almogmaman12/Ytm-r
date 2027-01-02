# Actual staged native PG recovery-only mark-read

No production path, provider call, signer, key creation, native activation,
DDL or authority transfer is wired. This source requires the separately
reviewed actual recovery Worker and versioned authority contract. The local
PGlite test on the Codex handoff verifies native materialization only. It does
not qualify a hosted database, physical deadline, ordinary ACK or all four
providers.

This Jan 2 source-only rebase preserves the current hosted DO qualification
module hashes. The existing pinned opaque DO protocol and app-log Worker do
not accept recovery-mode evidence yet. The previously reviewed transport
reservation extension and Worker recovery transition/storage files must be
rebased, tested and qualified separately after the current hosted DO test.
The adapter cannot activate or transfer authority by itself and no live
caller exists. A valid named-batch grant or SQL-quorum slot is explicitly
ineligible for this alert-only recovery path; admitting it would mix effect
domains and receipt semantics. Cross-domain recovery needs separate trusted
qualification.

The original accepted intent must have an immutable signed admission
reservation before the DO append in recovery-enabled mode. The Node transport
requests the exact candidate and independent Ed25519 admission proof on an
initial intent append only. Worker recovery-enabled validation is mandatory:
a caller without reservation cannot bypass it. The native original PG
preflight uses one actual current-owner endpoint, locks its existing guard,
captures all 18 canonical portable tables in bounded pages, verifies the exact
externally retained predecessor checkpoint, validates the scoped preference,
requires absent shared UUID receipt and receipt count <512, then computes
separately keyed opaque predecessor/capacity/effect commitments. It returns
only an unsigned reservation candidate to the independent signer. No data
mutation or local reservation row is created. The global accepted slot and
signed reservation reserve the one logical receipt capacity; all other app
effects must be journaled/blocked while open. A legacy unjournaled writer
would violate this assumption and must be retired before activation.

The recovery reader uses only a fixed read-only DO key and exact endpoint,
pinned authority/app/recovery identities, fresh signed external authority and
app latest floor, authenticated native response, actual durable recovery_active
and target_ready history rows, verified signed recovery grant/transition,
original encrypted intent and immutable signed original reservation. Only that
actual exact current read creates an in-process private admission brand.
A retarget, stale old authority, missing reservation/marker, wrong proof,
scope, UUID, checkpoint, resource, epoch, expiry, rollback, or unavailable
DO rejects. No old DB is queried.

The actual native adapter accepts one branded Neon or Supabase endpoint,
not a legacy router or D1 witness. It independently verifies the same
pre-intent portable 18-table checkpoint at the sole surviving target, exact
current target epoch, relation/column/trigger/function fingerprint (attached exact function OID, unconditional/no arguments/no UPDATE-column filter, invoker security, one exact fixed search_path), and
preexisting private recovery-only marker containing exact signed grant and
source guard evidence. It acquires native advisory transaction lock and
existing guard row lock. Admin revocation, marker replacement, target
activation and every qualified native writer must enforce that same lock
and native fence; the current legacy role/trigger has not been qualified as
an independent production fence. The native marker must be SELECT-only to
the runtime role, with no effective role membership, column write/grant
privilege or PG17 MAINTAIN privilege. This module never installs or updates the marker, guard
epoch, trigger or schema.

A current exact recovery grant is re-read from the DO before mutation and
before native transaction return. Exact deterministic preference effect
preserves all unknown JSON values. The new encrypted receipt uses original
UUID reserved physical key, distinct recovery purpose, new owner/epoch and
original intent/grant/source proof. One native CTE changes the preference
and INSERTs receipt atomically, requiring exact scoped raw predecessor,
absent UUID and capacity. Actual native guard revision must advance +2.
Existing UUID ciphertext is never overwritten or relabeled. The result
requires distinct native COMMIT and readback of exact encrypted receipt,
current preference, native revision, marker and full canonical target
post-checkpoint. Lost COMMIT response does not cause an automatic retry;
the next explicit call under the same current authority verifies the same
receipt and effect commitment, never writes twice. The older original
grant/receipt cannot be relabeled. A same-process result cache preserves
the exact recovered ciphertext for subsequent verified readback.

The private result carries the opaque recovered result head, exact canonical
post-checkpoint and independent append subject, plus a native result evidence
digest. It is NOT an application ACK; the separate recovery controller must
verify and sign the exact record and append it atomically with authority
recovery result state, independently retain the current result/head, verify
target post-checkpoint and only then transition to a normal ACTIVE successor.
No ordinary protected action is enabled here. The native adapter returns false
for commit-time fence verification, authority grant, app ACK and production
eligibility. A DO output gate cannot guarantee an old physical transaction
will never commit late; logical projection/quarantine and/or absolute native
commit deadline remain deployment prerequisites.

The original preaccept reservation and recovery native adapter are PostgreSQL
only. SQLite/D1/Turso native grouped materialization (+1 batch revision)
requires a separate qualified actual adapter. The 18-table snapshot loop
uses bounded fixed page/row/byte/deadline limits and explicit advisory quota
reservation; reservation is conservative, not measured provider billing.
The 512-row native legacy receipt cap is still bounded and no deletion,
archival or renewal is authorized by this source.

The test source constructs a single actual PGlite target, synthetic local
authenticated DO response fixture (no network calls, no Workerd), all 18
tables and exact recovery marker. It checks original preaccept capacity,
exact NATIVE_RECOVERY_CAPACITY only after matching full checkpoint and absent UUID, alternate attached function, WHEN(false), security/config rejects, marker membership/MAINTAIN denial, exact survivor source, malformed/missing current proof,
lost native COMMIT response, exact idempotent receipt and opaque recovered
result/no ACK. Separate actual Workerd tests from the recovery Worker owner
must verify storage and atomic result/authority transitions. The targeted Jan 2 PGlite regression passed, including refusal of a correctly
signed named batch before any native query or quota reservation. It does not
register itself in the production package scripts; inclusion in the exact
candidate CI gate is required before publication.
