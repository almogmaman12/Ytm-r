# Recovery-only transfer of an already accepted open application intent

Source design only. No runtime import, binding, schema migration, signer,
provider call, hosted/local integration test, or activation. No npm/CI
registration. The independent authority/app DO implementation remains
default-disabled and blocks transfer while an accepted intent is open until
this future native recovery path is fully reviewed and qualified.

## Why a distinct phase is necessary

An independently accepted intent without a durable result can be present
when the old application DB becomes unavailable. Requiring that old DB to
finish its physical receipt would defeat sole-survivor failover. It is
unsafe to simply remove the drain check: an old native transaction may have
committed or still commit and an old signed grant may still be unexpired.
A separate recovery-only transition must preserve the immutable canonical
accepted intent, freeze old *logical* acceptance, then permit only exact
deterministic replay by the newly fenced survivor. No new ordinary command,
result, authorization or application ACK is allowed before recovery completes.

This requires all admitted effects to be an exact materialized projection of
the independently accepted DO history; no legacy/raw bypass, unjournaled
direct external side effect, unfenced app read, or client ACK can make an
old physical copy authoritative. A remote old native transaction may finish,
but cannot append a new logical accepted result. Quarantine the returning
old DB and never merge its dirty physical state as authoritative. If that
projection discipline is unavailable, do not promote without actual old
native exclusion/drain proof. No promise that DO wall clock alone prevents
absolute remote physical COMMIT. This path is not applicable to current
live legacy authority or incomplete 68-operation/9-service coverage.

## Exact native history layout and protocol

Use the SAME append-only native authority_history sequence as ordinary
version-1 journal records. Do not create a second independently selectable
authority or mutable recovery flag/overlay (would reintroduce rollback).
Recovery records are version 2, kind native-independent-recovery-transfer-v1.
Existing v1 readers and authority CAS must fail closed while these records
exist; a future reviewed versioned authority validator must explicitly
dispatch ordinary checkJournalCas vs checkNativeRecoveryTransition and bind
the same independently retained current latest floor. No legacy fallback.

Each recovery record exact fields:
version,kind,namespace,sequence,phase,priorAuthorityHistoryDigest,
original,attempt,ready,active,result,verified. Sequence increases exactly
one; priorAuthorityHistoryDigest=SHA256(exact prior raw). Every native
append must carry fresh separately signed exact transition proof over before
and after digests, with independent evidence and latest-floor verification,
same native transaction as relevant app head/freeze check. Pure source
contract validates shapes, lineage and subjects, not actual evidence.

Immutable original: exact old ACTIVE authority journal wrapper digest,
old canonical authority raw/digest/owner/resource/epoch; app priorHead and
intentHead metadata (index,authorityDigest,headDigest) adjacent; opaque
operationHandle and operationCommitment; originalGrantSubjectDigest; SHA256
of exact original canonical ciphertext string; baseCheckpoint (headIndex,
headDigest,revision,digest,schema=1,tables=18) bound exactly to priorHead.
No plaintext UUID, scope, app times, receipt body or K. Actual original
encrypted intent remains unchanged in application_history; no regeneration,
deletion or replacement. Original grant may expire, still historic evidence
of the prior accepted intent. Prior accepted *materialized* head must be
independently verified, not inferred solely from a healthy local snapshot.

Attempt has exact number,recoveryId,from,target,oldFenceEvidenceDigest,
transitionEvidenceDigest. from={kind,provider,resourceDigest,epoch,authorityDigest,
authorityHeadDigest,recoveryMarkerDigest}; first kind=normal_active, old normal
ACTIVE owner/epoch/digest and exact old journal wrapper digest, marker null. target
{provider,resourceDigest,epoch} pinned actual distinct resource in four
owner mappings, epoch=from.epoch+1 and target epoch=original epoch+attempt number.
oldFenceEvidenceDigest binds exact authorized native freeze predicate and
independently qualified all-effects
projection/no stale externally observable effects and quarantine; actual
committed freeze readback is required before target-ready/activation. No
self-referential frozen record digest is invented. Do not
claim unreachable old database native guard observed. If old native
physical exclusion is required by unconverted paths, block recovery.

Native transaction phases:

1. recovery_frozen. From exact committed old ACTIVE v1 journal and exact
   independently retained app latest open intent. In one same DO transaction
   read actual current authority floor, app latest/previous head, opaque
   handle/commitment/grant/intent digest and independent trusted freeze
   authorization, append recovery_frozen record. From this linearization
   point reject *all* old normal authority CAS, readCommittedAuthority
   active view, normal app intent/results, old grant renewals and native
   admission. It is impossible for a later old result to win logically;
   concurrent old result either commits before freeze (then no open intent,
   freeze predicate fails) or is rejected after. No prior/native ACK assumed.

