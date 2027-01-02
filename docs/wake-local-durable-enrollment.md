# Staged local wake enrollment and replay persistence

This change supplies the actual local durable storage prerequisite for the independent wake channel, not the hosted channel or a sleep switch. Neither the existing Chrome extension nor Windows Companion starts a broker transport, detaches a relay socket, changes heartbeat/retry cadence, or enrolls automatically. Normal direct sessions, authentication cooldowns, updates, file watches and active media remain unchanged. The current production gate stays off.

The browser implementation uses the extension-origin IndexedDB API with strict readwrite transaction durability, exact schema, a bounded checked enrollment and separate initialization sentinel, credential-binding digest, verified hosted qualification digest/expiry, owner consent generation, exact grant, and durable monotonic clock/nonce high-water. A nonce is acknowledged only on transaction completion; concurrent claims are serialized, expired nonces are pruned under the same transaction, capacity exhaustion, corrupted schema/record, missing authority and uncertain transaction aborts fail closed. The local data contains only a binding digest and public verification metadata; no device private key, room token or PC code is persisted by this store or sent anywhere. The sentinel is created unused only during brand-new schema creation and consumed atomically with the first enrollment. A revoke before first enrollment commits a separate exact tombstone in the sentinel; it prevents an installation already waiting on owner authority from creating a grant afterward. A missing or malformed sentinel, or missing current enrollment after initialization, fails closed without reseeding. Legacy v1 databases lack this independent initialization evidence and are rejected without modification; no automatic migration is safe solely from their contents. Default-off construction does not open storage.

The native implementation stores the same bounded logical proof in a dedicated DPAPI CurrentUser-protected local configuration file, not in document processing or ordinary settings backups. Cross-process exclusive lock and same-directory atomic write-through replacement with independent readback protect claims. The persistent lock sentinel prevents adopting a missing initialized state; malformed data never gets overwritten. An enabled revoke of an unused store creates and flushes a dedicated pre-initialization tombstone under the same exclusive lock; a waiting installer cannot overwrite it, and malformed or missing initialized-state evidence is not acknowledged as a successful revoke. A valid revocation disables wake even on clock regression. No folder/file is created on disabled/unstarted reads. Enabled explicit revocation before installation intentionally creates only its local tombstone. The store does not introduce a network or local service.

The two real staged composition boundaries require **an exact ordinary authenticated current relay session** to install the separately authorized grant. They compare the local configuration binding, role, session generation, authenticated state and current consent before/after durable installation. An interrupted or superseded session cannot authorize standby. Existing signed notice validation can then consume a durable claim and request only the existing ordinary authenticated reconnect. Both clients now recheck the exact current enrollment/authority immediately before optional signed retry dispatch (native bounded to one second), deny revoked or superseded grants, and retain consumed nonces. The native path skips trailing jitter only for freshly confirmed signed acceleration; ordinary retry and resume preserve jitter. Browser checks local configuration and current authority concurrently before dispatch. Neither check makes remote revocation atomic with local socket dispatch; the new composition factory has no production caller. The Windows tray constructor still supplies no enrollment store. Native and Basic/OTA updates continue using existing signed infrastructure.

A future independently reviewed transport MUST supply a trusted current internal authority verifier that proves the exact hosted broker/issuer pin, fresh authenticated relay session/owner passkey consent, non-revoked grant/consent generation and independent enrollment issuance/floor. It must not trust locally stored grant data alone or infer owner permission from passive traffic, room token, config flag, or a signature without current authority. It must not send the local credential-binding digest, room code/token, document data or a passkey to the broker. Local persistence cannot by itself detect a coherent full profile/file rollback; the independent trusted issuance/replay floor and fresh hosted proof remain mandatory. No device private-key generation/storage, automatic grant issuance, hosted broker, actual handoff/detachment, signed schedule wake, or migration/recovery from a lost local nonce ledger is asserted here. These remain blocked until independently verified.

Verification:
- `node ../scripts/build-basic.js --check` from server: ensures canonical and generated Basic behavior remains equivalent.
- `node --test extension-settings.test.js` from server: existing direct connection, heartbeat, auth cooldown, wake proof and new staged composition checks.
- `node ../scripts/wake-enrollment-store-browser.test.mjs`: real isolated Chromium IndexedDB test with concurrent claims, persisted nonce and grant across actual browser process restart, consent revoke, clock rollback, current generation, no storage default-off, partial deletion of either initialized record and rejection of unqualified v1 databases without modification. No provider/real profile.
- Existing Windows Companion tests include actual DPAPI/atomic local file preparation, duplicate/concurrent claims, reopen, revocation and missing/corrupt state rejection. Run by existing Windows GitHub Actions; no supported Windows execution is claimed locally.

### Separate local browser device-possession key (staged, no live caller)

