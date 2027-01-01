# Private wake target possession roundtrip (default closed)

The real relay issuer now checks the independently signed binding and
retained head before and after a private target proof. Its exact current
owner/target roster can be bound to one in-flight issuer scope. The
separately branded target-proof instance must be the exact callback
configured on the issuer; a different test verifier cannot be substituted.
The actual server recognizes only wake_target_proof_result from the
existing authenticated message path; the production owner router still
constructs neither issuer nor target-proof instance. No challenge is sent
or processed, no new socket/HTTP/broker route or provider operation is
enabled, and no liveness behavior has changed.

The third purpose is YTM_WAKE_TARGET_PIN_POSSESSION_P256_V1. Canonical
payload is the ordered JSON array domain followed by exact room, scope,
instance, role, owner scope and owner/target session IDs, binding digest,
retained head sequence/digest, locally paired owner public pin digest,
client and broker origin, device/broker/issuer public point, consent and
grant generation, qualification digest, random 128-bit nonce and short
issue/expiry. The origin/owner pin are pinned in the independently signed
binding, not selected by a phone or a target response. This is a proof
of an already independently pinned non-exportable device identity,
not first-install TOFU, ordinary PC code, owner role or permission grant.

The separate nonce floor signs exact reserved and consumed receipts under
YTM_WAKE_TARGET_PIN_NONCE_FLOOR_V1, with challenge digest, nonce, phase,
previous receipt digest, observation and expiry. A distinct qualified
key must not equal owner, broker, target, issuer, binding floor or
retained observer keys. The reserve must be durably committed/read back
before sending the exact challenge+reservation to the one current target.
The first same-socket response removes the pending attempt; replay,
guest, wrong origin/scope/socket, invalid type or expired response cannot
release proof. Exact durable consume/readback is required before verifying
the device signature; invalid signature consumes the nonce. Unknown
commit or timeout does not retry or infer success. On disconnect or
expiry the retained reservation may remain, but may never be reused.
The independently signed retained head and exact current owner/target
connection are checked again immediately before returning success.
The short local proof deadline is bounded; external adapters still need
hosted deadline/quota/clock qualification and separate purpose-specific
durable scope. No generic authority CAS or app DB credentials can serve
as this nonce floor.

The matching future device-key signing method must independently verify
the reservation, exact local current authenticated session, local paired
passkey public pin, independently retained consent and floor, then
atomically mark this new purpose nonce durable before signing with the
nonexportable key. Current signed versions do not have the full actual
roundtrip listener/transport; this source does not authorize changing the
Basic artifact under its existing version, release, new provider, or
physical detachment.

Local tests exercise the actual issuer/router with separate durable
SQLite nonce records, signed exact head receipts, Node ES256 device
proof and complete owner WebAuthn issuance, no replay/reopened nonce,
wrong third-purpose signature, wrong socket/expiry, target replacement,
stale retained head and lost consume ACK. Database files and keys are
synthetic; they prove the local contract, not hosted independence,
physical install or actual Render sleep.
