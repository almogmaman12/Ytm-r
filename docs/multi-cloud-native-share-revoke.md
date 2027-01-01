# Native-only owner AI document share revocation (staged)
This feature is separately default-off: no deployment should set
`YTMR_NATIVE_SHARE_REVOKE_RECEIPTS=1` until the exact integration is reviewed,
the current legacy PostgreSQL writer/guard/witness is verified, and the existing
32-byte stable `YTMR_NATIVE_ALERT_RECEIPT_KEY` is valid. The unconfigured mode
keeps the existing ordinary owner revocation path, with no new database writes.

The optional mode admits only explicit owner-phone AI share revocations with
stable UUID, exact room/share/config/link generation and exact locked native row
digest. It updates the existing retained revocation tombstone and inserts a
purpose-separated HKDF/AES-GCM ciphertext receipt in one guarded native
transaction, then verifies the committed native revision and receipt before
acknowledging. Existing revoked IDs remain non-recreatable; the old link remains
unavailable. No document body, bearer token or secret is put in the receipt.
This is NOT independent acceptance, a distributed journal ACK, a mobile offline
queue, or new-provider authorization.

All supported native receipt types use the same physical UUID namespace and
global 512-record cap. No automatic eviction, rotation, retention, or compaction
is added. A full-cap rejection explicitly says no native mutation was
dispatched. Only then may the owner separately confirm ordinary revocation
after fresh list/target generation verification; the server rechecks the exact
active generation, base row, absent UUID and full capacity under the same
writer guard. This writes only the existing revocation tombstone and does not
claim receipt durability. An ambiguous ordinary result is retried only as
read-only verification, never as another mutation. An ambiguous native result is
retried only with the exact original native UUID and intent; stale or unknown
outcomes do not enable fallback.

The phone keeps unresolved native intents per share, scoped to the hashed room
identity and serialized using Web Locks; unrelated shares can continue without
overwriting existing pending intents. Do not enable on unsupported phone
clients lacking reliable localStorage/Web Locks, because ambiguous native
operations must not silently fall back. Do not roll back the feature while
unresolved intent exists unless its exact outcome can be verified without
repeating the mutation. Existing legacy clients receive no native requirement;
the legacy security operation continues unchanged. Do not delete retained
revocation tombstones or receipts on rollback.

Stale/absent outcome recovery: a verified guarded read of the exact share
with no receipt may return a typed current-state proof rather than a native
receipt. If the current active generation differs, the old intent is resolved
as stale; the phone refreshes and a deliberate fresh selection starts a new
UUID. If the retained tombstone already exists without a receipt, it reports
the current revocation only, without attributing that revocation to the old
intent. For an ambiguous ordinary attempt, verified current active same
generation and absent receipt proves the effect is not currently materialized;
the phone refreshes and requires a distinct explicit new command.

When the feature flag is ON, unavailable capability is never silently
advertised as legacy. A separate ordinary-only capability is permitted only
if the receipt key is unavailable but the current legacy guard is verified;
its deliberate fresh owner request compares the exact current generation,
row digest, and absent receipt under the existing guard, and never creates a
receipt. If the guard itself is unavailable, this route does not bypass it.
Existing ordinary legacy clients are unchanged. Pending native intents remain
pending until a valid key and exact guarded proof are available.

For an explicit owner security verification only, D1 witness reads retain
the bounded legacy primary-confirming fallback when REST primary metadata is
absent: an id=id no-op UPDATE/RETURNING may confirm the same exact witness
body. The typed `mutationDispatched:false` refers to the application
revocation effect, not this no-op authority confirmation. No application
row, receipt, or witness body changes in that verification. Warning and
optional/background read-only reports still require true read-only primary
confirmation and never use the fallback.