`createAgentWakeDeviceKeyStore` is a separate, default-off extension-origin IndexedDB identity store, not the public enrollment/replay store and not a new transport. Its only outward values are one P-256 public point and narrowly typed enrollment or socket-attachment challenge signatures. Non-extractability is a browser API property, not a hardware-backed guarantee or protection from arbitrary code already executing inside the trusted extension's own origin. It stores a **non-extractable** WebCrypto private key with strict transaction durability, exact context (local credential-binding digest, installation and owner scopes, pinned broker HTTPS origin, issuer and broker public keys), an initialization sentinel, a local revocation tombstone and a bounded domain-separated used-challenge ledger. Concurrent preparation adopts only the same committed identity; revoked, malformed, partially lost or different-context state cannot be replaced. Revocation before initialization commits a separate durable tombstone and defeats a first preparation already awaiting authority or key generation. A private proof-of-possession/readback verifies that the persisted key corresponds to the public point without exporting it. Every signing attempt consumes its exact short-lived challenge before releasing a proof, including ambiguous post-commit outcomes. The code does not accept arbitrary bytes or generic signing requests.

The trusted internal future caller must prove the current ordinary authenticated relay session, explicit owner authorization, hosted deployment/issuer pin and independent issuance/consent floor at each phase. A separate `prepare_new` authority check must establish that the identity is genuinely new; a locally unused sentinel alone cannot distinguish complete IndexedDB/profile loss. `prepare_existing` checks the exact already-issued key. The enrollment signature requires both exact trusted issuer signatures (the owner-approval body and issuer envelope) and the same installation, role, current issuance and unexpired ticket/challenge. The attachment signature requires a separately verified current non-revoked grant and an actual challenge from the pinned broker. The final local authority and stored-state checks do not make remote revocation and network dispatch atomic; the production broker must independently enforce possession, current issuance, revocation and challenge replay. No generic message handler, private-key export, payload logging, room token forwarding, automatic enrollment, recovery from whole-profile loss or unauthenticated wake route is added. Future owner-approved rotation/recovery remains deliberately unimplemented; the existing direct relay connection stays required.

The original isolated hosted broker used operator-only Authorization and custom attach headers that Chrome's WebSocket constructor cannot set. The separately staged isolated broker update uses the standard two offered WebSocket subprotocols, a finite one-use challenge ticket, and possession signature; it is compatible with the browser API without URL credentials or reusable bearer headers. It is not deployed or authorized with real clients. A production browser transport must still prove the actual extension-origin pin, independently verified issuer and durable grant, and delivery with the real browser client. Do not widen the isolated qualification endpoint or use it with a real client.

The existing Chromium durability test now also exercises concurrent key creation, rejection of unverified fresh/existing identity floors, non-extractability of the stored CryptoKey, exact enroll/socket payload verification, malformed signatures, role/context mismatch, durable one-use signing, a successful preinitialization revoke racing a pending preparation, postclaim authorization denial, actual Chromium process restart, persistent local revoke, clock rollback and missing initialized state. This is local Chromium with an isolated test profile and synthetic authority, not hosted transport qualification or real-device standby. Native Companion key generation and protection are staged below, pending Windows qualification. Authenticated production grant issuance, client wake transport and genuine work/participant handover remain prerequisites.

### Local Windows device possession key (staged)

The Native Companion now has a separate default-off `NativeWakeDeviceKeyStore`. A user-scoped Windows Microsoft Software Key Storage Provider CNG P-256 signing key is created with non-exportable policy, no machine-wide key and no overwrite flags. Its deterministic local-only CNG name binds the exact local credential digest, owner/installation scopes, pinned HTTPS broker and issuer/broker public points. DPAPI CurrentUser protects only the metadata and durable bounded challenge-use ledger, not an exported private key. The metadata atomic write-through lock/tombstone logic survives interruption and rejects missing/corrupt state; if a complete metadata loss leaves a named key behind it is never silently adopted or replaced. Local revocation (even before initial key creation) is durable. This is Windows software-key nonexportability, not hardware-backed attestation or protection against arbitrary code already running as the same trusted Windows user.

The NativeMonitor now exposes only internal possession preparation and enrollment signing during the exact currently authenticated ordinary relay generation, with local credential-binding comparison, bounded cancellation and final generation recheck. The store demands independently verified fresh/existing identity authority, exact trusted issuer envelope, correct role/key/current grant, finite challenge and pre-sign durable nonce consumption. It signs only the two exact existing protocol domains. A separate typed helper creates the standard two offered WebSocket protocols from a current verified ephemeral attach ticket and possession proof; no generic signing, room credential forwarding, new connection or automatic detachment. Both verification and dispatch must still be checked against independent current issuance by the future trusted caller. The initial production constructor still provides no enabled store, and no route or transport creates one; the current direct connection remains unchanged.

The Windows CI test uses uniquely named disposable actual CNG keys, verifies private export refusal, exact enrollment and attach signatures/subprotocol body, durable replay/revocation, context rejection, and first-preparation versus revocation race; it deletes only the test-created key names. Native Windows CI must pass before signed publication. Actual physical current-user KSP/profile behavior, current issuer/floor proof, browser/native socket delivery and coordinated handoff remain unqualified. If the KSP or exact metadata is unavailable, the client stays on its existing direct path.

