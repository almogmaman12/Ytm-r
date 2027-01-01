# Native durable alert receipt — active legacy owner path

The actual owner phone's existing "Mark all read" action can now use a stable
operation UUID and a persistent encrypted **native** receipt. It is a first
live write-receipt increment, not the distributed accepted log, not a new
owner authority, and not a claim of independent durable ACK. The real
existing Neon/Supabase fenced router automatically offers the capability
when verified, not resource-critical and the dedicated stable receipt key
is configured. The independent journal-required policy disables it; never use this feature to bypass that policy. Old
clients and ordinary legacy mark-read remain unchanged.

The phone persists one scoped UUID and requested timestamp before sending
the new, distinct `ops_mark_read_native` command. A matching native receipt
verification resolves that local identity; an unknown result, lost reply or
reload preserves it. Another explicit click checks that same identity rather
than fabricating a new request. No automatic replay, legacy fallback from an
unresolved native intent, or persistence of room tokens/access codes.
An older relay refuses the new unknown command rather than reinterpreting
it as a legacy write. A scoped browser Web Lock covers allocation/dispatch and confirmation
across tabs; without it no native intent is admitted or retried. A surviving
scoped marker or record protects against partial local-storage loss; complete browser storage rollback cannot
replace an independent distributed deduplication log.

The relay rechecks actual owner authorization before I/O, before mutation
and before COMMIT/response. The operation derives the exact room scope
server-side. Under the existing PostgreSQL writer guard it obtains the
current raw preference row, exact reserved receipt UUID and bounded
receipt count. An existing receipt is accepted only with the same UUID,
scope and timestamp, authenticated decryption, exact historical effect
revision and current scoped preference proof. A differing request or
scope, invalid ciphertext, full capacity or unverified native fence
dispatches no mutation and cannot alter the witness.

For a new receipt the actual legacy writer transition and native epoch
setting are retained. One *mutating* PostgreSQL CTE changes only readAt
(or inserts the same ordinary initial preference defaults), using exact
raw predecessor CAS, and inserts the immutable reserved
`native-alert-receipt-v1:<UUID>` record in the existing private
configuration table. It must not overwrite an existing receipt. The
receipt INSERT depends on the changed row. Both native results and the
exact two-statement-trigger revision advance are checked **inside** the
native transaction before COMMIT. An unexpected result rolls both back.
Other preference fields, including unknown exact JSON numerals, are
preserved. Requested clock skew is bounded and the effective mark-read
timestamp never regresses or advances beyond the requested/current server
time unless the existing row was already later.

The receipt contains the operation/scope, requested/applied time, prior
raw and canonical resulting preference digests, native provider,
epoch/revision and effect revision, all encrypted/authenticated using
AEAD with a purpose-separated derived key from the dedicated optional
`YTMR_NATIVE_ALERT_RECEIPT_KEY`: exactly 32 cryptographically random
bytes in canonical base64 (44 characters including '='), or lowercase
hex (64 characters). Reject absent, malformed and all-zero values; there
is deliberately NO fallback to a rotating database URL, backup key or
other credential. Explicitly authorized local service configuration of
this one stable secret is required before activation; no new provider,
service or schema is provisioned and existing encryption/authentication
keys are unchanged. Retain this key across releases, rollback and
database credential rotation; never expose its value or replace it while
receipts exist without separately verified migration. After COMMIT, a new current-guard read independently confirms
the exact stored ciphertext and own row before ordinary **native-only**
application success. At the exact effect revision the canonical row
digest must match; a legitimate later revision must still satisfy the
receipt's readAt, and current preferences are returned instead of stale
data. A lost mutation ACK is never blindly dispatched again: exact same
UUID receipt lookup can resolve it, and uncertain authority without an
existing receipt cannot admit a new mutation.

Each explicit action adds only the bounded native receipt check and
post-commit verification, plus one small encrypted configuration row;
no background polls or provider wake tests are introduced. Maximum 512 reserved receipts globally across the existing app's rooms,
at most 2 KiB per envelope, counted under the actual native fence before
mutation. Full capacity blocks new native attempts before witness/data
changes; existing receipts remain recoverable. This is a bounded journal,
not an indefinite retention promise. No automatic deletion or retention
override is allowed. The relay returns a specific definitive
`not_admitted_capacity` response only after the actual guarded preflight
proves exact UUID absent and no mutation was dispatched, bound to the
owner scope/UUID/timestamp. The phone persists this exact disposition
under the scoped lock, shows that the journal is full and offers a
separate explicit 'Mark read without a receipt' action. It never silently
downgrades, and a timeout/unknown result cannot authorize that action.
Existing ordinary legacy paths remain available to older clients. The existing 18-table
checkpoint copy and encrypted backup preserve these rows unchanged, and
older readers accept the unchanged schema.

## Boundaries and rollout

Deploy only after exact-main CI and ordinary rollback-safe relay controls.
No forced mark-read or new production tests are required. The new PWA
automatically uses the capability on a verified legacy owner when the
user explicitly selects the existing action. An actual production
receipt requires that real action and readback; do not claim one merely
because code was deployed. The receipt response explicitly sets
`independentAcceptance:false` and `durableJournalAck:false`; current
native route evidence is NOT independent log acceptance.

Older versions can read/replicate/restore the same schema, and ignore
the new command; retain a pending native phone identity until the new
relay can resolve it. Do not intentionally rollback during an unresolved
write or delete receipt records. This increment does not reconstruct an
unreplicated native commit if the entire current owner disappears before
the ordinary checkpoint. That still requires independent hosted
fixed-membership durable acceptance, an immutable accepted log with exact
operation and receipt lineage, current native fencing and stale-writer
exclusion, and verified legacy retirement/authority cutover. Neither a
native encrypted receipt nor D1/Turso adapter operation coverage grants
independent ownership or failover readiness.
