# Isolated provider-neutral read-ready cold startup

This new module is **not imported by server.js**, accepts only explicit
isolated native adapter transport contracts, and remains production-ineligible.
Do not activate by changing a boolean or using fixture evidence. It is a
minimal bridge between qualified incumbent continuity and real service routes,
not a new ownership-election protocol or full journal.

The caller must supply the exact independently pinned deployment namespace,
owner provider, native resource digest, irreversible legacy retirement digest,
current authority digest, accepted head digest and lease ID. A trusted
independent verifier returns an immutable canonical projection of the verified
signed authority/head/lease and associated exact native claim/checkpoint,
including an independently accepted native materialized floor and bounded
not-before/expiry. No lease grant is inferred from a DO record, app DB health,
shared PC code, provider status, local file, backup or fixture. The projection
is a seam for qualified verifier output, **not a new signed wire format**.
The application proof gate requires exact pin match, provider/epoch/transfer
claim, safe int64 revision, 18-table schema/floor, conservative clock window
and unchanged proof during every read. At boot it checks the one selected
native adapter's active receipt/epoch/revision, verified active schema and
complete native data floor; subsequent scopes recheck exact proof/receipt
before/after every named operation and before returning staged data. The
native adapter itself must enforce its guard/claim inside transactions. No
other app DB is constructed, probed or selected; there is no raw PostgreSQL,
legacy fallback or new election. Production resource binding, trust root,
lease issuance, anti-rollback history, clock uncertainty and hosted
qualification remain separate mandatory prerequisites.

All nine actual portable service constructors are created once per verified
generation. Their readiness is explicit; system/ops boot writes await
journal admission, all mutations remain blocked. Startup permits only the
27 classified pure named reads, never the five read-shaped writes
(confirmShareAccess, loadCalendar, loadNotificationKey, loadSubscriptions,
readLayoutLease) nor other writes. The startup initializes the existing
schema-only device/layout/calendar/share/backup paths and listening settings
read. It does not prune activity, write relay boot events, flush telemetry,
rotate/create VAPID or alter any subscription. The existing known VAPID
public-key digest is required as trusted input; this seam does not read or
replace private notification keys. Existing strict readHost* bounded queries
stage device/calendar/push snapshot; no account authorization is published
until existing createPortableHost.refresh validates and binds it to the
same opaque generation. servicesReady stays false honestly until actual
journal-admitted service start and full writes exist.

Existing createPortableHost verifies the generation-scoped authenticate
and authorize callback before/after real read work; guest denial, old
opaque tickets, closed scope, lease expiry and proof loss fail closed. The
read facade is intentionally narrow: device lookup, activity list, AI
owner list (not public download which accounts access), Companion backup
read through its existing HMAC route, layout without mutating lease,
listening read/settings/export (no observation or flush). System/ops and
calendar mutation are not exposed. servePortableHttp buffers the actual
Companion handler's response until final authority proof; writes fail closed,
never fall back or return an application success. Only trusted internal test
handlers may use the scope; it is not a sandbox for arbitrary JavaScript.
No user route is registered, no push delivery, no scheduler, no provider
transport or credential changes. All operation responses remain synthetic.

Tests use the existing real local PGlite and SQLite v3 native guards/
operation adapters of all four dialects, synthetic independent Ed25519
lease/head signatures with pinned verifier output and an explicit trap on
each other provider. The actual local loopback Companion HMAC route and
existing host admission exercise cold process recreation, exact data
retention, guest rejection, no startup/prune/key writes or raw SQL, denied
writes, signed stale native floor, tampered proof and late scope expiry.
They do not establish hosted provider qualification, first-owner lease
issuance, distributed journal durability, physical PC connection, or real
Render cold reboot. No production activation should precede those proofs.

## Real entrypoint integration boundary (still closed)

Explicit CLOUD_AUTHORITY_MODE=independent_required now constructs a private
immutable production cold-entry object in the existing router's blocked
branch. Its startup always rejects with INDEPENDENT_AUTHORITY_UNQUALIFIED;
its raw and named operations remain the original blocked router's
rejections. No credentials, provider pools, legacy witness, catalog fallback
or boot operations are created by that branch. The factory accepts no
arguments, host/verifier injection, setter, runtime flag beyond selecting
the existing closed mode, fixture proof or external permission. It cannot
open normal relay sessions or activate independent authority in production.

The actual server phone_layout command has a separate independent-mode
branch before existing legacy execution. Writes are rejected; the sole
read is delegated to the private cold entry, and its unavailable or failed
result never falls back to the legacy phoneLayout/cloudManager path. The
default legacy route, permissions, rate limit, existing input validation,
wire shape, exact version encoding and mutation outcome behavior remain
unchanged. In this release the new read cannot return application data in
production because the factory has no qualified host. Normal upgrade and
join stay fenced; no new public endpoint or guest capability exists.

A separate explicit isolated factory composes the same fixed layout read
boundary with the previously tested portable cold host. An opaque host
ticket is minted only after current trusted authenticate/authorize
callbacks; it binds exact server-selected room scope and socket. A pending
request is checked before and after the actual named loadLayout operation,
and current owner identity is rechecked in the synchronous final send
after all runtime proof checks. No readLayoutLease or arbitrary writer can
run through this path. Tests read an existing layout from the local native
Turso/SQLite adapter, preserve an exact int64 version, reject alternate
room scope and guests, fail closed on owner change during final send, and
exercise the actual server branch against a legacy access trap. They do
not constitute live admission or hosted qualification. A future reviewed
production factory must construct a branded qualified private verifier
and transport and integrate actual owner admission and all-nine service
readiness before any normal session can be enabled; do not reuse the
isolated factory or set databaseReady from read-only readiness.
