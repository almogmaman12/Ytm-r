# Proposed Turso v6 native signed-main spent-pair claim (source only)

This separate source guard is deliberately disabled by an immutable false
constant. It cannot call a Turso endpoint, mint credentials, dispatch a
workflow, create a claim or return a provider permit. The existing v5 Reader,
its distinct issuer/claim requirements and all runtime eligibility remain
unchanged.

The potential durable alternative uses a deterministic hash-only top-level
claim filename ytmr-turso-claim-v6-<pairDigest>.json on protected signed
main. No raw DB name/UUID/host, account identifier, token or private evidence
belongs in this file. A native bot target is created from a previously tested
signed Reader source. A separately reviewed normal main update may then add
only this exact claim file, binding source, pre-token dashboard evidence,
fixed static plan, exact resource-pair commitment, unique owner dispatcher and
bot target run (attempt 1), environment and reviewer. A native protected merge
is supported only if first parent is the tested source, second parent is a
signed direct child of that source and both claim trees are identical.

A full local nonshallow/nonpartial Git checkout is mandatory; the target
stays on its original tested source and requires the current authenticated
main SHA to be the claim update. Verify the entire first-parent chain from
that main SHA back to a root with no parent, all root tree objects present,
and the deterministic top-level path absent at every preceding main snapshot.
Exactly one claim-only file may differ from tested source. An earlier claim,
modification, deletion/re-add, history incompleteness, graft/replacement,
or another main source update denies. This cannot establish an immutable
history if main protection was bypassed, force-rewritten or deleted before
the retained trust anchor; the actual independently retained signed source
and no-force/no-delete policy are part of the trust premise.

Separate actual native evidence verifies current active deletion/non-fast-
forward rules with explicitly empty bypass sets, required signing/PR/status
rules, both source and claim ordinary main push Compatibility app 15368,
signed claim commit, exact bot and dispatcher run, single actual in-progress
job, attempt 1, exact protected run pin and native owner approval comment.
GitHub's read-only ruleset response may omit bypass actors: omission is a
hard blocker, not proof of empty bypass. The verifier is GET-only, with a
bounded same-origin GitHub transport. No additional permission is requested.

Sources: https://docs.github.com/en/rest/repos/rules (GitHub rulesets and
active branch rules; bypass actor visibility), https://docs.github.com/en/rest/actions/workflow-runs
(workflow history is deletable), https://docs.github.com/en/actions/reference/workflows-and-actions/variables
(run ID/attempt semantics). Native concurrency/history alone is insufficient.

Important chronology: the immutable main claim binds pre-token evidence.
A new actual post-creation quota/inventory observation and both exact short
read-only token issuance receipts must be independently reviewed after the
claim push check succeeds, then their canonical final evidence digest is
bound in the native owner review. A claim cannot include final token digests
before minting while also requiring successful claim CI before mint. The
current source does not implement the final dashboard evidence verifier,
safe v6 Reader transport, actual protected environment or workflow. A future
authorized qualification must implement/review those separately, prove the
current actual rule visibility and independent authenticated dashboard
evidence, and maintain five fixed read-only calls/no management scope/no
retry, exact cleanup. Without these prerequisites this cannot run and cannot
substitute for v5's external trust.

Pure tests cover canonical hash-only claim shape and prior history/readd,
truncation, wrong attempt/run denial plus the immutable disabled entry.
No real GitHub API, provider, user data, token or live approval is exercised.
