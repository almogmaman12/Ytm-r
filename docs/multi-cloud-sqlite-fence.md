# SQLite writer fencing and Cloudflare preflight (isolated)

**Neither module changes production routing, promotes a provider, or creates a
fallback witness.** The D1/Workers preflight is metadata-only; the portable
writer-fence implementation is an isolated design. Live D1 and Turso application
writer eligibility remains disabled.

## Read-only Cloudflare preflight

`server/cloudflare-preflight.js` exports `preflight(env, options)` and accepts
only trusted server configuration. It makes bounded HTTPS GET calls to
Cloudflare's official API (no SQL, mutations, arbitrary endpoint, source-code
downloads or redirect following). It checks the configured token's active
status and retrieves that same token's declared policy evidence when
permission permits. A read-only resource list succeeding is **not** proof of
permission to create or edit. Policy evidence is labeled "declared only";
conditions, deny policies, resource restrictions and service behavior are not
resolved into an authorization decision.

D1 resource pagination is capped at three pages, returns distinct visible
database counts and available file sizes, and marks incomplete inventory.
Workers count is provider-reported when supplied, otherwise an observed lower
bound from one metadata list page. Provider responses are size-bounded and
discarded after extracting the small allowlisted summary; names, identifiers,
unknown policy names, environment configuration, credentials and raw errors
are never returned. Visible resources may omit inaccessible projects; they
cannot establish account-wide usage, billing plan or creation authority.

The existing usage monitor may supply fresh, full-account, provider-reported
daily samples. Stale, duplicate, locally measured, estimated, partial, or
unscoped samples are excluded. Free-tier references are not presented as
actual plan allowances. The warning reserves at least 20% of documented daily
read/write/request and account storage limits; an exceeded visible database
count also warns. Missing usage and entitlement evidence remain unconfirmed.
The result **always** reports `deployReady:false`, `writeVerified:false` and
`eligible:false`. This preflight must not be used as a deployment or promotion
gate by itself. No additional scopes are requested by the code. Its tests
use fully synthetic responses and make no external requests.

See [Cloudflare D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/),
[D1 List API](https://developers.cloudflare.com/api/d1/methods/list/),
[Workers List API](https://developers.cloudflare.com/api/workers/methods/list/),
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[Workers permissions](https://developers.cloudflare.com/workers/authorization/workers/),
[account token verification](https://developers.cloudflare.com/api/accounts/tokens/methods/verify/),
and [user token details](https://developers.cloudflare.com/api/user/tokens/methods/get/).
The published free references were checked on 2026-12-24. Read-only API metadata
is not a guarantee of access to all resources or future quota availability.

## Isolated local SQLite fence

`server/cloud-sqlite-fence.js` defines explicit local guard and ticket
migrations for **isolated fixtures only**. Its migration is not automatic or
idempotent and must never be applied to the existing witness, PostgreSQL,
shadow/backup or production data. No live integration invokes it, and a new
guard starts in standby epoch zero. There is no local activation method,
ownership CAS, fallback authority, auto-promotion, or re-provision on missing
guard. Test fixtures explicitly set an active epoch to evaluate local fencing.

A trusted future caller must already have an independently verified ownership
epoch. The local guard stores a lossless signed 64-bit epoch, phase and
revision. For each named-operation batch, one provider transaction performs:

1. Insert a unique singleton transaction ticket only when the local guard
   exists, is active, and exactly matches the expected epoch. A mismatched or
   missing guard attempts to insert NULL into a NOT NULL column, so the batch
   must fail instead of continuing on an update that touched zero rows.
2. Execute the existing named portable operations. All 18 portable
   application tables receive INSERT/UPDATE/DELETE triggers that refuse
   mutation without a matching active-epoch ticket.
3. Assert the same guard and ticket again, advance the revision and invalidate
   the local digest. Revision integer overflow aborts the transaction.
4. Remove the exact ticket before commit. Verify acquisition, final guard
   metadata, revision and ticket removal are present in the returned batch
   results. A missing acknowledgement is **unconfirmed** and is never replayed
   automatically.

The singleton ticket is part of the *same* transaction. SQLite serialization
prevents two write transactions from obtaining it concurrently; rollback
removes it, and a committed batch clears it. A redundant orphan ticket blocks
new guarded batches, not silently auto-cleared. A trusted provider
administrator or direct database SQL credential can modify metadata and bypass
the protocol; such credentials must not be exposed to clients. No transaction
local context is assumed. The guard only holds for independently verified
all-or-nothing provider batches; a non-atomic executor or database corruption
could leave a persistent ticket. Those states require quarantine and
independent recovery, not direct application SQL.

The constructor is restricted to D1 and Turso and wraps the existing
server-private named-operation builder. A raw internal `guardedBatch` is for
trusted transport/test use only and must never become an HTTP or phone API.
Its SQL rejection checks are defense in depth against programming mistakes,
not a general-purpose SQL sanitizer or a permission system. Any application
migration or new table must be part of the supported portable schema and its
triggers before eligibility can be considered.

The implementation increments the revision and performs ticket writes even
for named read calls routed through this writer wrapper. Any future
quota-sensitive read-only path must independently establish freshness/authority
and must not use this wrapper to justify reading protected data from a stale
replica. The three additional statements also consume provider quotas.

This mechanism does not prove distributed ownership across independent
providers. A local guard does not elect a writer, freeze the previous one,
prove replica freshness, or establish a safe checkpoint. D1 remains the
present independent ownership witness for PostgreSQL; SQLite application
data and the witness must remain separate. Moving authority to SQLite
requires independently reviewed provider-specific activation and sealing
logic tied to the same linearizable witness and exact checkpoint, verified
transport and migration, failure/partition/lost-ack tests, and a safe
operational activation gate. If the witness cannot establish exclusive
ownership, protect existing data and fail closed.

## Local tests

From `server/`:

```sh
node --test cloudflare-preflight.test.js cloud-sqlite-fence.test.js
```

The SQLite tests execute real transactions through synthetic D1 binding
and Turso Hrana transport fixtures. They cover all 54 mutation triggers,
standby/frozen/missing/stale guards, widened integer epochs, direct unfenced
writes, atomic rollback, revision overflow, orphan tickets, malformed
transport responses and lost acknowledgement. These are not a live
provider promotion, production schema migration, or proof of distribution
consistency.
