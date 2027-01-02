# YTM Remote handoff for Dot

## Release state

- Started on main at 96632d17685821adeafd40c6f38bc9f64fd6a32c. GitHub main and ZIP patch base are c183b29497fc0a6cdcd047404e69b0b72e663610 including all three subagent contributions.
- GitHub accepted that initial push with a rule bypass warning. [Compatibility gate](https://github.com/almogmaman12/Ytm-r/actions/runs/53171433939/job/164657068731) subsequently passed. GitHub still reports the commit unsigned. No signing identity or approved pre-push check workflow was available. All follow-up work is in unpublished.patch. Apply once using APPLY.md. No subsequent push or protection changes. Do not rewrite main.
- Render read-only inspection showed Ytm-r-1 live deployment dep-dcrstclckfvc73e1crsg on 3ee935b930ceea367a2f4d584a4c05a7d754e620. Ytm-r-test-only was suspended. No hosted workload tests, production activation, DDL, service wake or deployment performed. Keep independent_required closed.

## Implemented and tested locally

- Native transactions for Neon, Supabase, D1 and Turso cover 18 application tables, 68 methods and nine service constructors. The isolated matrix below used PGlite and SQLite with local D1 and Hrana emulation and synthetic receipts. It does not certify all methods through signed slots.
- cloud-native-service-runtime.js binds the owner adapter, service-scoped effect IDs, 27 reads, 41 potential writes, atomic share allocation, encrypted slot, receipt readback and encrypted recovery images. Durable Object and fixed SQL quorum logs use separate signed domains. SQL replicas require agreement from two supplier groups. Encrypted payloads use 48 KiB chunks. Shadow restoration from D1 to Turso rejected corrupted or reordered images.
- cloud-native-owner-runtime.js checks fresh Ed25519 votes from two of three configured validators, the exact inventory, lease deadlines and native transaction fences. Cached reads end at expiry. cloud-native-fleet.js reviews candidates on demand using quota, cost, latency and freshness. It follows externally certified drained transfers only. One failed query never triggers a write retry.
- Local Workerd and PGlite passed lost responses, epoch exclusion, two-chunk preferences and interruption after image insertion. Exact latest-head retries can recover retained rows. Local SQL quorum tests exercised each owner with a signed calendar write, restart, replica outage and refusal without quorum. These tests used separate journal stores and synthetic authorities.
- Phone group heartbeat suppression and foreground recovery, owner-only Cloud Manager room observations, expiring provider samples, WebAuthn challenge reconstruction and extension enrollment bridge passed local tests. Chromium used real IndexedDB and a nonextractable key. The issuer, broker and desktop standby remain disabled.

## Remaining implementation

1. Bind the trusted host in cloud-independent-cold-entry.js and server.js to createNativeFleet only after authenticating resource identities, keys, budget reservations and release qualification. Supply durable independent lease, grant, slot, latest-head and checkpoint custodians. Transfer signers must independently confirm irreversible old-writer exclusion, drained log and exact staged target before signing ytmr-drained-fenced-transfer-v1. The fleet follows that decision. It cannot fence a missing writer by itself. Keep legacy and independent writers mutually exclusive.
2. Persist stable per-effect UUIDs and authenticated arguments at each relay and background job entry. Use fleet.run(scope,effects,fn) with explicit mutation names and IDs. Complete early-crash reply recovery when no authenticated image exists, expired and historical slot resolution, cross-generation deduplication and certified restoration. Never fabricate rows or retry unknown effects. SQL quorum alone cannot serve a sole surviving database. Verify separate DO, retention and trust paths or stay protected.
3. Connect approveDesktopWake to owner consent and trusted installation pins, supply authenticated broker transport and enrollment readback to createAgentEnrollmentBridge, and wire Windows Companion possession, consent and socket restoration. Keep desktop heartbeats until independent wake and pending-work checks succeed. Connect qualified status to Cloud Manager. Current production routing stays on the guarded PG pair.

## Hosted verification

- On confirmed isolated free resources only, use cloud-single-survivor-certification.mjs with pinned deployment and provider IDs. For each owner deny credentials and egress to the other three. Check cold start, 18 table digests, 68 operations and nine services. Interrupt every commit boundary, replay duplicate IDs, deny stale leases, partition validators, prove old-writer fencing, restore to a shadow, fail over and fail back. Verify signed reports, supplier independence, quota and Cloud Manager timestamps. Never initialize production tables for a test.
- Verify Asia/Jerusalem 01:00 scheduler stop, 15+ minutes quiet and actual Render spin-down using provider metrics. Check uninterrupted playback, off-hours phone wake, desktop reconnect, revocation and 09:55 prewake including DST. No live sleep or wake claims from local tests.

## Publication and deployment

Apply unpublished.patch once using APPLY.md on the exact main base. Use an approved signer and require Compatibility gate on the actual candidate before push. Confirm GitHub verified signature and checks. No force push or history edits. Deploy only separately qualified components with authorization, confirm live commit IDs and rollback readiness. The earlier gate does not cover this patch.

## Regression status

The server npm test run found one sealed failback regression when every transfer estimate was absent. Fixed ranking, reran the coordinator and selection tests, then completed all remaining test groups successfully. The final native group passed all six tests including demand-driven fenced epoch replacement. Workerd crash recovery, phone WebAuthn and Chromium enrollment passed separately. No fresh hosted or Windows qualification.

## Reproduction

Node 24, locked server and relay-scheduler-worker dependencies. Run commands from server. Use npm test at integration milestones. The offline signed DO test is node relay-scheduler-worker/native-independent-app-log-materialization.test.cjs and the extension test is node ../scripts/wake-enrollment-store-browser.test.mjs.

```sh
YTMR_LOCAL_NATIVE_COVERAGE=1 node --test --test-concurrency=1 --test-name-pattern='named operations preserve|complete share lifecycle|batches match across four|named calendar, push|all portable service constructors' cloud-app-ops.test.js cloud-batch-ops.test.js cloud-operations.test.js cloud-service-binding.test.js
```
