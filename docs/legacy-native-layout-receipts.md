# Native layout receipt — owner-only explicit save

This optional actual legacy PostgreSQL path covers first cloud-layout creation and
conditional replacement of one existing room layout. It deliberately does not
change the existing ordinary layout load/save API or lease semantics. A separate
phone editor **Save with receipt** action requests a current guarded base without
changing the local or cloud layout, then asks the owner to confirm the exact
local layout. The ordinary button is explicitly labelled without receipt.

The read-only prepare holds the current PG native writer guard and performs
strict primary-confirmed D1 witness SELECTs before/after observation. It never
acquires a layout lease, sends a witness dummy UPDATE, reads a standby, or
changes application data. If primary metadata is missing it is unavailable,
not a claimed grant. Ordinary legacy save still works without receipt before
an unresolved native intent exists. The app displays an active lease and waits
for an explicit new click instead of generating a needless operation.

The owner phone retains a bounded non-secret immutable intent (normalized
dashboard settings only, no credentials or room token) in scoped local storage
under a Web Lock: stable UUID, client timestamp, exact prior layout version,
canonical prior layout digest and UTC microsecond lease timestamp, and exact
desired layout. The pending marker survives page reload/disconnect, and ordinary
Save in this updated PWA cannot silently downgrade an unresolved native
operation. The owner explicitly verifies the same payload (new local edits are
not silently substituted). Older clients and older relays retain their existing
ordinary behavior; an older relay rejects the distinct native command rather than
interpreting it as an ordinary save. Complete local browser storage rollback
cannot replace independently durable deduplication.

The production relay rechecks owner/session before I/O, mutation, commit and
reply. Its existing manager serializes layout operations with the normal load
and save path and invalidates potentially obsolete replica-cache entries before
the attempt. The native adapter accepts only the exact prior version/content
and exact unchanged inactive lease, or exact absence for first creation. A
changed lease (including an ordinary load's 6s renewal), changed layout, stale
version, full journal or active lease is definitively not admitted before any
application mutation or writer transition. Explicit same-UUID lease-busy retry
is allowed only if the exact other prior values still match and the lease has
naturally expired. A stale predecessor requires a new explicitly prepared
operation; no implicit untracked replacement.

One explicitly mutating CTE checks the exact raw predecessor, lease timestamp
and inactive lease predicate, sets the same ordinary six-second lease, uses the
same monotonic version formula max(server time, prior version+1), and inserts
one immutable encrypted receipt only when the scoped row actually changed.
The actual returned layout, version, new lease validation, ciphertext and
exact two native revision advances are checked inside the guarded PostgreSQL
transaction before COMMIT. Unexpected result or revoked owner rolls both back.
A new current-guard transaction authenticates the exact receipt and reads the
same scoped layout after commit. Old exact receipts are recoverable without
new mutations, even if a subsequent legitimate save or lease renewal occurred;
current layout is returned for manager cache, never stale historical layout.
The user-facing receipt reports applied version separately from current version.

All operations reserve the same physical database key
`native-alert-receipt-v1:<UUID>` and **one global 512-row maximum** across the
existing native receipt operations. Layout uses distinct HKDF domain
`ytmr-native-phone-layout-receipt-v1` and AAD
`native-alert-receipt-v1:phone-layout-v1:<UUID>`, with the already configured
stable 32-byte `YTMR_NATIVE_ALERT_RECEIPT_KEY`. The original alert/warning
decoders fail closed on another operation type's same key, including rollback
to earlier software. Nothing overwrites or deletes an existing receipt.
At capacity this native operation refuses new writes, retains earlier exact
receipt recovery, and does not silently downgrade. Pending or lease-busy native attempts remain
scoped and cannot fall back. A verified capacity/stale nonadmission is different:
the separate ordinary Save without receipt action may request a fresh guarded
base (or the owner may explicitly load the current cloud layout first if
strict primary metadata is unavailable). The owner must confirm a new
conditional replacement of that exact version; the existing ordinary
route uses its monotonic version CAS and inactive six-second lease predicate.
A competing save after the fresh observation cannot be overwritten. An
unconfirmed ordinary fallback is persisted separately and cannot be repeated
as though it were the earlier native operation; an explicit current load
observed after that pending decision is required before offering a new
ordinary conditional replacement. No claim of receipt/independent ACK is
made for the ordinary save. Existing old clients remain unchanged.

Existing schema, checkpoint copy and encrypted archive preserve ciphertext.
No new provider, key, credential, table, background polling or forced user
action. Optional replica cache writes retain existing normal layout policy only
after newly confirmed native mutations, not historical receipt readbacks.
`YTMR_NATIVE_LAYOUT_RECEIPTS=disabled` disables this path without deleting or
rewriting prior receipts. A previously pending native identity is retained and
must be resolved when the capability returns; never silently map it to the
old ordinary command.

This is **native-only** current-owner durability, not independent journal ACK,
ownership election, whole-provider loss recovery, or a qualified distributed
log. The response explicitly sets `independentAcceptance:false` and
`durableJournalAck:false`. The stable key and existing 18-table backup are
necessary but not sufficient to reconstruct uncheckpointed data after total
loss of the active provider. Real hosted fixed-membership independent acceptance,
exact accepted-log history and ownership retirement remain separate required work.
