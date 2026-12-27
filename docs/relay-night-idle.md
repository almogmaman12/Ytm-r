# Relay idle traffic diagnostics

The scheduler's quiet period does not guarantee the hosting service sleeps. An existing client connection, periodic requests, and inbound WebSocket frames can keep it active independently. Hosting telemetry determines whether sleeping actually occurred; aggregates only help distinguish traffic categories.

## Scope of this change

- A hidden, disconnected phone stops initiating status probes and connection retries. Foreground visibility, `pageshow`, or an online event resumes the existing connection logic. Pending and authenticated sockets remain intact. A deliberately cancelled status request cannot overwrite newer foreground recovery state.
- The existing heartbeat periodically reports saturated, fixed-cardinality inbound traffic counts in memory: HTTP route categories, upgrades, recognized authenticated connection roles, and frame classes. No raw route, identifier, message, credential, document or address is logged. No new endpoint, database operation, timer, persistent storage, or outbound request is created.
- Active sessions, existing authorization checks, and database recovery rules are unchanged. Companion and extension traffic has not been suppressed. This is not a guarantee of nighttime sleep or a replacement for the existing scheduler.

## Verification

Run `npm test` in `server/`, including the new phone transition and traffic counter tests. Real WebSocket regression tests exercise the existing protected-playback implementation locally. The isolated tests do not qualify a hosted deployment or demonstrate power savings.

After normal service recovery, compare passive hosting CPU/instance-hour telemetry across a full configured quiet window with the aggregate traffic categories. Verify foreground reconnect, active playback, authorized document synchronization, and scheduled wake. Do not interrupt active users or weaken authority validation merely to obtain a sleep measurement.
