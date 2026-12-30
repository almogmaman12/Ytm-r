# Single-survivor application data plane: decision and acceptance contract

Status: revised target, 2026-12-30. This does not authorize production cutover,
new cloud resources, paid plans, or modification of the live authority. It
supersedes the application-database quorum as a required normal-operation
condition in cloud-independent-quorum.md. Existing quorum fixtures remain
useful tests of agreement, not the chosen mandatory app-data topology.

## What one survivor means

Any of Neon, Supabase, D1, or Turso may serve all 18 tables and nine services
when the other three application databases are unreachable, **if** independent
authority and exact latest acknowledged application data remain recoverable.
A single fresh data replica is sufficient; an application-database vote is
not a prerequisite. Qualification of each of the four real hosted adapters
remains required. This is a conditional target, not a statement of current live
behavior.

The data plane and the coordination/evidence plane are different roles. A
coordinator cannot recover data that existed only on an unreachable database.
An independent log that stores only hashes, revisions, ownership or intents is
not enough to reconstruct missing rows. Before acknowledged writes become
eligible for future single-survivor recovery, an independently durable,
bounded, authenticated operation record (or equivalent exact recovery data)
must exist with an authoritative outcome. Unknown acknowledgements must not be
treated as either committed or rejected without verification.

## Existing free-service candidates and failure domains

- Cloudflare SQLite-backed Durable Objects supply private strongly consistent
  transactional storage, distinct from the D1 application binding. They are a
  candidate coordination and durable journal service, pending exact hosted
  qualification, demonstrated free-tier resource headroom, and scoped identity
  and restore guarantees. Both D1 and DO are Cloudflare products and may fail
  together; logical separation is not independent physical availability.
  https://developers.cloudflare.com/workers/platform/storage-options/
  https://developers.cloudflare.com/durable-objects/platform/limits/
- Upstash Redis is useful as a supplementary cache, queue or encrypted backup
  component when its actual durability matches the use case. Its documented
  asynchronous replication and last-writer-wins reconciliation during a
  partition do not qualify it as a second independent authoritative lock or
  proof of latest commit. https://upstash.com/docs/redis/features/consistency
- Cloudflare KV is an eventually consistent auxiliary replica, not a lock,
  committed high-water oracle, or automatic replacement coordinator.
  https://developers.cloudflare.com/kv/concepts/how-kv-works/
- Render Free has an ephemeral filesystem and can sleep/restart. Render can
  orchestrate verified recovery but not hold the only durable authority or log.
  https://render.com/docs/free
- Existing application database replicas and encrypted historical backups may
  provide independent evidence and recovery payloads. An older archive or
  equal pair of stale replicas is not proof of the highest acknowledged
  revision. Do not silently infer availability of credentials, quota or data.

No second independently qualified strongly consistent coordination provider
is established outside the app-data providers. A Cloudflare coordination
outage or corrupted/rolled-back authority is therefore a separate condition
under which the proposed system may need to stay protected. A Redis lock,
KV marker, Render process variable, or arbitrary choice of live database is
not an acceptable automatic replacement. If future documented/provider
qualification establishes additional independent durable domains, use a
reviewed coordination-only recovery protocol with intersecting authority, not
a separate fallback authority. This is how to maximize availability without
conflating different guarantees. Do not promise survival of arbitrary
combined failure or correlated restore.

## Mandatory migration and write-path constraints

1. Legacy authority retirement and the exact complete data checkpoint must be
   independently verified while the old authority can still prove the state.
   Existing live lineage/fencing must not be bypassed.
2. Bind the new coordination identity to that irreversible migration and
   require exact current authority before any real writer activation.
3. Qualify a recoverable ordered log before allowing single-survivor takeover
   from an unavailable dirty owner. Successful application acknowledgement
   requires recoverable durable evidence of the actual committed result;
   pending intent, timeout, speculative completion and failed response do not
   prove acceptance. Replay must preserve native atomic deduplication, fencing
   and deterministic materialization. Do not replay commands with external
   effects or sensitive permission changes without explicit verified outcome.
