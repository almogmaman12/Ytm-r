# Fixed authenticated D1 grouped protocol — isolated local candidate

This is a **new local-only protocol contract**, not the existing hosted Worker,
not a deployment bundle, not a new production route and not an increase in
permission or quota. No provider resources, user-PC configuration, actual
provider credentials or remote tests are needed. The existing hosted fixture
route, operation permit list and approved limits remain unchanged.

## Narrow protocol

The grouped suite already pins all 68 representative named operations in an
exact sequence with fixed synthetic arguments and executable assertions. This
candidate adds a separate protocol plan digest for those 25 named groups and
six fixed control phases (31 total). It also binds the source, fixture claim,
scope and exact local control schema. The sender supplies only the next exact
ordinal, phase/group ID, immutable phase digest, predecessor group-receipt
digest and fixed 32-unit reservation. It cannot choose SQL, method arguments,
additional operations, a target provider or a different claim. The previously
missing source-pinned Worker permit, `readHostDevices`, is exercised through
the fixed local manifest with a disposable synthetic database only, not
enabled as a generic hosted Worker operation.

Local HMAC messages use separate request and response domains, exact canonical
body, scope, plan, random attempt and nonce, timestamp and body digest. The
test-only key never leaves process memory. Valid MACs over altered phase,
scope, predecessor, extra operation or expiry are still rejected before any
native admission. The real local D1 first-primary atomic binding verifies
an exact control schema and identity, then inserts the unique nonce and
compares the exact current pending/ready phase, previous receipt, scope,
attempt, timestamp, request and reservation counters in one atomic control
batch. A competing same-phase claim or reused signed nonce cannot consume
another nonce, borrow a reservation or reach the application database.

Every local named operation still uses the existing V3 adapter's individual
authority, generation, epoch, activation receipt and native transaction/ticket
guards. The separate post-operation local receipt is compared against the
exact active protocol phase and nonce. For the final step of a group, the
control receipt insertion and group completion CAS are in the **same local
control batch**. This adds no extra native request to a full 32-batch named
group. Each of the six control phases adds one completion batch. The response
authenticates the exact group outcome digest, request nonce, manifest ID and
predecessor. The next phase does not start without the exact verified response.

A lost native write ACK or step-receipt ACK leaves the local group pending
and stops all later slots. A lost/altered group response after local control
completion leaves the receiver's exact receipt available while the local
driver remains on its earlier phase; it cannot replay or automatically
advance. The isolated in-memory control database is not persistent across
process restarts, the local key is not owner authorization, and the per-step
control receipt is not atomic with the earlier application mutation. Neither
is proof that an acknowledged production write survives distributed failure.
No application acknowledgment or live recovery grant is ever emitted.

## Evidence and remaining hosted blocker

All 68 fixed local native invocations and all 18 application table readbacks,
individual native guard checks and freeze succeeded with the authenticated
protocol enabled.

- 31 local phases, reserved **992** native batch units. Actual **772** synthetic
  native batches, maximum 32 in one group, max 29 native SQL statements.
- The largest serialized local HMAC request envelope was **921 B** and the
  largest response envelope **1,252 B**. These counts include the local
  envelope representation, not actual hosted traffic, storage, egress, quota
  usage or network delay.
- The baseline minimum spacing is 270 seconds plus a 15-second margin = **285
  seconds**, below the current 300-second workflow geometry. The local test
  advances time synthetically at 9-second intervals; real hosted execution,
  metadata, setup and cleanup costs remain unmeasured and may exceed it.
- Full qualification still needs at least 16 additional fault-check requests
  for the eight independent fault scenarios. The lower bound **47 requests /
  1,504 reservation units / 429 seconds including margin** exceeds the current
  approved 32 / 1,024 / 300-second limits. The complete-verification mode is
  explicitly blocked before constructing local bindings. These fault-reserve
  numbers are not a verified remote upper bound.
- The existing hosted Worker exposes only old version-1 individual invokes
  and its source permit list has 67 names, missing `readHostDevices`. The
  local candidate is not added to that Worker or its bundle. It does not
  authorize a wider scope or claim any hosted certification.

A future real provider rehearsal needs a separately reviewed deployment-only
fixture, authenticated owner-approved exact resource scope, complete independent
fault procedure reservations, real provider consumption/metadata and cleanup
verification, and durable recovery/fencing evidence. Existing production
security controls remain unchanged. Do not promote any provider from this
local result.

Run from `server/`:
`node --test cloud-d1-fixed-group-protocol-fixture.test.mjs cloud-d1-grouped-local-suite.test.mjs`.

Seven new protocol tests cover the valid complete local baseline, exact fixed
pins, admission/capacity block, properly authenticated substitutions, nonce
replay, competing claims, interior native/receipt ACK loss, group response
loss/tampering and denial of arbitrary transports/operations. The original
five grouped native tests also remain unchanged and pass.
