# Native receipt runtime observation

The existing verified owner Cloud Manager report now has a collapsed
**Native write receipts · observations** panel. It is a bounded in-memory,
relay-wide aggregate only; no new API poll, provider query, background task,
persistent record, logging stream or mutation is added.

For each of the existing native operations (mark alerts read, cloud warning
preference, cloud layout, AI share revocation), the panel distinguishes:

- **Enabled:** configured policy permits the optional path.
- **Configured:** the actual closed native adapter and route are present.
- **Local gate eligible:** the current existing relay/database verification
  and adapter availability gate pass. This is not a fresh strict witness
  observation, provider qualification, application admission or ownership.
- **Capability responses:** actual outbound server responses with a
  native-only grant or explicit unavailable/ordinary-only marker, where
  the existing route returns one. The panel itself creates no grant.
- **Verified receipt responses:** actual authenticated native-only
  receipt responses accepted by the outbound WebSocket's send call,
  including exact historical same-UUID readbacks.
- Definitive capacity, stale predecessor, busy lease nonadmissions;
  pending/unavailable responses; current-state-only or other responses.

The instrumentation classifies only existing owner-route response shapes
after the WebSocket send call returns normally. A rejected/closed socket
or ordinary uninstrumented command contributes no native receipt count.
This counts outbound frames, not successful delivery/receipt by the phone,
not unique operations (a retry's historical receipt response is another
frame), not independently durably accepted operations, and not database
occupancy. The configured shared 512-row maximum is displayed only as a
bound; actual durable occupancy is intentionally unknown in this
no-query view. Existing definitive no-effect outcomes are not counted as
verified receipts.

The data retains only four fixed operation classes, boolean statuses and
bounded integer counters (each capped at one million). No scope, UUID,
receipt digest, payload, link, room/user/client identity, credential, key,
database URL, raw error, network address or content is retained or logged.
The report is delivered only through the existing current authenticated
owner Cloud Manager route; it is not exposed via public liveness/readiness,
ordinary unauthenticated HTTP, guest, or device sessions. Counters reset
when the relay process restarts; zero is **no observed qualifying returned
response since this process started**, not proof that no historical
receipts exist.

This is passive operational evidence for the gradual native-only rollout,
not independent acceptance, durable journal ACK, retention/archival,
ownership election, split-brain/failover qualification, or a guarantee
against complete loss of the active native provider before checkpoint.
No provider credentials or resource configuration is changed.
