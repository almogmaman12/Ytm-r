# Offline D1 future rehearsal plan validator

Source baseline `991d`. This library is entirely offline. It verifies
plan *shape and conservative arithmetic*, not an authorization, provider
quota report, working hosted transport, complete semantic verification or
a signed qualification receipt. No provider request, Worker route, cap,
credential, deployment or execution method is added.

The preceding local 68-operation cost trace found an observed 20 local
transaction-callback maximum for `createShare`, and a 300-item
`appendActivity` sample requiring a 44,244-byte named HTTP envelope lower
bound and 51,370 bytes of serialized logical SQL/parameters. The current
Worker limits request bodies to 32,768 bytes and inner argument arrays to
256 items. That exact large sample cannot fit. A separately reviewed small
synthetic example may test the method but cannot certify the large input.
The planner rejects oversized arguments or the actual full current
envelope including the claim. It never trims, truncates, splits, or retries.

## Planning contract

- Pin an exact scope (namespace, generation, rehearsal-plan digest, exact
  claim digest, excluded-inventory digest and scope pin) and independently
  reviewed plan digest. Each named step has a contiguous sequence ordinal,
  exact name from the existing 68-method inventory, synthetic arguments,
  their serialization digest, the expected assertion's digest, and unique
  operation ID derived from those pins. Every named method must occur
  exactly once in the normal sequence. The reviewer must separately inspect
  the actual synthetic input scope, dependencies, procedure semantics and
  assertions; correct hashes alone do not establish them.
- A group is **only a sequencing group of separate authenticated requests**.
  Every operation reserves one Worker request and 32 native batch units,
  plus the existing six control requests at 32 each. Exact matching of
  the group subtotal prevents a shared reservation or understated count.
  Multi-operation HTTP envelopes are intentionally unsupported.
- All 20 version-2 native-qualification checks (including an explicit
  all-68-operations assertion) are represented with exact
  separately reviewed procedure/assertion digests. Baseline named/control
  checks do not automatically establish success. Eight separate isolated
  fault checks must reserve additional requests (at least two each for
  the attempted effect and independent observation); the independent
  scope, actual quota, and cleanup observations remain external.
  This is a lower-bound admission calculation, **not a verified upper
  bound** on an actual fault procedure. More proof/restart/verification
  requests may be required before review; they may not borrow the normal
  operation budget. Every step has a never-replay-ambiguous policy.
- A single exact claim and unique scope/operation sequence cannot be
  silently substituted or replayed. This tool returns only digests,
  counts and limits, never arguments, and produces no signed proof.
  Independent review still needs to authorize a scoped actual execution;
  no automated process may consume this output as permission.

## Why not batch multiple named operations now?

The reviewed Worker enforces 32 native batch calls across each request,
including control nonce admission and the native schema/identity assertion
inside the data-plane batches. The client reserves 32 units per operation
before dispatch. Local 68-operation measurements exclude these guards,
control/replay bookkeeping, authority reads, and exact provider quota.
Thus two named operations cannot defensibly share one current 32-unit
reservation. A new HTTP envelope would require an isolated-only versioned
protocol with independent per-operation replay identities, separate
transaction/fence and result checks, bounded per-operation responses,
partial-lost-ack stop/recovery semantics, and an independently reviewed
native worst-case bound. No evidence demonstrates those bounds today.

The fictional complete example reserves 68 named + 6 control + 16 minimal
fault requests = 90 requests / 2,880 native batch units / 801 seconds
minimum inter-request spacing, excluding additional faults, setup, request
duration and independent metadata. This exceeds the existing driver 32
requests / 1,024 units, and even the Worker 64-nonce limit. Separate
sequencing phases cannot silently change these total caps. An explicitly
revised, scoped, independently approved protocol and actual free-tier
quota evidence remain prerequisites. No such permission is granted here.

Run the synthetic tests with
`node --test cloud-d1-future-plan.test.mjs` from `server/`. Tests use
fictional arguments/digests and prove only plan shape/accounting, overflow
rejection and absence of an execution capability.

The unsigned `d1FutureProtocolManifest` binds each redacted phase and each
request slot to the reviewed plan, scope and global ordinal. It preserves
the exact current wire byte count for every named operation and the six
control requests; fault-slot bodies and their actual upper bounds remain
unknown. A matching `assessD1FutureProtocol` digest is an offline equality
check, not independent approval. The same complete fictional baseline
needs at least 90 requests, 2,880 native units, 90 nonce slots, 801 seconds
between requests, and a scope window of at least 816,001 milliseconds
including the current driver end margin. These are lower bounds, excluding
setup, external activation/metadata/cleanup, request latency and any extra
fault steps. No current cap, credential, or execution authorization is changed.
