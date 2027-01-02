# Relay idle traffic diagnostics

The scheduler's quiet period does not guarantee the hosting service sleeps. An existing client connection, periodic requests, and inbound WebSocket frames can keep it active independently. Hosting telemetry determines whether sleeping actually occurred; aggregates only help distinguish traffic categories.

## Scope of this change

- A hidden, disconnected phone stops initiating status probes and connection retries. Foreground visibility, `pageshow`, or an online event resumes the existing connection logic. Pending and authenticated sockets remain intact. A deliberately cancelled status request cannot overwrite newer foreground recovery state.
- The existing heartbeat periodically reports saturated, fixed-cardinality inbound traffic counts in memory: HTTP route categories, upgrades, recognized authenticated connection roles, and frame classes. No raw route, identifier, message, credential, document or address is logged. No new endpoint, database operation, timer, persistent storage, or outbound request is created.
- Active sessions, existing authorization checks, and database recovery rules are unchanged. Companion and extension traffic has not been suppressed. This is not a guarantee of nighttime sleep or a replacement for the existing scheduler.

## Negotiated heartbeat pause for hidden phones

During a confirmed scheduler sleep window with resource saving enabled, a hidden authenticated phone can request a pause on its ordinary ping. The relay returns a bounded duration only when all phones in the room have opted in and the room is without a connected PC, helper, Companion or known pending room work. The relay checks the room again on each protocol heartbeat. A peer joining, foreground ping, loss of database authority, or a newer confirmed scheduler state that is not sleep restores ordinary probes. The phone keeps its socket and probes on foreground return. Legacy clients and protected playback retain their existing behavior.

The scheduler report must be less than 15 minutes old. No extra Worker request is made for negotiation. Pauses expire after at most 45 minutes or at scheduled prewake, whichever comes first. With the default enabled schedule, scheduler probes stop at 01:00 and resume from 09:55 Asia/Jerusalem, subject to existing budget controls. Connected desktop clients still need an independent, verified wake path before standby can be enabled for them.

## Verification

Run `npm test` in `server/`, including the new phone transition and traffic counter tests. Real WebSocket regression tests exercise the existing protected-playback implementation locally. The isolated tests do not qualify a hosted deployment or demonstrate power savings.

After normal service recovery, compare passive hosting CPU/instance-hour telemetry across a full configured quiet window with the aggregate traffic categories. Verify foreground reconnect, active playback, authorized document synchronization, and scheduled wake. Do not interrupt active users or weaken authority validation merely to obtain a sleep measurement.


## Local relay callback fence (not desktop standby activation)

The existing relay callback drain maintains an opaque process-local generation.
A future wake handoff can capture a fence only while all three tracked callback
categories (connection, socket message and data HTTP) are empty and revalidate
the exact same fence synchronously at its final local barrier. A callback that
starts and finishes in between invalidates the fence even if both aggregate
snapshots are zero. A fence from another drain/process, a copied/serialized
token or an in-flight callback cannot pass. The fence is not an admission lock
and never blocks, cancels or interrupts work.

This is a necessary local component, not proof of application quiescence: the
existing peer membership, file/AI watch state, update and playback demand,
provider background work, owner consent and independently qualified broker
must still be proved before actual idle transition. No desktop disconnect or
heartbeat suppression is enabled by this change.