4. On restart inspect the durable coordination state and verified available
   data. Reconstruct the candidate to the exact committed revision, verify all
   18 tables, restore service readiness and only then consider writable
   activation. If reconstructability or stale-writer exclusion is unproved,
   stay protected. No alternative owner is inferred from absence of a reply.
5. Retain log/checkpoint evidence needed to repair a single survivor. Quota
   forecasts must reserve capacity for actual user writes and verified recovery;
   optional telemetry/checkpoint work may be reduced, but never delete
   necessary recovery evidence just to remain within free limits. Explicit
   honest failure/pending status is required when durable storage cannot accept
   another operation. Avoid activating a sleeping data provider just to renew
   an unrelated coordination record or process a liveness ping.
6. Keep existing authentication, link permissions and native write protections
   unchanged. No new deploy or promotion solely on the basis of isolated
   fixture success.

## Acceptance matrix (no production outage experiments)

Run each single survivor separately (Neon, Supabase, D1, Turso): other
application adapters unavailable, independent coordination available,
latest data already present and then with a recoverable missing suffix;
verify 18-table canonical state and all nine named services. Repeat cold
Render restart with retained independent evidence, and reconnect/repair a
returned provider before it can serve. Verify an unavailable or stale
coordination plane, unavailable journal, conflicting evidence, missing
committed payload, uncertain outcome, exhausted quota, stale old writer,
and correlated Cloudflare D1/DO outage remain fail-closed. A duplicate
idempotent operation may return the same verified outcome but must never
duplicate effects. Test safe acknowledgement and safe explicit refusal.
Local fixtures, provider-specific hosted synthetic qualification, and live
cutover verification are distinct levels; report each separately.

The current production relay remains the restored legacy build. Its four-way
single-survivor target has not yet been established. No claims of recovery
under arbitrary multi-provider failure are warranted.

### Design candidate: commit decision vs data application

Prefer a coordinator-owned committed decision as the only logical source of
new application state, rather than hoping a primary database commit was
copied later. This requires a substantial reviewed write-path redesign, not
merely adding an authority pointer. Use existing named typed operations,
canonical bounded deterministic effects, immutable operation IDs, ordered
predecessor/result evidence, and native atomic application with exact receipt.
The coordinator's prepared record alone is not an eligible operation. A
committed decision and native materialization are distinct; an HTTP success is
only allowed after required durable evidence and materialization are verified.
If response is lost, query the same verified operation outcome, never blindly
recreate operations. External side effects do not gain exactly-once guarantees
from a data receipt; keep uncertain effects separate and do not replay them
without destination-specific idempotency and existing authorization proof.

Encrypted checkpoint and log payloads must be recoverable with bounded storage
and keys, without copying credentials to logs or granting new access. Retention
may compact only after validating a complete replacement checkpoint plus
suffix; storage reservation failure blocks new writes honestly. Recovered or
superseded replicas cannot serve beyond their verified canonical state. Treat
unavailable or coherently restored coordinator state as unresolved rather than
resetting the authority. Exact stale-writer exclusion and migration are still
necessary. No current code or hosted proof is represented by this design.

## Whole-provider outage and independent control-plane replicas

A single Durable Object is not the desired final availability architecture.
Treat its entire Cloudflare failure domain (D1, KV, Workers and DO) as one
outage. The strongest candidate using currently configured services is a
fixed, independently qualified coordination-only consensus group across
Cloudflare, Supabase, and Turso (two of three), with encrypted recoverable
committed evidence replicated through the same verified decision history and
optional independently authenticated archive copies in Upstash and existing
backup stores. Use logically separate control resources and quotas where
supported; they still share each cloud provider's failure domain. Neon data
availability is NOT a required control vote. Existing quorum fixtures are
relevant as isolated agreement prerequisites; they do not yet implement this
control log, qualify real providers or prove complete recovery.

