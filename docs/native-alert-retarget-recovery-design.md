# Recovery-only materialization of an already accepted alert intent

**Source design and reference validation only, not a runtime.** No issuer,
DO route, authority parser/phase, persistence, provider API, database
migration, native write, result encryption, application ACK, CI test or
production setting is enabled. The companion DO authority-state design is
required; old parsers must reject unknown recovery records, not silently
continue ordinary authority.

## 1. What must remain true when the original writer disappears

The committed DO intent is the logical acceptance point. Its immutable
ciphertext, opaque operation handle/commitment, original grant digest,
accepted order and prior head never change. A native result is materialization
evidence, not a second logical operation. An accepted intent cannot be discarded
because the writer or old receipt is unavailable. Conversely, absence of a
receipt does not prove the old native mutation did not happen.

If the old writer is unreachable, freeze logical acceptance at the original
intent in the same serial DO authority transaction, with exact independently
retained external floor. Reject new old-epoch appends and all unrelated app
intents. Never infer a physical fence or erased old transaction from a timeout:
physical late writes on the disconnected provider may remain possible until
its actual native commit boundary is qualified. Every readable/projectable
effect and ACK must be bound to the currently accepted logical head; a returning
old provider is quarantined and cannot serve or publish a stale physical result.
If the old physical writer's effects can escape that boundary (for example raw
legacy writes, links, messages or non-idempotent external delivery), recovery
cannot be declared safe. An independently verified physical commit deadline,
or a fully qualified logical projection/quarantine contract for all effects,
is required before a new logical authority can activate.

An unavailable old provider is NOT asked to return a receipt, run a native
query or vote. The survivor still needs the exact independently retained last
fully materialized predecessor and verifiable copy. This is not an app-DB
quorum. If the independent authority/history/key/proof or the required
checkpoint is unavailable, fail closed; one arbitrary stale DB cannot prove
current authority. If the only copy of acknowledged data is destroyed, no
protocol can reconstruct it.

## 2. Verified survivor checkpoint and new authority

For this first narrow replay-without-old-receipt path, require the surviving
target itself (no second app DB) to provide the exact pre-intent materialized
checkpoint at priorHead.index/priorHead.headDigest. Verify canonical data
digest covering all 18 tables, portable schema version, exact native revision,
and native owner/fence metadata against independently retained accepted history.
Verify the scoped predecessor preference and absence of the reserved UUID receipt
under the target's native guarded transaction; no caller-supplied Boolean is
proof. Reject any unaccounted ordinary/raw writes, pending replay, newer copy,
wrong epoch, malformed preference document, or unconfirmed table.

If a survivor instead holds the old native receipt and a verified exact
materialized post-intent state, a separate future verified_existing_result
mode can retain that evidence with no new write. Never call a newer state the
predecessor, overwrite an existing receipt, or fabricate old receipt evidence.
This design covers only exact predecessor replay.

Use immutable same-object authority history states recovery_frozen ->
target_ready -> recovery_active -> result_committed -> normal_active successor.
The separate authority design defines each transition/pin and rollback checks.
target_ready binds the complete verified target checkpoint and evidence; its
exact retained record digest is the recovery marker. No circular self-hash:

    target.authorityDigest = SHA256(JSON.stringify([
      "ytmr-native-recovery-authority-v1",
      recoveryMarkerDigest, target.provider, target.resourceDigest, target.epoch
    ]))

recovery_active grants only this exact existing intent. The actual current
authority-history wrapper digest is separately retained and required at every
recovery result append. from.authorityHeadDigest is the actual immediately
preceding authority wrapper digest. The exact role discriminant is first:
normal_active (original owner and null recoveryMarkerDigest),
recovery_ready_or_active (previous target-ready marker, not previous active
wrapper), or recovery_unready_reserved (previous frozen record whose target
failed before readiness). A merely frozen target has reserved an epoch, not
received a grant or a target-ready marker. In that case
from.authorityHeadDigest equals from.recoveryMarkerDigest, both the digest
of the exact retained prior frozen record. Its reserved ID is:

    SHA256(JSON.stringify(["ytmr-native-recovery-unready-reservation-v1",
      priorFrozenDigest, failedTarget.provider, failedTarget.resourceDigest,
      failedTarget.epoch]))

