# Native custodian incumbent-only host

Source-only counterpart to the current v2 authenticated custodian client.
It verifies the exact PBKDF2 credential/endpoint pins once at construction,
v2 HMAC over the exact request, canonical mode/subject/nonce/TTL, an
externally signed and separately pinned term/floor, and Ed25519 response.
The term is a preauthorized incumbent, not a newly elected owner. The
external authority key must be distinct from the actual custodian key.
The response's nonce is persisted uniquely in the same durable SQLite
transaction before a signature can leave the process. No generic wire
route, native app credentials, state mutation endpoint or transfer exists.

The SQLite file must already exist with the schema exported for isolated
fixture initialization. It is not created or repaired on startup. One
externally retained exact envelope digest is mandatory; the DB cannot be
its own latest-floor authority. FULL synchronous SQLite commits and
BEGIN IMMEDIATE CAS guard state sequence, prior digest, same fixed term,
same exact subject/owner, same validity window, strictly monotonic revision
and index delta. The trusted caller must retain the new independently
signed floor digest externally before advancing. If the DB is stale,
or this process cannot reconcile the external pin, stop: neither a
lower pin nor an arbitrary callback is accepted via HTTPS. No attempt at
automatic election, new term issuance, or extension on timeout.

Restart requires current externally retained digest, durable DB, secure
actual signing/HMAC custody and externally trustworthy time. The exact
request must be issued after the boot time floor and have a bounded
four-second freshness window; persisted nonce replay fails. Wall/elapsed
rollback, drift >250ms or elapsed term expiry deny. The 250ms bound is a
conservative local guard, not hosted clock evidence. Nonce ledger is
bounded at 8192 per fixed term, refusing overflow; no automatic cleanup or
term rotation while signatures may remain valid.

Current fixture uses real file-backed SQLite and existing v2 client through
a synthetic HTTPS response adapter. Tests cover persistent restart, replay,
scope/pin mismatch, current floor advance, stale externally pinned restore,
signed fork/moved owner rejection, elapsed drift and expiry. No network,
provider/production changes, new actual key/credential, election, log
acceptance or ACK. In particular no live signer is claimed on Render or
Cloudflare: Render ephemeral disk is not a qualified custody backend.

Actual independent hosting requires qualified persistent storage and key
custody, independently durable monotonic signed latest-floor/term approval,
one logical signer per identity (no split replicas/rollback), authentic TLS
termination plus bounded request streaming and reserve, and proof that
external term grants cannot overlap or regress across deployments. The
host adapter alone cannot supply that trust; there is no production import.
Do not deploy multiple copies under one signer unless their durable
exclusive state and term boundaries are independently proven. Do not
extend this lane to offline writes or certify any of the four sole-survivor
databases until the independent journal and native fences are verified.
