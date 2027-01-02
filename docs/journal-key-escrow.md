# Independent encrypted journal key custody

The current relay receives its dedicated native receipt key through a Render
secret. The separately retained Supabase Vault backup is useful when Supabase
is reachable, but cannot recover that key if Supabase is one of the three
unavailable databases. Existing snapshot backup fallback to the original
DATABASE_URL is also not independent key custody. Neither current key is
replaced, exported, rotated or exposed by this change.

The private `cloud-journal-key-escrow` contract can seal an existing 32-byte
key already present in an authorized host process using ephemeral X25519,
HKDF-SHA256 and AES-256-GCM. A separate X25519 recovery public-key fingerprint,
key identity digest, deployment and custody epoch are bound into the
authenticated ciphertext. The exact ciphertext digest and all four immutable
native resource identities are included in a separately signed manifest.
The manifest and custody epoch must be pinned outside the lost Render
configuration, from independently authenticated durable authority, not
provided by an application database or client. The code never emits the
plaintext key, nor stores it in GitHub/code/logs.

Publishing is an explicit additive, signed authorization per native store;
the insert-if-absent encrypted row is read back exactly. Restoration is
explicitly against one selected branded native store, with a fresh signed
nonce authorization of the current manifest and exact resource, bounded
monotonic/wall time and independent custody confirmation. No other app
database is consulted. The private recovery key must be obtained through
separately authenticated custody; unwrapping verifies its public-key identity
and the exact journal key identity before process-local consumption. Recovery
does not grant write ownership or authorize any journal replay.

## Remaining actual prerequisites

No live host calls this module. Its recipient/verifier pins and independently
trusted qualified custody workload have not been provisioned. Synthetic
keys cannot establish those pins. Before use, review and authorize a recovery
private-key custody path that survives loss of Render environment settings and
does not depend on one specific application DB. Existing owner-device secure
storage and independent vaults are candidate custody sites, not verified
availability. Existing phone passkeys are authentication, not automatically
a decryption key; PC/device availability and recovery authentication must be
qualified. This contract does not put unwrap keys alongside encrypted copies,
and does not use a GitHub secret as a workaround for the user’s no-GitHub-key
requirement.

The minimum real next step is an independently secured, authorized recovery
workload with a retained public trust root and protected custody/unwrap
credential, followed by isolated single-survivor readback proof across the
four existing databases, before any real key envelope is published. Exact
authenticated resource metadata and quota reservation must be validated;
a local brand is not a provider identity proof. When a database and trusted
custody are reachable, one authenticated encrypted copy is sufficient to
recover the key identity. If all independent unwrap custody, recovery
credentials, or the trusted current-manifest authority are lost/unavailable,
no authenticated decryption or automatic restoration can be guaranteed.
Fail closed instead of deriving a replacement key or trusting stale data.

Tests use synthetic keys and local SQLite-backed transport contracts, not
hosted provider certification. No actual key retrieval, provider writes,
key generation for real use, or production activation was performed.
