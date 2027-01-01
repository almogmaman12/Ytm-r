# Closed alert journal relay admission
The normal relay command `ops_mark_read` now has a gated, versioned request
boundary. The unchanged legacy command remains available by default; a request
explicitly carrying `journalIntent` can never fall through to legacy mutation.
An explicitly required policy refuses legacy requests rather than inventing a
new operation. No new phone UI or production enablement is provided.

A journal-aware request carries a fresh WebSocket correlation ID separately
from its durable intent identity:

```json
{"request":"correlation","journalIntent":{"version":1,"operationId":"<UUID-v4>","readAt":123456789,"expectedDigest":"<SHA256 of exact canonical scoped preference>"}}
```

The same stable operation ID, server-admitted fixed timestamp and expected
predecessor digest must be retained for any confirmation retry, even when the
correlation ID changes. The phone cannot choose a provider, current authority,
journal head, owner, scope, reservation, raw SQL or a replacement effect.
The actual relay derives scope from its direct authenticated owner connection
and requires current verified router state; that is necessary, not sufficient
for independent operation authorization.

The separate isolated adapter consumes only the already accepted V3 +1
preference decision through the existing encrypted codec and native compound
receipt methods. It rereads the retained exact physical pin, compares the
complete immutable request, and requires a separate one-use attempt claim
bound to that acceptance before native materialization. A possibly committed
native call is never resent: only exact receipt readback follows. A receipt
must include the expected one-revision native proof. An already materialized
operation is read-only confirmed even if its WS correlation ID changes.
No success acknowledgement is sent by this relay generation.

## Remaining deployment prerequisite
Do **not** set `YTMR_ALERT_JOURNAL_POLICY=required` in production yet; this
would correctly block unjournaled mark-read messages but cannot authorize
the new route. The shipped relay has no qualified hosted V3 authority,
accepted-decision store, one-use native attempt reservation or native
compound transaction endpoint. The isolated bridge cannot be attached
to the real relay route. Before activation, implement and verify these
actual hosted capabilities with separately retained accepted physical
history and commit-time fencing, then add the owner-admitted intent issuance
and phone persistence/confirmation protocol. Current app clients do not
issue the new intent format. A legacy +3 decision or an isolated +1 receipt
must never be reinterpreted as a hosted V3 acceptance or acknowledged write.

The integration test uses the actual existing local V3 preference codec,
embedded PostgreSQL and separate SQLite journal/pin files, including a
one-use persisted claim. It does not certify a hosted provider or establish
production replica durability.
