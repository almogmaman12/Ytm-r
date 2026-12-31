# Turso Cloud isolated synthetic validation helper

This standalone module is not wired to production. It has no primary promotion
path and always reports `eligible:false`. Its default is metadata-only;
resource lifecycle requires separate owner authorization and durable one-shot
attempt claim. No real provider calls were made during implementation.

## Contract

`preflight(env,{fetchImpl,now})` uses only GET requests to the official Turso
Platform API, with the existing `TURSO_API_TOKEN` (or `TURSO_PLATFORM_TOKEN`),
`TURSO_ORG_SLUG` (or `TURSO_ORGANIZATION`) and validated
`TURSO_DATABASE_URL`. The response is a sanitized aggregate summary. It checks
the exact organization, `plan_id=free`, explicit `overages=false`, no read or
write block, an unfiltered bounded database inventory, current-cycle
organization usage, and that the configured live database and existing single
group match independent metadata. No missing usage field, partial count,
unknown plan, or stale sample is treated as free capacity.

The published Free reference is 100 databases, 5 GB storage, 500 million
monthly rows read, 10 million monthly rows written, and 3 GB sync allowance.
References are not forecasts or an account-specific capacity reservation.
This helper requires 20% headroom on each metric, including one candidate slot
and a 1 MiB maximum candidate size.

`lifecycle(env,{allowCreate:true,claimAttempt,runSynthetic,fetchImpl,now})`
returns an object with `validate()` and `status()`. The caller MUST provide
a durable atomic one-shot `claimAttempt({operation,attemptId})` that remains
claimed across process restarts (including if there is no response). The
synthetic identifier is random 128-bit hex, never a caller-provided existing
database name. A trusted, reviewed test module receives only a bounded
`sendBatch` bound to the ephemeral database, not its credential, full
management client, original database or live application data. It must
return `true` only on independently verified synthetic test results. No
untrusted code, user SQL, existing database token, or live application data
may be passed in. The helper limits 24 transaction batches, 32 steps per
batch, 256 KiB request body, 1 MiB response body, and an absolute destination
host. Tests should be tiny and fixed; no SQL workload designed to exhaust
row quotas. A current-cycle sample is not a hard quota reservation, so
integration must also enforce the owner's global validation budget.

If the authorized lifecycle runs, it checks that its random name is absent,
consumes the durable attempt, and creates exactly one new empty database with
a 1 MiB size limit in the existing verified group. No seed, new group, extra
region, plan change, overage changes, or account creation are possible.
Creation must acknowledge the exact generated name, expected data host, and
a new immutable database ID; independent readback must agree before token
creation. The test database configuration must verify the size limit and
disable cross-database ATTACH, with explicit blocks/delete protection absent.
A missing or ambiguous configuration field fails closed. The official
[configuration read](https://docs.turso.tech/api-reference/databases/configuration)
now marks `allow_attach` deprecated; the documented
[update](https://docs.turso.tech/api-reference/databases/update-configuration)
does not establish that an omitted field means false. In the previous isolated
attempt the readback did not confirm `allow_attach:false`. Do not treat
deprecation or a successful PATCH as proof of isolation. A further hosted
attempt requires either explicit safe readback or official evidence of a
database-scoped principal that cannot reach any other database even when
the field is absent. Until then no test SQL or data-plane token is issued.
A short-lived
database-specific 5-minute token is obtained once; expiry is checked, never
logged, and never returned to the caller. The provider validates its signature.
All in-flight batches finish before cleanup.

Cleanup requires another exact identity readback immediately before a single
DELETE for the synthetic name. Successful deletion acknowledgment, 404
readback, and independent list proving that the candidate ID/name/host are
absent while the original database remains unchanged are required. The public
Platform API's DELETE endpoint addresses a *name*, not a conditional immutable
ID. The random name and fresh identity check mitigate normal concurrency
but cannot mathematically exclude concurrent administration replacing that
name between readback and deletion. Do not enable the path without exclusive
ownership of the generated namespace. Ambiguous create/delete acknowledgments
or changed identities never trigger blind retries or adoption by name; the
durable attempt stays blocked pending explicit review. This is intentionally
conservative and may leave a tiny orphan synthetic database rather than risk
deleting an unrelated object. A successful test is isolated capability
evidence only, not a production primary proof or a guarantee of zero charges.

## Official references

- https://docs.turso.tech/api-reference/organizations/retrieve
- https://docs.turso.tech/api-reference/organizations/usage
- https://docs.turso.tech/api-reference/databases/list
- https://docs.turso.tech/api-reference/databases/create
- https://docs.turso.tech/api-reference/databases/retrieve
- https://docs.turso.tech/api-reference/databases/configuration
- https://docs.turso.tech/api-reference/databases/create-token
- https://docs.turso.tech/api-reference/databases/delete
- https://docs.turso.tech/api-reference/groups/retrieve
- https://turso.tech/pricing

Run `node --test turso-isolated-preflight.test.js` with synthetic fixture
transports. No provider credentials or network access are required for tests.
