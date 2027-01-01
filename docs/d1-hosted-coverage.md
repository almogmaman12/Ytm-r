# D1 hosted rehearsal named-operation coverage (isolated only)

The existing isolated D1 rehearsal exercises nine write/readback service
samples and 18 distinct named operations. It validates each pair's existing
readback before recording its two named methods, and publishes the exact
missing 50 methods in its completed report. A failed or ambiguous named
operation or readback produces no completed report. These are **sampled
operations**, not complete semantic/negative-case certification, durable
journal proof or a signed evidence artifact. An offline coverage validator
does not prove the supplied calls happened; only independently reviewed
actual hosted execution can provide that evidence.

No request, binding, credential, route, operation, scope, deadline, limit or
authorization is added or expanded by this report. Existing cleanup is
required and production eligibility remains false. Local fixture tests do
not establish that a hosted execution occurred.

## Exact lower bound, not authorization for another attempt

The current fixture accepts one named invocation per authenticated Worker
request, with separate nonce/replay and native transaction checks. Its
existing six control requests are standby inspection, seal verification,
activation, active-schema verification, freeze and final inspection.

| Quantity | Current completed nine-service sample | Necessary lower bound for all named operations | Current cap |
| --- | ---: | ---: | ---: |
| Named operations | 18 | 68 | Not a grant |
| Worker requests | 24 | 74 | 32 |
| Native batch reservation units (32 per Worker request) | 768 | 2,368 | 1,024 |
| Inter-request spacing (at least 9 seconds) | 207 sec | 657 sec | 300 sec per GitHub job timeout |

The spacing figures exclude setup/dependencies, provider response time,
independent metadata, separate authority steps, cleanup and additional
failure/semantic tests. Multiple independently reviewed workflow phases can
spread elapsed time; they cannot exceed the approved total request/reserve
caps. A larger one-attempt budget or a revised fixture protocol would
require an independently reviewed isolated plan, actual provider quota
evidence, fresh explicit authorization, and no retries of ambiguous writes.

Batching is **not implemented**. The current Worker/client contract provides
one authenticated named operation per request; a single HTTP envelope with
multiple independent operations would need new versioned isolated-only
request/response bounds and per-operation replay/dispatch identities,
separate actual native atomic/fence and confirmation boundaries, and
fail-closed partial-commit/lost-ack handling. It may reduce Worker HTTP
envelopes but cannot assume that fewer native transactions/row writes are
safe, or reuse the old 32-unit reserve for multiple operations. Native
batch accounting and actual provider row/storage costs would need to be
independently bounded and reviewed before such a change is authorized.
Never combine independent service writes into one transaction merely to
count fewer requests, hide a failed operation, or retry a partially
executed group. No new live route or provider call has been made here.
