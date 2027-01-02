# Native Companion custody enrollment consent receipt (source-only)

Existing Windows Companion NativeWakeDeviceKeyStore owns an installation
nonexportable CNG **ECDSA P-256** signing key. The independent HTTPS custodian
protocol v2 instead requires Ed25519; the journal key escrow recipient
requires X25519. The existing CNG key, owner passkey and DPAPI metadata
do not implement these algorithms and their wake/password consent cannot
be reused as custody enrollment. DPAPI can protect data at rest, not prove
that an exported private-key blob is a nonexportable runtime signer.
Do not change the existing key, install a new provider, or weaken protocol
signatures to bridge that mismatch.

This new default-off private seam stages only **consent receipt**, never
ownership or a signer. An independently pinned purpose-specific ES256
approval authority must authenticate the prospective exact namespace,
deployment, current locally pinned owner credential, endpoint, Ed25519
signer fingerprint, X25519 recipient fingerprint, fixed existing term ID,
externally verified term/floor digest and hosted qualification digest.
The Companion verifies the signed proposal and trusted expected proposal
digest, makes one fresh locally random challenge, then uses the already
paired phone passkey's actual RP/origin/UP+UV/ES256 proof via PasswordVault.
The independent authority must sign and durably retain the exact receipt
digest (including the owner assertion), not just the proposed consent.
Its key cannot substitute for the locally pinned owner credential.
No password, native credential, auth key, seed or private key exported.

The receipt is installed once in a separate CurrentUser DPAPI file using
atomic CREATE_NEW, exclusive write-through flush and readback. No settings
changes, overwrite, rotation, deletion, or recovery from partial writes.
Reading requires independently retained *current* proposal/receipt digests,
exact still-current local paired credential/private state pin, valid
signatures and current fixed term. Existing/corrupt/missing receipt remains
protected; no automatic reacquisition if PC offline/asleep; clock rollback
or excessive elapsed drift poisons the local session. DPAPI does not provide
a global anti-rollback oracle: externally retained latest pins and
authenticated time remain mandatory.

No production import, endpoint, actual custodian/recipient key provision,
native network listener, owner enrollment or device action. An actual
non-Cloudflare custodian still needs qualified independent durable
Ed25519 signing implementation, separately secured X25519 recovery custody
and monotonic latest-floor/non-overlap proof, plus authenticated
reachability/TLS path independent of Render/Cloudflare. The owner consent
receipt is not that proof. Do not claim that a Windows machine when asleep
or inaccessible can respond, or that it is a mandatory dependency for
ordinary Render operation.

Windows coverage is registered inside existing PasswordRecoveryTests.Run
(companion-build/release write/read test): synthetic real paired owner
assertion, independent ES256 approval, default off, stale/forged proposal,
wrong owner assertion, DPAPI readback/restart, replay/overwrite and expiry.
No real device or credentials are used. This environment has no .NET SDK
or Windows CNG/DPAPI, so the new Windows test remains unexecuted here;
actual Windows CI is required before any merge/release.
