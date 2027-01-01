# Fixed grouped D1 native suite — local evidence only

This is an independent offline experiment, not a Worker route, hosted test,
signed qualification, database promotion, or increase in remote authorization.
It never creates or contacts a provider resource. Three in-memory synthetic
SQLite databases host the existing V3 adapter and the actual D1 first-primary
atomic binding serializer and decoder. Production eligibility, application ACK,
provider quota, hosted qualification, and execution authorization remain false.

## What was executed

The fixed plan contains 68 unique real named operations, with representative
synthetic arguments and executable semantic assertions in an immutable order.
It uses the current V3 exact schema, generation-bound guard, full synthetic
authority/retirement record validator, activation receipt, individual native
ticket and per-operation revision checks, and final freeze/seal. It reads back
all 18 application table counts and selected exact committed rows after freeze,
including integers beyond JavaScript's safe integer range.

Each grouped request is only a local envelope with a digest-pinned sequence
of individual adapter invocations. No SQL from an envelope, arbitrary arguments,
provider client, executor callback, or remote endpoint can be supplied. The
fixed sequence, every argument/result assertion, exact source digest, schema,
scope and claim are pinned; the group IDs bind the ordered operation IDs.
The local group nonce admission uses real SQLite with the existing 64 total / 8
per minute geometry. A synthetic clock advances 9 seconds per group; no real
waiting or hosted timing is asserted.

One native application callback per named operation is the fixed local sample
limit. A collision or unexpected extra callback is a failed fixed rehearsal,
not permission to borrow a later slot or retries. This is particularly
important for createShare and possible immutable-row reconciliation reads.
Each operation uses the existing V3 authority reads, guard/receipt checks and
individual atomic application transaction. A separate exact local post-operation
guard inspection and transactionally stored local control receipt add two
native batch calls per named step. A lost application or receipt ACK stops the
entire sequence; it never continues or resumes from an uncertain slot. The
local control receipt is **not** atomic with the application write, is not
independently accepted durable history, and does not close the production
journal crash gap. Its digest chain is merely local test accounting.

All 68 methods returned expected outcomes on this fixed local sequence. One
representative invocation per method is not exhaustive edge coverage. The
storage measurement method correctly returns unsupported for SQLite;
the 300-row appendActivity sample previously measured at over 44 KB is not
reproduced here (the fixed grouping uses two sample rows). This does not prove
its larger payload is accepted under the current request grammar.

## Measured geometry and remaining limits

- 25 fixed operation groups plus six independent control groups = **31**
  requests; full existing per-request reservation = **992** native batch
  units, so the baseline geometry alone would fit 32/1,024.
- Observed locally: **766** native batches, maximum **32** in one group,
  maximum **29** SQL statements in one actual native batch (including schema
  guard), largest serialized native logical batch **49,185 B**, largest local
  grouped request body **2,160 B**, largest unsigned local response accounting
  **2,130 B**. These are neither network wire nor billable provider usage.
- The eight other qualification fault checks still require at least **16**
  additional requests, giving **47 / 1,504** reserved units, **414 seconds**
  inter-request spacing (429 seconds including the existing 15-second safety
  margin). This exceeds the current 32-request, 1,024-unit, 300-second workflow
  limits despite fitting 64 nonce admissions. It is a conservative lower-bound
  reservation for this specific fixed plan, not an optimum, proven upper bound
  for fault tests, or proposed provider quota.
- The source-pinned current Worker permit list has **67** of 68 names; it lacks
  `readHostDevices`. The actual hosted interface only accepts individual
  version-1 invokes, not this grouped experimental envelope. No permit list,
  deployed manifest, route, cap or provider scope has changed.

The local setup, the independent synthetic authority activation write, and
the final independent local table observations are outside the grouped
data-plane count, as are the independently required provider metadata and
cleanup observations. Future remote review must reserve/prove them explicitly.

Safe next scope: a distinct, independently reviewed, synthetic-only protocol
with immutable operation manifest and separately authenticated group/step
identities, exact native guard/receipt/response semantics, strict operation cap,
finalized authority and journal recovery evidence, and actual provider-observed
quota/reservation plus cleanup. It requires explicit scoped authorization for
the chosen real hosted resources and the complete revised fault procedures.
Do not expand or bypass the current scope to try this plan remotely. The existing
approved 32-request protocol cannot certify all 68 names.

Run from `server/`:
`node --test cloud-d1-grouped-local-suite.test.mjs`.

The five tests exercise exact grouping, all 68 fixed real native calls,
native/receipt acknowledgement losses, immutable pins and denial of arbitrary
operation/transport injection. No live provider access or application ACK occurs.
