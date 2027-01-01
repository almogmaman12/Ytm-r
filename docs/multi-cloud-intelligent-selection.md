# Intelligent database selection: evidence, not a new authority

The current production router has a fenced PostgreSQL pair (Neon and
Supabase) and a D1 witness. Its intelligent elective path considers the
other certified PostgreSQL writer, requires fresh comparable quota and performance evidence, a material
advantage after transfer cost, and a guarded exact sealed-standby recheck
before consuming the witness. Quota expansion alone cannot establish a better
provider. A missing usage counter is not zero or unlimited capacity.

The staged selection evaluator is provider-neutral and consumes cached
observations only. It requires certified capability, fresh verified health,
a sealed checkpoint and authority, explicit provider quota entitlement,
minimum target reserve, and a materially superior score after transfer cost.
Comparable forecast, latency, and stability observations can refine that
score; unavailable inputs are disclosed, not fabricated. A 30-minute
cooldown and 15-minute continuous same-candidate advantage prevent thrashing.
The candidate must still pass the existing verified PostgreSQL transfer
path, including a fresh in-transaction eligibility recheck and witness CAS.
Emergency failure and critical-quota paths remain independent of elective
ranking. Restart conservatively resets the candidate dwell.

## Present boundaries

* The phone shows an advisory explanation, not a promise to switch.
  The production factory enables the intelligent elective gate for the
  existing Neon/Supabase pair. Missing comparison factors still block discretionary
  transfers. Phone ranking remains read-only; the separate owner-requested
  promotion gate is not changed.
* D1 and Turso cannot be certified by a shadow copy, provider health, or
  a local adapter test. A live single-provider owner still requires the
  independent authority and durable journal to be qualified.
* The router samples PostgreSQL connection byte counters around each
  checkpoint transaction, including BEGIN and COMMIT. Only after both
  commits and the witness seal does it estimate the penalty of repeating
  that sync. It sums each endpoint’s received and sent bytes divided by
  its own verified transfer allowance, capped at one. This excludes setup,
  external billing overhead and witness traffic. Missing counters, stale
  seals and provisional entitlements block this comparison. The phone
  shows the measured traffic separately from logical payload. Health
  timestamps come from each live PostgreSQL endpoint independently of
  the snapshot probe batch and expire after two hours.
* Phone policy changes need a verified owner-authorized global routing
  preference and durable versioned configuration; ordinary room-scoped
  preferences and localStorage cannot grant global database ownership.

## Quota evidence

Use existing management sources and bounded cached refreshes. No database
is woken to calculate this advisory ranking. Neon reports project compute
and transfer, and provider-supplied reset/limit when present. A branch
logical size, database measurement, or byte-hours cannot establish full
project storage entitlement. Supabase requires organization-wide uncached
and cached egress, and matching project database size; SQL credentials
alone cannot retrieve organization billing metrics. D1 uses account row
counters and observed storage, with UTC daily row resets; published
allowances are not a verified account-specific entitlement. Turso uses
organization-scoped rows/storage if supplied, otherwise the database
scope remains partial. Unknown reset or account limits are not invented.

Relevant official documentation:
- https://neon.com/docs/introduction/usage-calculations
- https://neon.com/docs/introduction/plans
- https://supabase.com/docs/reference/api/v2-get-organization-usage-meter
- https://supabase.com/docs/reference/api/v2-get-organization-billing-subscription
- https://developers.cloudflare.com/d1/platform/pricing/
- https://turso.tech/pricing

Qualification and write durability are separate from scoring. All staged
paths must preserve existing records, require independent verified owner
authority, and reject an uncertain acknowledgement; no tests may force
production failover.

## Optional scoped metadata integrations

The optional Supabase Management API collector accepts
`SUPABASE_USAGE_MANAGEMENT_TOKEN`, `SUPABASE_USAGE_ORG_SLUG`, and
`SUPABASE_USAGE_PROJECT_REF` as server-only configuration. A fine-grained
organization token needs Billing Read and Organization Projects Read only.
It must match the existing restricted live replica, not an unrelated
Supabase project. It performs fixed-origin GETs for membership, subscription,
meter definitions and usage, with bounded refresh and error backoff. No
token is passed to the phone or stored in the repository. The Alpha meter
does not document an ingestion-completeness watermark: report its counters
as provider-reported provisional observations, never a grant for elective
promotion. Missing authorization or an unsupported response stays unknown.

For D1, `CLOUDFLARE_D1_USAGE_METADATA_TOKEN` can additionally authorize a
bounded, account-scoped metadata-only database list. Require a complete
single-page inventory with unique IDs and the existing database. Show the
observed total storage without treating published free allowance as an
account-specific limit. Missing metadata access does not invalidate existing
row analytics. Neither option enables a new provider or any paid plan.


## Connected Neon branch observation

The regular management project response may carry the explicit
`branch_logical_size_limit_bytes`. At most once per hour, a matching
read-write endpoint's exact branch is observed with a targeted management
GET. Only fresh, matching provider observations are displayed, with the
branch's reported logical size and separately timestamped provider byte
limit if present and uncontradicted. No SQL, new credential, additional
liveness check or persistent history is introduced; branch identifiers
are neither exposed nor persisted.
The branch observation lives outside project quota metrics and cannot
change elective/critical routing, quota alerts or optional-work reserves.

Neon's documented hard write cap applies to a branch, whereas its
project-total warnings account for activity on child/deleted branches.
Neither branch size nor the sum of currently listed branches is a verified
project-wide allowance; the election gate still requires project storage
evidence. References:
[Retrieve branch details](https://neon.com/docs/reference/api/branches/get-project-branch),
[Neon plans](https://neon.com/docs/introduction/plans),
[Usage calculations](https://neon.com/docs/introduction/usage-calculations).

## Explain retention without inventing a score

The advisor exposes a specific blocker when the current provider has
incomplete evidence, or when all certified alternatives share one reason
for retaining the current writer. With differing reasons, each candidate's
own reason remains visible. The per-candidate comparable evidence list is
evaluated even when an authority/checkpoint, quota or transfer-cost gate
stops ranking; it is not a score or an eligibility grant. The phone labels
the actually scored factors separately and does not imply that partial
comparisons were used when no final score exists. These diagnostics use
only the already cached observations and add no provider probes or writes.