If Cloudflare is completely unavailable but both qualified non-Cloudflare
control replicas are reachable with recoverable committed history, that group
can in principle resume without Cloudflare, subject to the same review,
retirement and fencing gates. Conversely if two of the three control domains
are unavailable, a lone remaining app database cannot infer current authority
or latest commits even if it is healthy. If a data endpoint or its quota is
unavailable but its separately qualified control endpoint continues operating,
a sole app-data provider may still be sufficient. If all other whole providers
are down, availability is bounded by actual surviving independent control and
recovery resources. Do not silently change voter membership during outage or
switch to an independent unrelated fallback lock. A higher-tolerance consensus
configuration would need additional qualified independent durable domains;
no such domains have been established for free in the existing account set.

Upstash documents durable disk-backed data, useful for additional encrypted
immutable journal/checkpoint payload copies, but asynchronous replication and
last-writer-wins still make freshness and sole authority unsupported as a
substitute. Validate exact payload hashes, committed decisions and high-water
against qualified sources; never accept presence of an archive as proof of
latest head. https://upstash.com/docs/redis/features/durability
Render Free Key Value lacks persistence, and its Free PostgreSQL expires after
30 days; neither is a permanent independent authority under the no-cost/no-new-
account constraint. https://render.com/docs/free
https://render.com/docs/key-value

The acceptance matrix must separately inject logical data endpoint failures,
complete provider domain failures, and combined control/log outages. Include
Cloudflare-wide failure with non-Cloudflare control quorum, remaining single
application DB while both non-Cloudflare control resources available, and
Cloudflare-wide plus another required control domain loss (protected). Current
provider guarantees and free quotas must be measured before production use.

## Existing-owner continuity and service-level availability

Election and current-owner operation are different events. An already proven
owner may in principle continue within an exclusive, previously committed
bounded permit while election quorum is temporarily out, if current native
fence, exact independently recoverable commit history, valid existing
operation authorization, and safe deadline enforcement all remain verified.
No new ownership or extension while coordination quorum is unavailable.
The current named provider/epoch "lease" is not proof of real timed exclusivity.
A future timed permit requires independently qualified clock uncertainty,
resume/restart handling, conservative expiry including transaction completion,
and non-overlapping grants; local clock alone is insufficient. Unknown commit
outcomes remain unresolved and cannot be replayed by a different holder merely
because time elapsed. Explicit freeze/seal remains the safe current fallback.

An unavailable election service must not automatically imply all features are
unavailable. Separate status for device-local UI behavior, previously loaded
bounded cached reads (labeled stale, no new privilege), live protected playback
under the existing narrow verified direct authorization, fresh authenticated
reads, durable data mutations, safe pending operations, and external effects.
Use existing authenticated/protected pathways only. An independently authorized
feature may continue only with its own required proof; do not expand access to
remote files, calendar, documents, device commands, guest scopes, or other
private information on the basis of a stale owner session. No new durable ACK
if the write journal cannot establish recoverability; no implication of a
rollback from timeout. Preserve the distinction between local draft, pending
confirmation, explicitly qualified durable queue, committed, conflict, and
failed. Replay only after fresh validation of authority, permissions,
operation ID and conflict state, never blindly repeat external effects.

Cloud Manager should display each service's actual known restriction/reason,
last verified synchronization, queue/recovery state, and whether a specific
capability is unverified. A green global relay indicator is not evidence of
all nine services' readiness. Keep current UI, localization, quotas and owner
security. Existing service visibility can be improved using truthful status
already supplied; any additional live capability requires separate real proof.

## Frozen optional Google failure domain (historical research only)

Decision 2026-12-30 20:20 Asia/Jerusalem: owner withdrew active interest in
additional providers. Freeze Firestore, any fifth-provider search, project or
credential provisioning and all integration work. Keep these notes solely as
historical context for a future explicit decision. Focus on existing six
services; modular extension only, no new provider dependency.

Firestore Standard on Firebase Spark is a plausible additional coordination-only
candidate: Google documents serializable transactions at commit time and strong
reads; no credit card is required for Spark's eligible features. Official free
quota is one database per project, 1 GiB stored, 50,000 reads/day, 20,000 writes/day,
20,000 deletes/day and 10 GiB outbound/month; managed backups/PITR/restore/clone
are not included. Avoid linking Cloud Billing, which upgrades to Blaze. Limits,
actual workload and independent recovery evidence must be evaluated before use.
https://firebase.google.com/docs/firestore/transaction-data-contention
https://firebase.google.com/docs/firestore/understand-reads-writes-scale
https://firebase.google.com/docs/firestore/quotas
https://firebase.google.com/docs/projects/billing/firebase-pricing-plans