This reservation ID is never interpreted as an ACTIVE grant. Each replacement
target epoch increments the prior reserved or active epoch exactly one; the
companion authority-history validator independently binds attempt number to
original epoch plus attempt number. If a recovery target disappears before
or after readiness, freeze that attempt and retarget another independently
verified exact predecessor with a strictly higher epoch and new marker,
preserving the same immutable original intent. No ready marker is fabricated
for an unready target.
No other operations or normal app ACKs until result and normal ACTIVE
successor are independently retained.

## 3. Public opaque recovery grant

Canonical ordered binding (only operational/authority metadata, no raw scope,
UUID, readAt or acceptedAt; the existing root key is never sent to the DO):

    {
      version:1, deploymentDigest, generation, journalResourceDigest, journalKeyDigest,
      operationHandle, operationCommitment,
      originalGrantSubjectDigest, originalAuthorityDigest, originalOwnerProvider,
      originalOwnerResourceDigest, originalOwnerEpoch,
      priorHead:{index,authorityDigest,headDigest},
      intentHead:{index,authorityDigest,headDigest},
      from:{kind,provider,resourceDigest,epoch,authorityDigest,authorityHeadDigest,recoveryMarkerDigest},
      source:{provider,resourceDigest,
        checkpoint:{headIndex,headDigest,revision,digest,schema,tables},guardEvidenceDigest},
      target:{provider,resourceDigest,epoch,authorityDigest},
      oldFenceEvidenceDigest, transitionEvidenceDigest, recoveryMarkerDigest
    }

The source and target exact provider/resource are the same for this
single-survivor direct replay. The target differs from from. The checkpoint
head exactly equals priorHead; intentHead.index = priorHead.index + 1.
Opaque handle and commitment remain identical to the original operation,
including across retargets. The separately trusted authority transition and
checkpoint verifiers must validate the actual evidence behind each digest.

The app signer validates the original admitted ciphertext using the private
key and current independently verified recovery authority/evidence, then signs:

    subjectDigest = SHA256(JSON.stringify({
      kind:"native-alert-write-recovery-grant-v1", binding:canonicalBinding
    }))
    proof = {version:1,kind:"native-alert-write-recovery-grant-v1",
      subjectDigest,issuedAt,expiresAt}

The original app grant may only be historical. The new recovery grant is
short-lived, fresh, exact, signed by pinned independent app signer, and
cannot renew authority or grant permission by itself. The reference module
checks structure, original slot, exact grant signature and sticky wall-clock
rollback. This proves NEITHER source checkpoint nor native fence; the
reference output explicitly carries false flags for all such facts.

## 4. Deterministic private materialization

Decrypt the exact original admitted intent with the existing stable K,
validate original grant, scope, UUID, readAt/acceptedAt and operation digest.
Never rewrite the original intent or derive a new UUID. In the actual qualified
target transaction, read and validate the scoped preference using the ordinary
lossless canonical JSON decoder, and require exact verified predecessor
checkpoint and guard before any mutation. Provided original readAt <=
acceptedAt <= recovery grant issuedAt, appliedReadAt = max(previousReadAt,
originalReadAt) is independent of recovery timing. Preserve every other
preference precisely, including unknown INT64/JSON numbers. If absent, use the
same existing mark-read defaults (push:false, documents:true, calendar:true).
Malformed row, conflicting/occupied receipt namespace or bounded capacity
without prior archival fails closed. Canonical original intent acceptance
must therefore have validated exact deterministic predecessor and reserved
native receipt capacity before logical commit. The current legacy path's
512-row immutable limit is NOT an infinite durable journal; admitting an
intent when already full can strand it. A dedicated scalable receipt
reservation/verified archival policy must be reviewed before activation,
without deleting acknowledged evidence. Existing staged ordinary acceptance
does not yet provide this preadmission guarantee. No unrelated write or fallback.

Atomically write exact preference and new recovery receipt at existing
physical key native-alert-receipt-v1:<original UUID>, INSERT-only for receipt
(no overwrite). Distinct AEAD HKDF domain
ytmr-native-alert-recovery-receipt-v1 / info legacy-native-receipts,
AAD native-alert-receipt-v1:recovery-alert-v1:<original UUID>, independent
random nonce. Exact private plaintext body:

    {
      version:1, kind:"native-alert-mark-read-recovered-v1",
      scope,operationId,readAt,acceptedAt,appliedReadAt,
      priorPreferenceDigest,effectPreferenceDigest,
      provider,resourceDigest,epoch,targetAuthorityDigest,
      baseRevision,effectRevision,revisionModel,createdAt,
      originalIntentHeadDigest,originalGrantSubjectDigest,operationDigest,
      recoverySubjectDigest,sourceCheckpointDigest,sourceCheckpointHeadDigest
    }

