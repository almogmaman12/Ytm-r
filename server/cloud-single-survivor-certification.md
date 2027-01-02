# Four isolated hosted single-survivor qualification (acceptance contract only)

This immutable manifest and verifier neither run tests nor authorize a hosted
action. They cannot provision resources, write a DB, sign an attestation, grant
ownership, change production routing, or certify live replica freshness. Current
production entrypoint and independent per-operation journal must actually be
connected before a runner can produce qualifying evidence. Local synthetic
tests validate the verifier only. They do not constitute hosted evidence.

## Runner handoff, after separate authorization

1. Use the exact fixed manifest exported by
   `cloud-single-survivor-certification.mjs` and pin its digest. It enumerates
   exactly 18 tables, nine services, 68 methods (27 reads / 41 mutations,
   including read-shaped mutations), four ordered providers, transport contracts,
   20 fault checks, and minimum quota meters. Review additions explicitly; a
   named operation/table inventory mismatch prevents module load. The contracts
   describe desired native semantics, not claims that these are currently live.
2. Independently authorize and pin a canonical plan. Use
   `canonicalSingleSurvivorRecord` / `singleSurvivorRecordDigest` and
   `validateSingleSurvivorPlan(plan,pins)`. Provide exact current main commit,
   source tree digest, workflow digest, actual `server/server.js` digest,
   authorization digest, independent exclusion inventory (all known live and
   unrelated resources), and a bounded approved UTC epoch-ms execution/cleanup
   window. Four ordered scenarios each pin one disposable app database,
   native app deployment/binding/principal, separate SQLite DO namespace/object/
   deployment/principal, all as independently computed exact-resource hashes.
   All four scenarios pin a distinct authorized isolated encrypted disaster-key
   custody scope and kind. Only the Supabase survivor may choose the authorized
   isolated Supabase Vault custody. Separately pre-pin old-provider transfer
   fixture identity, principal, authorization and quota, excluding every
   production/unrelated and other scenario resource.
   No alias between scenarios, between a DO and app DB, or to an excluded
   resource is accepted. Resource digests are identifiers, not credential hashes.
   Pin known production identity exclusions before provisioning.
3. Exact main only, manual dispatch and reviewed protected temporary environment.
   A separate first attempt per provider, with no unreviewed retries. Provider
   credential scopes and cleanup permissions must be explicitly authorized;
   never pass production credentials or expose secrets in artifacts, logs, code,
   or command-line output. Provider-free feasibility tests first, then obtain
   actual authenticated quota meter observations. Plan all applicable free-plan
   meters, not just the minimum list. Reject missing/estimated/stale metrics,
   uncertain units/limits/reset, or insufficient reserve. The signed evidence
   records the exact same billing period, measured native usage, and reserve
   across both the transfer fault and subsequent survivor phase, including the
   separately scoped old provider quota.
   The verifier does not compute provider billing rates or claim prices.
4. Before the single-survivor interval, execute the separately authorized
   isolated transfer fault phase. Use two exact disposable DBs only for this
   phase, with the old provider transaction held in flight while the independent
   authority advances to the selected owner's higher epoch. Independently
   observe the **actual old provider physical SQL commit after transfer** and
   independently prove no old logical acceptance, application ACK, public read
   exposure, or public side effect. A mere failed stale write or simulated
   commit cannot substitute. Revoke/clean the old fixture and verify it denied
   before starting survivor measurement. This phase is not included in the
   survivor one-DB/zero-other-egress evidence; it has separately pinned
   resources/approval and quota evidence. No production provider or DB.
5. Launch **actual** `server/server.js` in each hosted scenario. No local SQLite,
   PGlite, mocked native transport, isolated portable-only constructor, generic
   SQL substitute, or in-memory fallback. Inject unavailable sentinels for
   three non-selected providers and remove their credentials; enforce and
   independently read back a zero-outbound denied-provider egress policy. Test
   only the selected application's native transport plus separately scoped DO.
   Verify DO contains no app DB binding and no legacy PostgreSQL accepted-head
   adapter or DB journal binding. D1-only logical unavailability with DO reachable
   is distinct from complete Cloudflare loss. Test full D1+DO loss and require
   fail closed, never claim false availability; simulate DO account quota denial
   through an isolated fault control without exhausting real production quota.