No Google Cloud/Firebase service or new credentials were created. An existing
Google account does not prove project availability or authorize transfer of
application data. Require separate approved resource scope, least privilege,
qualified transaction/restart/quota semantics and exact durable evidence. An
additional control domain alone neither proves independence of its underlying
infrastructure nor enables arbitrary whole-provider loss; membership changes
must preserve intersection and cannot be used to evade an unresolved legacy
authority. For example, a rigorously qualified five-domain majority could
survive two independent control-domain failures, not arbitrary three. Do not
activate any provider or transfer production data based on this research.

The earlier conditional Spark approval was withdrawn at 20:20. No billing
activation, provider provisioning, integration, or production payload transfer.
The five logical candidates (Cloudflare, Neon, Supabase, Turso, Google) are not
five proven independent physical domains. Supabase lists AWS regions, Neon
lists AWS deployments, and Turso documents AWS infrastructure; the actual
project/region/control-plane correlation has not been verified. Treat shared
failure domains conservatively. https://supabase.com/docs/guides/platform/regions
https://neon.com/faqs/create-new-neon-project
https://turso.tech/blog/turso-aws-out-of-beta

If testing eventually warrants a dedicated project, use the existing Google
account, an explicitly approved empty project on Spark, Firestore Standard,
locked production rules and a least-privilege server service identity for that
isolated project. Server SDKs are governed by IAM, not mobile security rules.
No billing link, no paid features, no credential in chat/source, no actual
financial or user payload. https://firebase.google.com/docs/firestore/security/iam
Measure operation counts, retry/repair overhead, storage (including indexes),
and egress before activation; budget examples are not measured actual usage.
Do not change live quorum membership until old/new intersection and exact
verified state transfer are demonstrated. Google alone must not be essential.

### Logical journal revisions versus native revision counters

Local native PostgreSQL tests give a concrete reason to keep these counters
separate. For the existing-row `setOpsPreferences` upsert used by System
Alerts mark-read, PostgreSQL statement triggers execute for INSERT and UPDATE;
adding the exact atomic operation receipt advances the legacy source revision by
three. The guarded layout update and its receipt use two increments instead.
Neither increment count is the logical journal sequence (one decision for each
operation), nor a promise about another database's physical revision semantics.

Bind each typed effect to its exact source revision model, pre/post canonical
inventory and receipt. Keep journal ordering independent of those native
counters. Test the actual provider operation rather than predicting a generic
increment. Do not materialize, return success or mark a replica eligible on a
mismatched cursor. The new isolated PGlite/SQLite alert-read fixture demonstrates
rollback on a deliberately incorrect cursor, exact full-state restoration to a
non-electable shadow, and preservation of unrelated preferences/scopes. It does
not establish production authority, a hosted durable journal or generic replay.

### Provider organization correlation (December 30, 2026 observation)

The authenticated Turso dashboard showed the announcement “Turso is now part
of Supabase” and linked to its terms. Treat Supabase and Turso as potentially
correlated administrative, organization and policy failure domains. This is not
proof that their technical data planes share the same outage boundary: exact
infrastructure, credential, quota, control and recovery independence still
need to be demonstrated before either is counted as an independent control
voter under a whole-provider failure model. Cloudflare D1, KV, Workers and DO
likewise cannot be counted as independent Cloudflare-wide failure domains.

The same dashboard confirmed Starter Free, no payment method, a $0.00 next
invoice and measured usage of approximately 965.27K/500M rows read, 35.78K/10M
rows written, 11.35MB/5GB storage and zero sync bytes. The authenticated D1
account dashboard reported 2/10 databases, 913/5M daily reads, 198/100k daily
writes and 151.55kB/5GB storage. These are point-in-time account observations,
not reserved capacity, durable write acknowledgment or hosted qualification.
