# Overnight relay idle readiness (passive, not an enabled sleep mode)

## What is actually preventing Render sleep

According to [Render's free service documentation](https://render.com/docs/free), inactivity means a continuous 15-minute period with no incoming HTTP **or** existing-WebSocket messages; the next HTTP request or connection can start a cold instance. Render's [WebSocket changelog](https://render.com/changelog/free-web-services-now-remain-active-while-receiving-websocket-messages) confirms that existing messages keep a free service awake. Merely stopping the scheduler's liveness requests cannot create that idle period while connected clients still send traffic. Ignoring packets within the relay does not stop Render's ingress from seeing those packets.

The code paths currently preserving normal availability are:

| Client | Existing traffic / reconnect behavior | Boundary that must remain safe |
| --- | --- | --- |
| Windows Companion, `companion/NativeMonitor.cs` | ClientWebSocket transport keepalive 25s; `Snapshots()` sends an application ping about every 15s, snapshot and authorized AI-share list about every four ticks, and document-watch changes; `Run()` retries after a transient disconnect, with separate authentication cooldown and resume handling. | Do not suspend controls, document changes, authorized unsaved synchronization, updates, or verified pending operations. |
| Browser helper, `extension/background.js`; basic flavor `server/basic-extension/background.js` | `ensureAgent()` directly connects to Render, pings about every 20s after auth, publishes capabilities/calendar. Retry backs off to 60s for ordinary disconnects; `agent-check` runs each minute and re-establishes the helper. | Do not disable the helper or its ability to reopen the music tab, and do not bypass the rejected-authentication cooldown. |
| PC music-tab script, `server/public/ota/content.js`; bundled basic flavor | Direct authenticated connection, periodic 20s ping, reconnect and a fresh probe on resume/visibility change; player state and queue messages may also be arriving. | Playing media or active controls, including directly connected peer control, must not be interrupted. |
| Phone PWA, `server/phone/js/connection.js` | Existing live connection heartbeat and ordinary on-demand reconnect; hidden pages avoid initiating background readiness/reconnect requests but a previously established live socket is not discarded merely because it is hidden. | Preserve active owner/paired sessions and existing access requirements. Never use inactivity of a browser document to infer account permission, revocation, or an unused PC. |

Other HTTP clients, scheduled traffic, OTA checks, diagnostics, and authorized document access can legitimately wake Render. No scheduler label, absence of a command, or presence of a connected background helper alone proves that the workspace is idle. Actual billing/suspension can only be confirmed from independent provider observations.

## Passive diagnostic evidence added

The existing relay heartbeat now samples only bounded, aggregate in-memory values from current room relationships (no additional timer, network call, database access, storage or permission check against an external service):

- authenticated open role counts at each sampled point, including only currently active paired-phone relationships;
- counts where the latest reported PC state says playing (not a fresh playback verification), unknown/missing PC state, rooms with known pending request slots, known in-flight receipt count, and whether a protected connection is present;
- window sample count, latest counts, and peaks across the window.

The existing bounded 10-minute incoming traffic counters also classify known application/protocol heartbeats and periodic snapshot message **forms** separately from other/possible work, per authenticated role. A state or snapshot may accompany real use; AI-share requests, document changes, commands, and unclassified authenticated types remain possible work. This classifier never labels a user, identifies a room, retains a raw path, stores a payload, or decides whether to sleep. Empty windows still produce no aggregate log. An observed zero or a missing later log is not proof of idle, zero pending operations, successful connection handover, or actual provider suspension.

Existing scheduler activity, heartbeat timing, sockets, reconnect policy, commands, and authorization are unchanged.

## Necessary independent wake channel before changing clients

`server/relay-scheduler-worker/wake-channel-fixture.mjs` is currently an isolated synthetic protocol fixture. It validates time-bounded signed grants, possession proof, per-instance generations and revocation, replay-limited reconnect notices and fail-closed unavailable/ambiguous outcomes using a fixture store. Its default HTTP route returns 404 and it does not accept real WebSockets, persist to a real hosted Durable Object, enroll the actual Companion or extension, or wake a PC. Do not publish it as a functional wake path or activate standby behavior because its isolated tests pass.

A local step toward that qualification is now available in
`server/relay-scheduler-worker/wake-channel-do-fixture.mjs`: it executes the existing
signed protocol with a real local Workerd SQLite Durable Object transaction adapter.
An explicit synthetic initialization binds a test object's state to one scope, pinned
relay verification key and DO identity. The adapter checks expected schema, bounded
canonical state and monotonic sampled clock, and commits the fixture's lease/replay
mutation atomically. Missing state, malformed state, mismatched binding, unexpected
schema/trigger or clock rollback fails closed. The local test harness disposes and
recreates Workerd over the same persistence directory, proving the scoped lease,
revocation and replay records survive that isolated restart; notice sinks remain
process-local and no lost/offline notice is replayed. Its default HTTP route is still
404, and synthetic internal controls exist only inside the test entry string.
Run explicitly with `cd server/relay-scheduler-worker && node --test wake-channel-fixture.test.mjs wake-channel-do-fixture.test.mjs`.

This is a storage qualification, **not** a deployed wake service, hosted isolation
proof, actual WebSocket hibernation/attachment recovery, protection against a
coherent storage rollback, real-client enrollment, or demonstration of Render sleep.
No production Worker/client integration or binding has been added. The marker validates a monotonic time sample at transaction entry, not every subsequent clock read inside the signed protocol. Within-call clock rollback and final delivery-time authorization require a qualified transaction-bound time source and fail-closed send check before production activation.

An additional **local transport qualification** is available in
`server/relay-scheduler-worker/wake-channel-ws-fixture.mjs`. The separate Miniflare test
uses actual local Workerd `acceptWebSocket`, `getWebSockets`, and serialized attachments,
with the existing signed grant, possession proof, durable nonce and revocation protocol.
A reconstructed socket is not intrinsically trusted: the fixture revalidates its strict
attachment version, signature, possession, expiration and exact persisted scoped lease
before supplying a reconnect-notice sink. Unknown/invalid attachments and superseded
sockets are denied, incoming WebSocket data cannot trigger commands, and the only
outgoing frame is an already authorized reconnect notice. The fixture's default
HTTP route remains 404; the WebSocket upgrade entry exists only in an ephemeral local
test harness with fictional keys, not in the deployed Worker.

The local test waits 35 seconds without requests and checks the actual Durable Object
constructor marker changes while its WebSocket remains registered; it then verifies
a fresh reconnect notice crosses that same real socket and duplicate nonce is rejected.
It separately recreates the Workerd process with the persisted SQLite directory,
verifying no WebSocket is resurrected and the durable replay and revocation state
remain effective. This qualifies the observed local runtime and test configuration,
not a hosted account, automatic renewal, device enrollment, coherent storage rollback,
transaction-bound/final-delivery authorization timing, wake-only production service,
or actual Render sleep. No production endpoint, client changes, extra binding,
polling, command forwarding, or hosted traffic was added.

Run with `cd server/relay-scheduler-worker && node --test wake-channel-fixture.test.mjs wake-channel-do-fixture.test.mjs wake-channel-ws-fixture.test.mjs`.

A prospective production implementation must be independently verified before changing any existing client behavior:

1. **Dedicated wake-only Worker/DO transport:** host an independently qualified, bounded hibernating WebSocket transport. Cloudflare's [Durable Object WebSocket guidance](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) and [hibernation API reference](https://developers.cloudflare.com/durable-objects/api/state/) support hibernation and runtime-level reply behavior without waking application code for routine keepalives. Confirm actual plan allowances and costs using the existing account before relying on it. No new polling, arbitrary outbound proxy/URL, data read/write, command forwarding, credential enumeration or public wake-control endpoint. Durable grants/revocation and replay control must survive eviction and restart; process-local sink maps from the test fixture alone are insufficient. Signed reconnect messages may request only reconnection to the locally configured trusted Render origin, not execution of a user command, and cannot replace relay authentication. Loss of a socket/notice is not an acknowledged command or a durable queue.

2. **Enrollment while the current authenticated relay session is available:** reuse existing authenticated Companion/browser enrollment and permissions. A locally generated per-installation wake key must be protected by existing platform storage; relay issues a bounded, role- and instance-bound grant only after an authenticated normal session and required owner authorization for wake-only capability. Store only the dedicated wake key/grant on the client and public proof metadata in the Worker; never give the independent service the room token, PC code, document data, passkey secret or provider credentials. No new manual PC steps, no forced re-pairing. Validate actual Worker origin and signer from signed deployment configuration, not a user-controlled URL or incoming route. Expired/revoked grants, absent credentials, stale configuration, unavailable quota or unknown ownership deny standby. Renewal must be bounded, not periodic traffic to a sleeping Render. A first-generation legacy client that cannot enroll or prove reachability stays on existing behavior.

3. **Client seam and handover:** preserve direct normal operation in `NativeMonitor.Run()/Session()` and `ensureAgent()` while candidate wake transport is established in parallel. A qualified future signed update can add explicit negotiated standby to those loops: only after authenticated granted independent channel proof, a round trip proving reconnect to the same trusted origin, and current local indication that no protected work remains, may a client voluntarily leave the direct relay socket. The existing reconnect loop must distinguish qualified standby from accidental disconnect; unexpected wake-channel loss, grant expiry/revocation, restart, inconsistent status, local genuine action or failed handover must return to ordinary bounded reconnect rather than leave the PC unreachable. Existing authorization cooldowns cannot be bypassed. Track version/epoch and activation status on the server and both clients; default off, no new user configuration.

4. **Cooperative barrier, never terminate active sockets:** use a fresh negotiated acknowledgement from every participating client and a conservative inactivity evaluation that accounts for playing media, active/direct/paired phone use, current requests, actual user/document changes, remote updates and authorized background work. Re-evaluate at handover and abort on new work or uncertainty; never use the passive counters above as a shutdown authority. The music-tab direct connection and OTA/bundled variants need the same proof before voluntary standby; if that tab is playing or actively controlled, stay connected. A foreground phone or an unqualified existing live phone session is sufficient to keep the relay active. Any future hidden/inactive phone handover must be explicitly qualified, not inferred solely from visibility. Existing AI-share list/snapshot and file-watch paths need a verified way to detect authorized local content changes and initiate an authenticated on-demand reconnect; do not discard or delay promised live unsaved document synchronization or permit dormant sharing without existing file permissions.

5. **Actual on-demand wake sequence:** the phone's existing HTTP/WS path may wake Render naturally. It must first establish fresh authenticated access using existing owner/paired permission policy; only the trusted relay can then issue a fresh signed, replay-safe wake notice to the appropriate enrolled helper. The helper reconnects normally and only then receives authorized commands. The external scheduler's prewake remains shallow liveness only; never initialize a database or emit a user command merely from that probe. If pre-window client availability is required, qualify a signed schedule or explicit local voluntary reconnect at the trusted window boundary without an idle polling loop, preserving local timezone/DST and normal override policy. Do not report the PC as ready until its ordinary authorized reconnect is actually observed. User commands remain unconfirmed if an outcome is missing; no duplicate/replayed action.

6. **Release and gates:** require real isolated Worker/DO hibernation, restart, revocation, replay, outage, stale session, timing, and cost tests; real Windows Companion and extension (OTA and bundled closure behavior as relevant), active music, phone owner/guest, document permissions, suspend/resume and wake-on-demand tests on a disposable authorized profile; preserve existing update signing and rollback. Ship disabled via existing signed Companion release and extension automatic update only after both production client code paths are qualified, then separately approve and verify the hosted free-plan gate. Verify Render's real idle/billing behavior without intentional live disconnection, quota exhaustion or active user interruption. If absent, unsupported, or uncertain, retain ordinary connection/retry behavior and accurately report that background traffic can keep Render awake.

Until these conditions are satisfied, **no actual session shutdown, standby activation, live-client change, production Worker deployment, or guarantee of nightly Render sleep is made**.
