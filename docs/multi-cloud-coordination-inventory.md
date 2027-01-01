# Explicit owner coordination metadata report

This is the first bounded read-only production-capable preparation seam, not
hosted qualification, ownership migration, D1 primary experiment or DDL.
It never reads app rows, raw witness body, credential or voter state, creates
a table/role, seeds a slot, writes data, elections, runs an automatic provider
check or mutates existing authority. Existing owner and normal app path remain.

The owner phone's Cloud Manager > replication > Coordination metadata panel
has an explicit button. A normal refresh only returns a passive capability
flag, never starts this check. The dedicated ops_coordination_inventory
command contains only the existing request ID; no caller-chosen provider,
SQL, role, database or mutation argument. Server rechecks verified current
owner phone, ready router and same identity before/after request. Guest,
degraded, stale/disconnected or unauthorized request returns no private
metadata. The response is sanitized status flags; no provider resource hashes,
URLs, role identifiers, raw SQL results, app records or credentials.

One relay-wide five-minute cooldown starts only on an admitted attempt.
Actual current Supabase endpoint must be natively branded and have an
acknowledged recent transaction (30 seconds), verified current sealed owner,
healthy active session, real provider quota normal, existing local reserve
and no optional deferral. Never probes Neon under current policy and never
probes standby. No optional metadata calls hold the normal router writer
serialization queue; current readiness and owner are checked around calls.
PG one existing endpoint transaction with 2s statement timeout and one fixed
catalog SELECT (existing optional database-size accounting may still run on
that already-used connection). Native role/owner membership and effective
privilege flags are bounded metadata, not a complete admin/role audit;
database bytes are this DB only, never full account entitlement or plan.

D1 one fixed sqlite_schema-only SELECT through existing actual configured
private D1 endpoint. Current verified witness/owner, healthy active session,
verified account row reserve and provider quota normal required. Existing
D1 optional meter accounts this request; strict primary meta=true required,
no dummy UPDATE fallback. Current legacy witness table existence and exact
coordination table catalog definition/no triggers/custom indexes are checked,
never witness body or coordination table rows. Missing metadata or scope
means unknown; no error affects live router authority/circuit breaker.

Readiness changes during optional calls discard affected current observations.
No report is persisted; page reload/reconnect/normal refresh removes it.
No positive observation grants authority, enrollment, role qualification,
native restore/no-rollback proof, paid plan or authorization to provision.
Subsequent exact empty coordination-only DDL, real hosted voter qualification
and genuine independently committed retired head require separately reviewed
explicit scope. User's no Neon wake / D1-Turso app-primary freeze preserved.
