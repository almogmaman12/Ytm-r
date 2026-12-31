# Staged recovery after a lost native write acknowledgement

The default journal orchestrator refuses to dispatch again if its independently
accepted decision already has a reservation but the native receipt is absent
or uncertain. That fail-closed behavior is unchanged. A distinctly versioned,
explicitly staged-only native-attempt contract now exercises recovery through the
existing named dispatcher for the tested alert-read marker. It binds the new
contract to the accepted decision and durable reservation, so it cannot reopen
a reservation created under the default contract. No production route opts in.

The isolated `cloud-native-attempt-fence-fixture` tests a separate recovery
contract for one typed synthetic existing-row alert marker with an immutable
reservation and a bounded sequence of native attempts. Each new attempt is
installed in the native transaction under the active writer guard, and requires
the exact original base cursor, canonical data digest, accepted decision,
reservation, scope, authority epoch, and absence of a receipt. The previous
attempt identifier cannot be reused. The effect, immutable receipt and terminal
native control record commit in a single transaction. An old attempt that runs
after rotation cannot perform the effect. A lost successful acknowledgement
returns the original verified terminal state instead of writing again.

The control table is **test-only** and excluded from the portable 18-table
application inventory. The test uses a disposable persistent PGlite database
inside development temporary storage; it closes and reopens the engine after
a lost claim acknowledgement and again after a lost native commit acknowledgement.
The synthetic decision/acceptance oracle is not a hosted journal or an ownership
certificate. No client, production handler, migration, or application ACK
imports this fixture. The staged integration also checks the native terminal
record twice alongside independent decision/receipt/reservation readbacks, and
refuses to dispatch when the native rotation or authorization is unconfirmed.
The integrated test reconstructs the orchestrator after each ambiguous
acknowledgement, including before the effect and after a rollback, with the
same immutable journal reservation. Accepted request lookup now uses an authenticated encrypted synthetic SQLite
record inserted atomically with the local accepted-history CAS, not an
in-memory map. Reopening that actual database confirms the binding and stable
reservation persist. Tests deny ciphertext tampering, missing or mismatched
bindings, other operation/history/key contexts, and verify a request-index
collision rolls the history CAS back without replay. The independent pin
remains process-local synthetic evidence, so this is not complete process-loss
or hosted durability proof.
The current native fixture confirms only its exact post-effect cursor/digest;
when later writes advance them, native historical proof remains pending rather
than asserting success, until a complete independently verified native history
contract exists. The native acceptance oracle also does not provide atomic
real-time session revocation with materialization. It does not establish cross-epoch or cross-provider replay,
native multi-connection partition safety, independent reservation durability,
or consistency after rollback of the native database itself. These require
separate verification and qualified provider-side fencing before enabling
automatic restart recovery in production.

Run `node --test cloud-journal-orchestration.test.mjs cloud-native-attempt-fence-fixture.test.mjs` in server/.
