# Intelligent database selection: evidence, not a new authority

The current production router has a fenced PostgreSQL pair (Neon and
Supabase) and a D1 witness. Its elective failback path only considers
Supabase → Neon, requires fresh quota evidence from both and a material
capacity advantage, and verifies the exact sealed standby again before
consuming the witness. Quota expansion alone cannot establish a better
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

* The phone shows an advisory explanation, not a promise to switch. The
  active production policy remains legacy until the neutral path is
  independently qualified and intentionally activated. The internal
  intelligent-selection test entry point does not expose a phone command.
* D1 and Turso cannot be certified by a shadow copy, provider health, or
  a local adapter test. A live single-provider owner still requires the
  independent authority and durable journal to be qualified.
* Comparable transfer cost, provider-specific workload latency and stability
  are not yet available from the live monitor. The aggregate storage request
  latency counter is not an apples-to-apples workload measurement.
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
