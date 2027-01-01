# Account Analytics Read only: isolated first-hosted D1 quota alternative

The Cloudflare account token UI may not expose the D1 Metadata Read role
documented by the D1 REST API. D1 Read includes SQL query access and is
deliberately not requested. Never broaden to account administration,
token-management, D1 content read/write or a production credential to
obtain a storage list. The earlier Metadata Read path remains unchanged.

Policy version 2 uses only the already scoped Account Analytics Read
credential and the documented GraphQL d1AnalyticsAdaptiveGroups daily row
metrics plus d1StorageAdaptiveGroups grouped maximum databaseSizeBytes.
Official source: https://developers.cloudflare.com/d1/observability/metrics-analytics/
and https://developers.cloudflare.com/d1/platform/pricing/. Actual analytics
may be sampled/delayed, not a linearizable quota counter.

An independent fresh dashboard observation must verify the complete current
DB identity inventory, genuine Workers Free plan, no concurrent unrelated
provisioning during the isolated scope, and conservative rounded-up actual
storage sizes of each isolated app/control/authority DB after setup.
This observation is an actual required reviewed input, not a presumed
property of a token. It must remain current for the exact reviewed attempt
(maximum 30-minute age and expiry, refreshed for later segment).
If this evidence is unavailable, stop.

Account storage is conservatively charged as count of independently
observed existing DBs × documented Free 500MB per-DB cap. For five DBs
this is 2.5GB, not an assertion of actual storage consumption; growth of
existing unrelated DBs cannot exceed these caps. Free account cap 5GB,
maximum ten DBs; inventory with 10 DBs is denied under this alternative.
The assumption of no newly provisioned DBs is essential. Unknown storage
analytics entries are returned as null and explicitly listed. Do not sum
partial samples as complete account storage. Each isolated DB bound uses
the maximum of independently observed dashboard upper bound and available
provider maximum storage sample, plus the separately reviewed conservative
growth reserve for all setup/activation and previous attempts. Unexpected
DB IDs, duplicates, missing/malformed/partial billing results, stale/future/
rollback clocks and inadequate margin are rejected. Account cap and
per-isolated cap must retain ten times reviewed per-attempt safety reserve.
Current provider read/write observations are refreshed immediately in-run.
No actual provider calls or extra authority are added by tests.

Static approval omits metadataScope and metadataScopeVerified, and no
Metadata token is provided to the workflow. quotaPolicy has version 2,
entitlement verified_workers_free, quality official_billing_and_inventory_upper_bounds,
maxAttempts 8, nativeUnitsPerAttempt 32, reviewed perAttempt and
setupAndActivationReserve positive bounds (same caps as v1), inventoryProof
and SHA256 of its exact JSON.stringify bytes. inventoryProof requires:
version 1, source independently_verified_dashboard, complete true,
soleProvisioningVerified true, exact accountDigest, exact inventoryDigest,
actual inventoryObservationDigest, storageObservationDigest and
soleProvisioningEvidenceDigest,
freeDatabaseCountLimit 10, freePerDatabaseBytes 500000000,
freeAccountBytes 5000000000, exact complete current databaseIds,
isolatedStorageUpperBounds [{databaseId,upperBytes}] for the exact three
isolated roles, observedAt and expiresAt. The digest and all bounds are
covered by the native independent review of the exact upload/segment.
No unknown value becomes a verified measurement. If a provider lacks the
documented storage dataset or the exact query fails, fail closed.