## Future private target-pin receiver
The separately staged target proof source adds a third fixed domain
YTM_WAKE_TARGET_PIN_POSSESSION_P256_V1 and signed reserved nonce floor. It
uses the exact same user-scoped CNG/DPAPI nonce ledger and local paired
PasswordVault pin checked through the existing UI dispatcher. The actual
ordinary native receiver recognizes the fixed challenge but is closed:
the production constructor supplies no enabled store and no qualified
context resolver. Future private dependencies must independently pin the
challenge/binding/head/consent and current origin. One bounded task per
authenticated socket/attempt may resolve and sign; exact local pin, session,
socket and expiry are rechecked in the existing serialized send gate before
sending only type/nonce/signature. Malformed/late/duplicate frames, session
replacement and revoked state cannot send a proof. No heartbeat cadence,
release configuration, transport or detachment is changed. Native Windows
CI remains mandatory; Linux did not compile or execute CNG code.

### January 2: native issuer bridge and browser local-consent boundary

The native authenticated receiver now understands the exact closed issuer frame, verifies the two P-256 signatures against a separately pinned installation before a broker request, and composes the existing CNG possession signer with an independent post-commit grant readback and the existing DPAPI local enrollment installer. It rechecks the current ordinary authenticated attempt and the existing owner PasswordVault pin before signing and installing. The separate broker interface cannot receive the local binding digest; the pin is reconstructed locally. A ticket is not attempted twice in the process, including after a lost broker result. The broker still must prove durable one-use independently across process restarts. A successful broker response does not activate standby or authorize detachment.

The browser bridge similarly checks the exact existing paired owner pin and its private-state digest locally, requires the authenticated guarded socket, verifies issuer signatures against the already persisted possession key before any broker requests, checks the independent nonce-floor key pinned in construction, and revalidates local consent around proof and installation. It passes only the signed public envelope/challenge/proof to the broker and reconstructs the local binding after independent readback, never sending the local configuration or lock digest. It refuses the same ticket again after a broker request, including ambiguous responses; current issuance and durable replay enforcement are still required independently.

Neither bridge is constructed with a production broker. The ordinary relay path still has no enabled issuer, and no hosted broker, current authority floor, owner session approval, trusted installation registration or signed release is claimed. Native key/bridge tests must execute in the existing Windows Compatibility gate before publication. The Chromium tests exercise the changed local bridge and the actual persistent nonextractable store with synthetic pins and broker callbacks; no real provider or live client is contacted.


### Native callback work and permanent document guard (staged, no standby)

The native client now has a separate **process-local** opaque work fence on its
actual authenticated receiver and sender, asynchronous password and wake
enrollment callbacks, settings requests (including awaiting the response), and
resume requests. Work tracked while an optional native enrollment/key store is
present invalidates any previous empty-work token even if started and completed
between observations. Overlapping callbacks retain their own leases; a token
from another monitor or authentication generation cannot pass. Tracking is
in-memory only and the tracker is not constructed in the default production
constructor. No
ordinary receive wait is held as pending work, and no callback is blocked or
cancelled to achieve idle. Periodic snapshot/ping and all received frame forms
are treated conservatively; their transmission/cadence remains unchanged.

The prospective internal capture and revalidation seam checks the exact
current authenticated session/config/attempt, actual open guarded inner
WebSocket, running sender and receiver tasks and its noncancelled linked
lifetime (cleared from the monitor in
the exact session finally, never merely an outer Connected status), absence of pending preferences or
resume, unchanged file policy, and exact protected existing local favorites and
watch metadata under the current Windows user. It reads file metadata only when
called by a future handoff, not by routine traffic. The original existing DPAPI
bookmark read path is unchanged. Missing, inaccessible, malformed, ambiguous,
noncanonical or changed protected metadata denies; UNC and observed reparse
point file/ancestor paths deny before and after the bounded read (not a claim
of atomic filesystem path custody or coherent rollback protection); a nonempty saved watch or
**any** existing AI grant denies even if its current policy flag is off. A
stored favorite by itself is not an active authorization. No paths, document
bytes or credentials are emitted, no store is created/rewritten, and no grant
is revoked. The opaque proof holds only private process-local fields and exact
protected metadata digests; it is not serializable or a network credential.

This is not proof of complete host inactivity or an admission lock. Local UI
updates outside this monitor, real media playback, remote participants, broker
reachability, owner consent and independent durable issuance/rollback floor
still need qualified proofs; cross-process or coherent profile rollback cannot
be inferred from these local checks. There is **no** standby caller or dormant
handoff activation. A permanent AI link or active document-watch still requires
ordinary relay availability until a separately qualified event/wake transport
can preserve its existing synchronization promise. The newly added Windows
regression covers opaque/foreign markers, concurrent and completed work,
default-off monitor, missing/corrupt and contradictory metadata, existing versus
revoked document grant, and exact digest changes; execute it via the existing
Windows Companion Compatibility workflow before any signed release.