6. Drive synthetic identities and all nine services through real relay HTTP/WS
   entrypoints. Trace each of the 68 actual named invocations, actual DB transport,
   and application result; require durable independent journal acceptance and
   native commit **before** ACK for every mutation. Compare all 18 canonical
   expected table digests with separately read native results. Negative named
   invocation paths may not replace successful-path evidence.
   The approved version-2 storage-measurement semantic is provider-specific:
   Neon/Supabase exercise actual physical relation bytes; D1/Turso exercise
   an actual one-batch native guarded, bounded SQLite logical payload-byte
   read on the fixed nonempty synthetic table. SQLite physical capability
   is explicitly unavailable and physicalBytes must be null. Distinct
   logical bytes are exact only for the defined bounded projection; passive
   retained estimates, zero-native unsupported returns, capped lower bounds,
   extrapolation and physical substitutes do not satisfy qualification.
   Require distinct authenticated measurement and meter-reservation receipts,
   tied by the independent reviewer to actual native and application results.
   Actual official provider quota readings remain the only quota evidence;
   logical/physical SQL measurement is never a billing meter or permission
   to wake or scan production. The explicit typed registry seam is default
   closed, with no automatic storage scans. All seven reviewed named-ingress
   gaps in the staged common planner remain unresolved.
7. Run all fixed fault cases including stale epoch, competing owner, rollback,
   expired lease, pre-accept kill, post-accept/pre-native kill, post-native/pre-ACK
   kill, lost ACK deduplication, ordered replay and actual DO restart.
   Start a second fresh Node process with new local filesystem/state, same configured
   journal key, independent accepted authority/journal and selected DB. Verify native and
   independent head readback, no old process state, exact recovery, and no
   duplicate durable effects. Use distinct synthetic operations to demonstrate
   journal progress. For each of the four provider scenarios additionally launch a
   separate cold disaster-recovery process with no configured journal key, no
   warm Render secret. For Neon, D1 and Turso no Supabase Vault call is
   allowed; Supabase may use only its specifically authorized Vault or independent
   custody. Restore the same key from the
   exact independently authorized encrypted custody scope; verify identical
   key fingerprint, terminal journal head and committed history digest. No
   plaintext or key material in evidence. This is separate from normal Render
   process reboot with the configured key retained. No fault injection on
   production resources.
8. Cleanup only explicitly approved exact test resources and revoke temporary
   credentials. Independently read back post-cleanup inventories. Report the
   actual run ID, attempt, time interval, source/entrypoint hashes, all resource
   IDs/digests, egress and transport observations, independent native and DO
   data/ACK observations, per-method/per-table/per-service/fault receipt hashes,
   quota measurements and cleanup evidence. Keep original sanitized immutable
   receipt artifacts available to the independent reviewer. GitHub logs or
   hand-built summaries alone are not attestation.
9. An independent trusted reviewer must obtain the actual hosted GitHub run and
   authenticated provider evidence, verify the complete artifacts and receipt
   chains against plan and resource identities, and sign the canonical exact
   report with its separately pinned Ed25519 key. Never give the runner the
   reviewer's signing key. The verifier's public key and SPKI fingerprint,
   expected plan digest, and current main/source/workflow/entrypoint digests must
   be independently configured. **Receipt digests are references, not proof of
   their own contents**: the signature establishes the verifier's responsibility
   for retrieving, examining, authenticating and binding every receipt. A report
   self-signed by the test runner, mock fixture, or untrusted key is ineligible.
10. Install `createSingleSurvivorEvidenceVerifier` only in the trusted
   certification component. Its closed-over plan, pinned digest, verified key,
   independent SPKI fingerprint, trusted clock and independently refreshed
   current-build callback MUST NOT be selected by request or report. The
   report-facing `verifier.assess({envelopes})` accepts exactly the four signed
   envelopes and no configuration overrides. The factory is not exposed on
   any HTTP/WS or other untrusted request path. There is no default trusted
   key; an ephemeral test key generates only synthetic shape evidence and has
   no trust relationship to real hosted independent reviewer configuration.
   A self-signed submitted report cannot certify hosted capability.
   The exact format is defined by the implementation; the test generates
   synthetic examples and exercises missing, stale, reused and contradictory
   evidence rejection. A report expires within seven days of completion and
   mismatched current build pins block it. Even successful verification returns
   `productionEligible:false` and `authorityGranted:false`; promotion would
   require separate current production proof, authorization and fencing.

No new hosted workflow, secret, external resource, production mutation, or
actual hosted receipt accompanies this commit.
