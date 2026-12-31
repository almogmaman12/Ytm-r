# Staged recovery after a lost native write acknowledgement

The production journal orchestrator currently refuses to dispatch again if
its independently accepted decision already has a reservation but the native
receipt is absent or uncertain. That fail-closed behavior is unchanged.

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
imports this fixture. It does not establish cross-epoch or cross-provider replay,
native multi-connection partition safety, independent reservation durability,
or consistency after rollback of the native database itself. These require
separate verification and qualified provider-side fencing before enabling
automatic restart recovery in production.

Run `node --test cloud-native-attempt-fence-fixture.test.mjs` in server/.