Preference digests are canonical JSON digest (null for absent), not
provider-formatted JSON text. Provider/resource/epoch/authority explicitly
refer to the NEW target, never the original unavailable owner. Candidate
revision models mirror current local adapter contracts (pg-row-trigger-v1
increments two rows; sqlite-fenced-batch-v1 increments one guarded batch).
Require exact native proof of each contract and base revision equal to source
checkpoint, not inferred generic transaction equivalence. Read back exact
committed row and receipt under same new fence. If native COMMIT response is
lost, recover exact receipt; never repeat on ambiguity until current owner and
receipt/predecessor state are verified. Qualified native adapter and absolute
commit-time safety remain missing.

The reference source constructs the deterministic expected body only; it
does not seal, append, verify actual commit, or grant admission.

## 5. New result under original slot, then normal authority

Recovery result must be distinct from ordinary old-epoch result. Outer record
is bounded canonical JSON with only minimal opaque metadata:

    {version:1,kind:"native-independent-write-recovery-result-v1",
      namespace,generation,index,authorityDigest,priorHeadDigest,
      recoverySubjectDigest,ciphertext}

index = original intent.index + 1, priorHeadDigest is original intent
digest, and outer authorityDigest is the new recovery authority ID. The
encrypted inner result is designed to bind:
version:1, kind:"recovered-result", originalOperationDigest,
originalIntentHeadDigest, originalGrantSubjectDigest, recoverySubjectDigest,
nativeReceiptEnvelope, nativeReceiptDigest (nested cryptographic receipt and
qualified native readback evidence are verified by the future relay/signer;
no caller Boolean). Use distinct outer HKDF domain
ytmr-native-independent-recovery-write-log-v1 / info
typed-alert-recovery-result, AAD canonical array
["ytmr-native-app-recovery-result-v1",namespace,generation,index,
authorityDigest,priorHeadDigest,originalGrantSubjectDigest,recoverySubjectDigest].
No ciphertext reconstruction, historical relabeling or raw user data in DO.

New app signer attests exact recovery ciphertext/expected head after native
commit/readback:

    SHA256(JSON.stringify({
      kind:"native-app-log-recovery-append-proof-v1",
      originalGrantSubjectDigest,recoverySubjectDigest,authorityHeadDigest,
      expectedHead:{index,authorityDigest,headDigest},
      record:{index,authorityDigest,headDigest}
    }))

Same DO native SQLite transaction checks actual current recovery-active
authority wrapper, exact external current floor, original reserved handle/
commitment/grant, open intent and reserved next index, current signed recovery
grant/append proof, no competing result, exact outer structure. It appends
the ONE result under that handle, retaining original accepted record and
new execution owner/epoch, and advances the authority recovery result state
atomically. An ordinary old result or late previous recovery attempt fails
at current authority mismatch, even if its signed operation grant still
appears valid. A lost DO result response is recovered by exact independently
retained current result and authority readback, not by mutating again.
No auto-unblock or normal ACTIVE successor until independent retention and
qualified native materialized checkpoint are confirmed.

Existing ordinary parsers intentionally reject this distinct record kind;
a future versioned reviewed integration must extend safe-predecessor validation
for recovery results without accepting arbitrary plaintext. The current source
is not wired or runnable as a recovery system.

## 6. Required negative controls before activation

- Missing old DB with exact survivor checkpoint and durable intent; same UUID,
  new owner/epoch receipt, no old receipt dependency; crash before/after native
  commit, result append and normal successor.
- Losing recovery target before readiness, or before/after native effect; another survivor at
  exact predecessor with strictly newer epoch; both delayed older result
  append attempts denied and stale provider quarantined.
- Wrong checkpoint digest/head/revision/schema/table count, extra
  unjournaled write, wrong scope, malformed preference shape, loss of unknown exact numeric field, existing same UUID
  receipt, same handle/different commitment, stale grant/marker/floor, wrong
  target/epoch, fabricated old receipt and wrong encrypted result domain;
  all reject without app mutation or new logical ACK.
- Absolute native deadline and read/side-effect projection safety, independent
  restore key plus head recoverability, all four hosted transport/native effect
  qualifications; no unqualified route or ordinary operation accessible.
- Old signed result response delayed until after transfer: client must verify
  retained current authority plus result, not expose earlier old response as ACK.
- All 18 tables/68 operations/9 services remain separate uncompleted work.
