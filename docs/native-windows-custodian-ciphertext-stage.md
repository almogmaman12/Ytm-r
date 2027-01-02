# Windows owner-host encrypted segment custody (source only)

This is an actual Windows filesystem/DPAPI staging and readback prerequisite,
not an ownership signer, proof of independently accepted append, wake channel,
host listener, production route, application ACK or sole-survivor certificate.
Production remains compiled disabled. No Windows user PC or credential was
accessed. The actual protocol already uses Ed25519 signatures and X25519
envelope key recovery; the existing CNG P-256 wake key and DPAPI storage cannot
serve as substitutes. An independently enrolled and qualified signer/unwrap
host and exact authenticated transport are still required.

The stage accepts only an already encrypted opaque native-protocol envelope
and expected ciphertext digest. An immutable sequence and previous segment
digest chain (128 entries, 256 KiB ciphertext per entry, 400 KiB wrapped size)
is audited, DPAPI CurrentUser protected with fixed-term domain entropy, and
compared against the externally retained latest head. Caller-provided expected
head is **ONLY a comparison**; it is not evidence of authenticity or
freshness. Production construction additionally requires a valid existing
owner passkey enrollment receipt under the exact fixed term and enrolled
term floor; that is consent, not proof of authority. Before any real host
call, the existing independent signed floor/custody verifier must establish
the exact latest head. The stage does not mint, export or read secret key
material. It stores no application plaintext.

Storage is limited to the exact Windows LocalApplicationData profile on a
fixed NTFS volume, with drive mapping resolved to a local HarddiskVolume.
UNC, device, mapped/remote or substituted drives, relative/dot aliases and
reparse ancestors are rejected before any directory or lock creation. All
profile ancestors must have an owner within the current user/System/local
Administrators/TrustedInstaller trust boundary and an inspectable raw
non-null DACL; unknown/callback/object ACEs and untrusted destructive or
write rights are refused (root create-only rights cannot replace an
existing child when all actual child ACLs deny untrusted mutation). This
is deliberately conservative; unusual/redirected profiles remain blocked.
The checks do not claim to resist trusted current-user/admin changes.

The dedicated term directory uses an explicit protected Windows owner-only
DACL. An atomic CREATE_NEW file with an explicit protected owner-only DACL
is written with WriteThrough and Flush(true). A non-delete-sharing directory
handle is retained; reparse ancestors, wrong by-handle final path, non-single
hardlink, unexpected file/owner/ACL, wrong sequence, size, digest, DPAPI
corruption or absent/stale external comparison fail closed. Cross-process
exclusive lock protects a full bounded audit and insertion/readback. An
existing partial file remains blocking; no overwrite, truncate, prune, repair
or automatic re-enrollment. No missing non-genesis ledger recreation. A
local receipt is explicitly local-bytes-only, no independent acceptance or
ACK. Durability is Windows file flush/readback, not proof against abrupt
device/power loss or current-user/admin compromise. DPAPI and ACL do not
prevent rollback by same-user/admin code: external authenticated latest-floor
custody is indispensable for replay/rollback detection.

The source includes actual Windows synthetic tests registered in the existing
Companion native Compatibility entrypoint, using only a random isolated local-profile fixture folder
and random synthetic ciphertext. Tests cover write/readback and restart
(reopen), retained latest versus local rollback, corrupt evidence, wrong
digest, stale head, malformed UNC/device path and broadened parent/file ACL denial without production data or keys.
No local dotnet/Windows runtime available, so compilation/Windows execution
must pass hosted Windows CI. No live host integration, custody enrollment,
real key or release is claimed here.
