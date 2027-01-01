# Native-only category notification preference (staged, default off)

The optional `YTMR_NATIVE_NOTIFICATION_RECEIPTS=1` mode admits only owner
phone changes to the existing top-level `documents` and `calendar` booleans
of the exact scoped `ytmr_ops_prefs_v1` record. It does not modify Web Push
subscriptions, global push, readAt, Cloud Manager warning categories, calendar
data, document permissions, or delivery queues.

The existing serial preference cache and actual legacy writer guard protect
the entire operation. An explicitly opened overview obtains the exact native
revision and predecessor document digest; no scheduled new probe. One
specific category transition preserves all other canonical fields including
unknown exact numeric values. The effect and purpose-separated AES-GCM
receipt are atomically committed in the existing tables, using the same
globally reserved UUID namespace and 512-record cap as mark-read,
cloud-warning, and other receipts. No schema migration, new provider, or
independent ACK is claimed. A matching historical receipt reads back current
preferences rather than presenting an older toggle as current.

The owner phone persists exactly one scoped operation intent before dispatch,
uses exclusive Web Locks, and verifies exact operation and returned proof
before clearing pending. A malformed or lost acknowledgement is not a reason
to run the ordinary preference path. A definite stale predecessor requires
refresh and a fresh choice; definite cap rejects the mutation.

After a verified capacity nonadmission, the phone refreshes the owner view,
then offers a distinct explicitly labelled ordinary on/off operation for
the current category. This new UUID and fresh exact predecessor
revision/digest/value must pass the existing guard, receipt UUID absence,
and full cap checks inside the same transaction. Only the category changes
and revision increases by one; no receipt is created. The native plan
requires a separate fresh choice; there is no hidden fallback. A lost
ordinary result is retried only as a read-only current-state proof, never
as another ordinary mutation. That proof describes the current exact
preference and does not attribute its value to the earlier attempt.

The passive overview uses strict read-only primary witness confirmation.
When primary REST metadata is absent, it advertises a separate explicit
owner base request, not legacy downgrade. That request and explicit
ordinary result verification may use the existing bounded primary
confirmation including a no-op witness UPDATE/RETURNING if metadata is
absent. No application mutation or witness body change is performed by
those reads; mark-read, warning, and background report behavior remains
unchanged. Existing ordinary clients remain unchanged. The updated client
fails closed if persistent pending state is inaccessible.

Enable only after exact integration/CI, current owner, stable receipt key,
availability and security review. Do not silently delete or evict receipts.
Resolve any already pending intent before rollback; retained receipt history
must not be removed. No claims of independent journal acceptance or hosted
provider certification.

Every updated-phone asynchronous dispatch, base response and proof confirmation
remains bound to the exact token, owner code, authenticated socket, view data
object and request ID/action. Old pending metadata or errors cannot paint a
newly authenticated owner view, even if the room token is the same.
