# Closed warning-enable admission (default off)

The live warning-setting path `ops_cloud` with `action:preferences` is a
general legacy preference write. It can disable or enable multiple categories.
The new route admits only a single existing false-to-true category and carries
a stable operation UUID, server-admitted timestamp and exact predecessor digest.
It does not send notifications, change push subscriptions, store credentials,
or broaden the existing owner permissions. Its V3 contract is the mixed
preference +1 atomic effect/receipt contract, not the legacy +3 contract.

Explicit intent and a required warning policy intercept before **all** ordinary
Cloud Manager actions. Malformed or misplaced intents, absent/currently
unqualified authority, disabled categories, multi-category edits, and guest
requests never fall through to a legacy mutation. The normal legacy mode and
phone warning settings remain unchanged while no journal grant has been issued.

The phone can consume an explicitly admitted scope/intent returned from a
future qualified owner-only backend. The request correlation is separate from
the stable operation. Only the canonical non-secret operation metadata and
hashed room scope are retained locally, with no token, preference payload,
owner credential or raw journal record. A different unconfirmed operation
cannot replace the persisted intent. The same intent can be explicitly
confirmed after reload; an unresolved pending intent cannot silently fall
back to ordinary preference saving if the grant disappears. There is no
automatic replay or expiration, and no current production ACK to clear it.

The current release cannot issue a qualified hosted grant, so neither the
phone admission path nor native materialization is activated. Do not configure
`YTMR_WARNING_JOURNAL_POLICY=required` before a real independently retained
accepted history, one-use native reservation, current verified owner
authorization and provider-native commit-time fencing are qualified.
Isolated adapters cannot attach to relay mode. An actual native effect +
receipt in the local fixture never produces an application acknowledgement.

## Remaining ordinary write entrypoints
The source audit found these live write families still using legacy
`databaseRouter.query/named()` or separate existing provider storage. They
are not covered by the three narrowly intercepted owner command boundaries:
- Pair registration, device rename/remove/profile/access changes and activity.
- Calendar snapshots, subscription create/remove and notification sent state.
- AI sharing lifecycle and snapshot synchronization; those include sensitive
  content and permission mutations and are **not** generic delayed-replay candidates.
- Companion encrypted backup update/remove.
- Layout save/lease and listening settings/statistics.
- General operations preferences (push, calendar, documents, disable/bulk
  warning edits), events, latency, metrics and pruning; system usage/session
  metering.
- Cloud maintenance checkpoints, metadata/witness transitions, encrypted
  snapshots, archive/shadow synchronization, scheduler configuration.

Their existing native fences and uncertain-write handling remain unchanged.
The new route does not infer arbitrary named SQL or claim full journal admission.

## Local verification
Source-intercept and phone request tests run the actual code fragments, using
an isolated browser storage/WebCrypto fixture. The existing mixed V3 codec and
two logical PostgreSQL native orders exercise independently persisted journal,
retained pin and one-shot reservation, +1 effect/receipt and lost ACK handling.
These are not hosted-provider retention or application certification.