2. recovery_target_ready. No ordinary writes. Independently reconstruct
   sole survivor to exact last materialized baseCheckpoint from authenticated
   canonical accepted history/snapshot and typed replay of already committed
   prior prefix if needed, all18 tables and exact portable digest, preserving
   dedup history. Require current actual survivor resource/native guard,
   current role/authorization, exact checkpoint readback and adapter
   qualification. Source {provider,resourceDigest,checkpoint,
   guardEvidenceDigest} is the survivor itself, same resource as target;
   no dependency on unreachable old owner. Bind baseCheckpointProofDigest
   and targetQualificationDigest. Native revisions differ by dialect;
   separately prove exact logical checkpoint/native revision mapping. Closed
   mark-read only requires exact current target effect revision increment
   +2 for PostgreSQL (Neon/Supabase), +1 for SQLite (D1/Turso), not merely
   nondecreasing or same revision. No widening to arbitrary operation. If survivor
   already includes physical old effect but is not exact base, fail closed
   pending separately proven existing-result recovery; never overwrite or
   silently reverse unknown data.

3. recovery_active. After independently retained target_ready record,
   recoveryMarkerDigest=SHA256(exact target_ready raw) and derived recovery
   target.authorityDigest=SHA256(JSON.stringify([
   'ytmr-native-recovery-authority-v1',recoveryMarkerDigest,target.provider,
   target.resourceDigest,target.epoch])). This is a domain-separated
   recovery-only authority ID, not a self-hash of an active record. Active
   records include ready marker,id,grantSubjectDigest,grantProofDigest,
   expiration. Exact grant binding ordered fields shared with
   cloud-native-alert-recovery-design.js: version,deploymentDigest,
   generation,journalResourceDigest,journalKeyDigest,operationHandle,
   operationCommitment,originalGrantSubjectDigest,originalAuthorityDigest,
   originalOwnerProvider,originalOwnerResourceDigest,originalOwnerEpoch,
   priorHead,intentHead,from,source,target (with authorityDigest),
   oldFenceEvidenceDigest,transitionEvidenceDigest,recoveryMarkerDigest.
   Sign kind native-alert-write-recovery-grant-v1, subject SHA256 canonical
   JSON {kind,binding}, expiry <=5min. Distinct recovery-only proof/role
   admits exactly original typed effect, stable original UUID and original
   scope authorization recovered privately from ciphertext, never other
   operation. New native target fence/role must actually verify recovery
   grant and exact base transaction; no ordinary service startup/mutation.

4. recovery_result_committed. Trusted Node decrypts original intent using
   current root K, validates original signed grant and canonical operation,
   deterministically replays exact effect from verified base, same UUID,
   new qualified native recovery receipt bound to original intent plus new
   target epoch/resource/recovery subject. DO does not hold K/plaintext.
   New outer result fixed kind native-independent-write-recovery-result-v1,
   version,namespace,generation,index=original intent index+1,
   authorityDigest=derived recovery-only target ID,priorHeadDigest=original
   intent head,recoverySubjectDigest,ciphertext. Distinct signed append
   subject native-app-log-recovery-append-proof-v1 binds original grant
   subject, recovery subject, current recovery_active wrapper hash,
   expected original intent metadata and exact result metadata. In SAME
   native SQLite transaction, check current external authority floor,
   recovery grant freshness/epoch/resource, immutable intent and latest app
   predecessor, unique existing operation_handle+phase=result, exact
   signed ciphertext and independently qualified native receipt, append
   recovered result and authority recovery_result_committed together.
   Preserve original slot binding/grant digest; store explicit result_kind
   recovery and recovery grant/proof evidence. Old normal result path
   blocked; unique handle+phase ensures one result, never new operation.
   Bind result head, prior digest, appendProofDigest,
   nativeResultEvidenceDigest and exact postCheckpoint; post revision exactly
   source base revision +2 PG or +1 SQLite for this closed mark-read path.
   Unknown ACK
   read exact durable result only, no resend. Native physical receipt
   may have been lost on failed target; deterministic replay safe only from
   independently verified base and without irreversible external effects.

5. recovery_verified. Independently retain latest result/app floor and
   authority recovery_result_committed floor; verify actual target post
   checkpoint all18, native guard/fence and exact encrypted result receipt,
   bind targetPostReadbackDigest, acceptedAppFloorProofDigest,
   externalAuthorityFloorProofDigest and exact ordinary ACTIVE successor
   authority digest. No ordinary app commit or application ACK yet.

