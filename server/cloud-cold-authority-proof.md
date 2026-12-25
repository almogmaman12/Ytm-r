# Legacy startup authority: evidence and required recovery

The existing v1 witness always retains the last sealed checkpoint while a
writer owns a dirty generation. Observing the D1 witness at a dirty generation
and the corresponding active local database guard can identify the last seen
owner, but it does not exclude a correlated restoration of both reachable
stores while their legacy peer retains a newer active generation. Two synthetic
histories in `relay-recovery.test.js` intentionally have identical reachable
observations until the peer guard becomes readable; only one can safely
resume. No alternative writer is authorized based on unavailable data.

Cold-start readiness remains dependent on the two legacy durable guards until
an independently verified irreversible retirement and separate authority
journal are established. The new internal query, named-dispatch and checkpoint
guards explicitly require successful cold-start proof, in addition to the HTTP
and WebSocket checks. A running verified router still uses normal fenced
failover; no stale grant is cached on cold start. The isolated recovery policy
now bounds repeated failed provider and journal inspections with exponential
backoff; it never changes a pending transfer or retries an alternate target.

The provider management API is not a trustworthy upper bound on application
writer epoch. Neon documents SQLSTATE 53000 when compute or transfer quotas
block database connections; administrative API project or endpoint status does
not return the exact application guard. Historical encrypted backups and
ordinary logs provide lower bounds, not proof that no newer committed state
exists. See https://neon.com/docs/introduction/plans and
https://neon.com/docs/reference/api/operations . Do not use a quota bypass,
force a failover, alter legacy fences or hide protected recovery indications.

After exact read access returns, verify both guards and complete current
canonical checkpoint before authorized migration. Independent journal and
portable providers remain isolated until their actual hosted guarantees,
complete data-plane fencing, reconciliation and retirement are verified.
