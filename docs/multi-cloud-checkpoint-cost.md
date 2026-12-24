# Journal-assisted checkpoint cost experiment (not deployed)

The production PostgreSQL copy already hashes the entire application schema
and data, then compares hash buckets and transfers only changed rows for
supported primary keys. It verifies all target tables again before publishing
a checkpoint. The D1 ownership witness and the PostgreSQL guard transactions
remain authoritative. This experiment does **not** change that path or its
cadence, production schemas, or promotion rules. In particular, keeping a
writer dirty longer just to save compute would widen the outage window and is
not proposed here.

## Prototype contract

`server/cloud-checkpoint-cost.js` evaluates a bounded hint journal. Entries are
contiguous exact decimal revision strings, schema-versioned, and contain only
allowlisted typed primary keys. Duplicate keys are coalesced. Missing ranges,
unknown schema/table, unbounded batches, unsupported operations, or malformed
keys bypass the hint path. A contiguous journal is still untrusted: it cannot
establish that all changed keys are present. The maximum input is 1,024 events,
1,024 keys, and 256 KiB of serialized candidate keys.

The caller must already hold the existing source and target guard
transactions, independently compute the full source and target proofs, and
fence writes on the target. Source rows are read using exact primary-key
lookups under that same transaction. The candidate path deletes divergent old
keys before inserting source rows, all inside a rollback-capable target
savepoint. It **always** freshly verifies the full target schema and data
against the actual full source proof before accepting tentative results. A
mismatch rolls back only the candidate path and invokes the existing ordinary
copy followed by the same full verification. Unknown errors, including a
lost rollback acknowledgement, abort; they do not trigger a second mutation.
The experiment itself has no code for ownership, checkpoint publication, or
promotion. All returned results are explicitly non-electable.

A future production integration would require a transactionally bound
provider-independent change journal alongside the guarded mutation. Each
revision must represent every touched old and new primary key (including
old/new keys for renames), deletions, empty statements, and all rows touched by
multi-row writes. Truncate, schema operations, oversized transactions, journal
failure or gaps must mark that revision unsupported rather than guessing.
Bounded keys can be derived by trusted DB trigger logic or existing explicit
named operations whose affected keys are proved; never use generic SQL
parsing to infer the touched row set. Retention must preserve all journal spans
needed by verified standbys, and only journal/telemetry entries may be removed
under a reviewed policy; application/user rows remain intact. Do not add such
triggers to production until their write-fencing interaction, rollback,
privilege separation, migrations, and overhead are independently reviewed.

## Reproducible measurements

`node --test server/cloud-checkpoint-cost.test.js` uses two isolated in-memory
SQLite stores representing the same 18 portable application tables. One
10,000-row table contains one update, one deletion and one insertion;
additional unchanged data is present in another table.

| Synthetic measurement | Ordinary manifest example | Hint path |
|---|---:|---:|
| Rows returned for candidate discovery | 20,000 | 4 |
| Indexed point lookups | 0 | 6 |
| Full verification rows (initial source and target, final target) | 30,003 | 30,003 |
| All returned rows in the measured work | 50,003 | 30,007 |

In this fixture, the hint path reduced discovery rows by 99.98% and combined
returned rows by approximately 39.99% without reducing full verification.
The comparison is with the fixture's full manifest search, **not** a measured
production PostgreSQL billing, throughput, transferred-byte, elapsed-time,
Cloudflare row-billing, or Neon compute benchmark. Production PostgreSQL
already aggregates bucket manifests server-side; the saving would be in
avoiding repeated database scans, not necessarily transmitting 20,000 rows.
The additional journal write amplification and failure fallback could offset
savings for busy databases or large batches. A deployment decision requires
provider-specific isolated measurement and an independent review. Existing
periodic full verification remains mandatory until a separately verified
security-equivalent replacement is demonstrated.