6. Only after exact externally retained recovery_verified state, append
   normal v3 committed journal successor (next global journal sequence)
   with new target epoch, owner, canonical postCheckpoint and unchanged
   legacy/retirement lineage. Transfer id=last recoveryId, from=last
   recovery attempt provider, priorEpoch=that attempt's reserved epoch,
   target current; normal authority index=old index+attempt count+2
   (monotone special recovery lineage, NOT fabricated sealed/pending
   ordinary receipts). Versioned validator explicitly verifies this
   successor from recovery_verified; existing ordinary checkJournalCas
   intentionally rejects the bridge. Only after native normal ACTIVE
   readback, independent latest authority/app floor and new ordinary grant
   verified can normal service/admission resume, and exact recovered result
   can be acknowledged historically. No prior retroactive ACK.

If any recovery target fails before result, a fresh same-history
recovery_frozen retarget attempt reserves strictly higher epoch, new
recoveryId and attempt number; exact immutable original intent/base never
changes. Different qualified resource target, previous failed target
quarantined, actual previous external authority floor independently signed.
No ordinary grant reopens. For target_ready/recovery_active, from.kind=
recovery_ready_or_active, previous target ready marker and actual previous
authority wrapper digest, authority ID derived from ready marker (even if
activation not yet issued). For failure in recovery_frozen BEFORE target
ready, separate transition kind retarget_unready_reservation, from.kind=
recovery_unready_reserved. Both authorityHeadDigest and recoveryMarkerDigest
bind SHA256(exact prior frozen raw); from.authorityDigest is a distinct
reservation ID SHA256(JSON.stringify([
'ytmr-native-recovery-unready-reservation-v1',frozenDigest,
failedTarget.provider,failedTarget.resourceDigest,failedTarget.epoch])).
This is explicitly NOT an active grant or fabricated target_ready receipt.
Previous reserved epoch is consumed irrevocably; replacement epoch is
previous reserved+1, not reused. Independent abandonment/quarantine and
exact freeze evidence required. New target still must pass actual
target_ready then recovery_active before replay. No retarget after result
committed; exact result must be recovered and materialized/verified before
normal grant. Expired recovery grant has no self-renewal/ordinary writes;
explicit independently proven regrant or higher-epoch retarget needed.
All cases remain protected if source checkpoint/adapter/keys/floor proof
unavailable.

## Admission, capacity and physical prerequisites

Before accepting a canonical intent, prove it is an admitted deterministic
typed effect with native predecessor mapping, exact authorization and
capacity for native receipt and two logical log records (current global
legacy receipt cap512 can otherwise strand an intent), plus independently
recoverable checkpoint and K. Reversible app projections such as mark-read
first; external effects need separate transactional/outbox semantics.
Current D1/Turso native hosted primary qualification is false; no automatic
recovery authorization merely from connectivity. Actual new result nested
receipt reference and deterministic mark-read effect owned by
cloud-native-alert-recovery-design.js; no native materializer or hosted
issuer in this source. No local or cloud tests executed.

## External latest floor without fixed application database dependency

Do not make Neon, Supabase, D1 or Turso a mandatory coordination witness
or majority among them for ordinary operation. In ordinary logical DB-only
outage with independently qualified native DO available, its durable
linearizable accepted history plus exact whichever-survivor native
materialized checkpoint/receipt can be verified by a separate trusted
signer; no other three app DBs need be queried or awakened. App DB survivor
base is valid only if bound to actual independently retained latest accepted
prefix. Signed exact intent/result/authority proofs can follow normal
operations; keep independently retained highwater outside execution
process and control-plane restore/reinit unavailable to runtime credentials.
A cold restart rechecks exact durable head, actual current survivor receipt
and trusted external anchor. This is a design requirement, not an implemented
issuer or claim of native no-rollback.

Distinguish ordinary DB-only outages from restoration/administrative
rollback or simultaneous loss of newest authority+data evidence. A
stale survivor and rolled-back DO can present identical old valid signed
records; neither can self-certify current latest. Without a separately
retained trusted latest floor (not inferred from local agreement), fail
closed. Historical signed digest receipts may anchor authority transitions
through already existing separately approved control-plane retention
(e.g. hash-only audit proof), but never mutate application main, create
new provider/resource/token or require a fixed app DB on every ordinary
write. External issuer/retention mechanism, storage restore permissions,
absence of direct bypass, and actual hosted fault proof remain unresolved.
Full Cloudflare outage removes D1+DO and no new logical acceptance or
election unless an intersecting separately qualified authority exists.
No promise of unbounded safe availability with absent authoritative
journal or unverifiable latest evidence.

