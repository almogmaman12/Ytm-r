# Turso emergency outbox candidate — inactive

This is an alternate **queue store**, not an application primary or an ownership
witness. It reuses the existing encrypted, expected-version layout-only outbox.
Turso documentation states that AWS-region diskless deployments acknowledge
after object-storage persistence for users registered or upgraded after
2025-03-17, including Free. This is a storage durability commitment, not a
service uptime or partition-consistency guarantee, and a newly created database
does not itself establish the account's registration/upgrade eligibility.

## Boundaries

- `createTursoOutbox` accepts a separate, dedicated queue database URL,
  database-scoped token and 256-bit random generation marker in trusted server
  configuration. It rejects the configured application/shadow URL and token.
  Different token strings alone are not scope proof: the trusted provisioner
  must verify the credential is scoped specifically to the queue database.
- Fixed SQL templates only, verified dedicated schema/marker in each atomic
  Hrana batch, server-controlled commit and rollback. No external SQL route,
  automatic provisioning, claims based on stale replicas or automatic reset
  if marker/data is unavailable. Readback failure is unverified.
- The encrypted records, fixed operation UUID, immutable intent digest,
  expected layout revision and fresh owner checks are handled by existing
  `createCloudOutbox`. No guest, room-token-only, password, auth, permission,
  document access, music/Windows actions, or arbitrary operations are queued.
- At recovery, fresh owner verification and an independently fenced
  authoritative transaction must atomically compare the layout revision,
  apply a change and store its immutable receipt. A lost claim/send
  acknowledgment is quarantined; lookup only, never blind retry.
  Unapproved, uncertain and expired operations are not silently deleted.
  Owner acknowledgment of nonapplied terminal entries requires a valid
  authoritative receipt. Successful history is retained up to 128 separately
  from the unresolved capacity of 128.
- Each transaction requires a conservative explicit reservation before making
  its request: 1 request, up to 8192 estimated row reads and 16 estimated row
  writes. These are internal conservative bounds for fixed SQL and bounded
  queue schema, not measured provider charges or an allowance guarantee.
  Account-wide data-plane accounting and separate primary/witness reserves
  must be proven before operational activation.

## Activation prerequisites (not implemented as a live path)

1. Verify current organization Free plan, overages disabled, account usage,
   database allotment and storage/row quota headroom. No upgrade.
2. Verify the existing group's actual primary region is an AWS region covered
   by Turso's durability commitment, and verify the account registration or
   upgrade date satisfies the published cutoff using trusted provider/account
   evidence. If exact timestamp or qualification is unavailable, obtain
   provider confirmation; do not infer eligibility from database age, region
   names or an environment flag. A separate database in the same group is
   not independent regional availability.
3. Explicitly authorize creation or selection of a dedicated empty queue
   database within the existing account; provision the fixed schema once,
   preserve deletion protection, issue and verify a queue-only credential and
   save the independent generation in secure server-only configuration. Never
   reuse a synthetic probe database or the existing primary, shadow, backup,
   account-management token or group-wide credential. Stop if configuration
   or quota is not verified.
4. Run isolated synthetic atomic write/readback and reconnect/restart tests
   against the exact provider runtime; verify ambiguous outcomes and rollback
   without intentional outage/quota exhaustion. Capture measured account
   consumption. An actual remote capability test does not prove the provider
   survives every hypothetical failure.
5. Independently verify owner authentication during admission, revocation,
   fenced replay/receipt durability and reconciliation using the recovered
   application primary. A queue may never replace the write witness.
6. Obtain independent review and explicit deployment approval before allowing
   any real queued operation. Until these requirements are met,
   `durable:false` is unconditional.

The current Free Render ephemeral filesystem cannot supply durable storage,
Redis is blocked when eviction is enabled, and KV cannot supply atomic queue
claims. Turso could make encrypted layout intents survive a Render process
restart if its actual qualification is proven, but cannot provide service while
Turso or the entire account's quota is unavailable. If no eligible store is
available, return failed or pending confirmation, not durably queued.

## Verification

`node server/cloud-outbox-turso.test.js` exercises disposable persistent SQLite
files through the existing Hrana transaction encoder/decoder and a synthetic
HTTP response. It tests concurrent CAS, bounded history, failed identity,
quota denial before dispatch, response size checks, reopening, uncertain
claim and application commits and corrupt receipt recovery. No live Turso
request, database creation, credential access or production modification.

Official references:
- [Turso durability guarantees](https://docs.turso.tech/cloud/durability)
- [Turso Cloud and Platform API](https://docs.turso.tech/turso-cloud)
- [Turso group creation](https://docs.turso.tech/cli/group/create)
