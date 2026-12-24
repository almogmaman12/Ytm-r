# Secondary encrypted archive copy v2

This is a backup copy protocol, not database replication or a promotion
proof. It never reads application tables, prints archive contents, obtains
credentials, makes its own provider requests, or changes ownership.

## Existing source and destination

The source is the currently committed encrypted Supabase backup row from
`ytmr_private.snapshots_v1`. The existing AES-GCM archive binds the ciphertext
to the existing slot path, `snapshot-[0-6].gz.enc`. The trusted reader must
use the restricted backup database role and its primary connection.

Read the exact bytes plus server timestamp in a single query:

```sql
SELECT payload,
       to_char(saved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS saved_at
FROM ytmr_private.snapshots_v1
WHERE slot=$1
```

Map `savedAt` to the exact canonical UTC timestamp with six fractional digits.
The confirmation callback must query the same authoritative relation (no
cache, fallback, or browser-provided values) and compare exact metadata:

```sql
SELECT to_char(saved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS saved_at,
       encode(sha256(convert_to(payload,'UTF8')),'hex') AS digest,
       octet_length(payload) AS bytes
FROM ytmr_private.snapshots_v1
WHERE slot=$1
```

The existing Supabase writer sets `saved_at=now()` at storage time; this is
trusted **backup commit chronology**, not an independently authenticated
application snapshot epoch. A delayed legacy writer could save an older
application snapshot under a newer timestamp. The copy protocol cannot
prove semantic application freshness from legacy ciphertext alone.
Authenticated v2 proof binds the observed exact timestamp, slot, ciphertext
SHA-256, byte/part counts, and immutable generation ID. An independently
trusted high-water timestamp is needed to detect provider/database rollback
of all v2 pointers. Neither this proof nor a backup can elect a writer.

The destination is the existing Turso layout/backup key-value relation
`ytmr_layout_replica_v1`. It must already exist as:

```sql
CREATE TABLE ytmr_layout_replica_v1 (id TEXT PRIMARY KEY, payload TEXT NOT NULL)
```

Do not reuse the unconditional legacy `store.access` for CAS. Supply the
existing atomic Hrana transport (each batch must be one committed transaction)
under quota metering. The protocol checks the exact destination table shape
and refuses inbound/outbound foreign keys, triggers, and extra indexes before
each mutation, all inside the same guarded transaction.

## Integration contract

```js
const {createArchiveCopy,readVerifiedArchive}=require('./cloud-archive-copy');
const {recover}=require('./cloud-recovery');
const copier=createArchiveCopy({
  runAtomic: batch => stores.turso.run(() => atomicTurso(batch)),
  crypt, // existing cloud-manager codec
  readSource: readRestrictedSupabaseBackupRow, // implement restricted SQL above
  confirmSource: confirmExactRestrictedSupabaseBackupRow, // mandatory exact live recheck
  validateArchive: recover,
  budget: () => tursoBudget(1,true),
  reserve: count => tursoBudget(count,true) // optional preflight of remaining batches
});
const result=await copier.copy(path);
```

The output is metadata only, never payload or proof ciphertext:
`{status:'verified',savedAt,parts,bytes,eligible:false,deduplicated,calls}`.
Failures must be reported as unconfirmed, not as successful secondary copies.
Run only after a verified primary backup, confirmed quota room, and completion
of other quota-sensitive work. The caller must meter both Supabase reads.
Each generation is limited to 36 parts, each at most 393,216 characters of
base64; work is bounded to 160 Turso batches including recovery reads.
A normal copy uses approximately three part batches per part plus a few
metadata transactions. If quota is exhausted, persistent staging remains
resumable; a new attempt never blindly resends a potentially committed CAS.

## Safety and retention

There are separate v2 hashed keys for current, previous, and staging pointer
for each rotating slot. Ciphertext parts are immutable deterministic
generation keys, with insert-if-absent and exact readback. Pointer values
are authenticated encrypted metadata, not plain dates supplied by clients.

A durable stage pointer fences every immutable part write. Replacing an
obsolete stage and deleting its authenticated unpublished generation share
one transaction. Older source timestamps and equal-timestamp/different
content conflicts are rejected. Before publishing, the complete staged
archive is authenticated and the exact trusted Supabase row rechecked.

Publication atomically tests current/stage/previous pointers, sets the new
current proof, retains the old current as previous, deletes the oldest
verified generation only, and clears staging. Existing legacy a/b banks and
unrelated layout/cache records are not modified. Concurrent stale uploaders
cannot write or recreate fenced generations. Lost acknowledgements are
resolved by independently fenced reads, never blind replay. A caller can
explicitly retrieve previous even if the current copy is damaged. Current,
previous, and at most one staged generation bound v2 storage per slot;
corrupted pointer metadata freezes mutation rather than permitting unsafe GC.

This is a cross-cloud copy, not a distributed transaction with Supabase. The
source may commit a newer archive immediately after the final source check;
the verified secondary then describes the precise earlier committed source
version and needs a later catch-up. It never overwrites a newer authenticated
secondary pointer, and same-generation retry deduplicates.

## Recovery read

```js
const archive=await readVerifiedArchive({
  runAtomic,crypt,path,validateArchive:recover,
  readLegacy: p => legacyReadTurso(store,p), // existing a/b manifest reader
  previous: false, // explicitly true to recover the retained prior generation
  minimumSavedAt: null // optional trusted durable date high-water
});
```

Read returns encrypted `value` for the existing recovery validation and
`{legacy,savedAt,eligible:false}`. A truly absent v2 pointer may fall back to
an authenticated legacy a/b archive with unknown date (`savedAt:null`);
corrupt v2 metadata or ciphertext never silently falls back. An explicit
minimum timestamp rejects missing/legacy or older proof. The reader compares
the exact pointer after collecting immutable parts, so a concurrent garbage
collection cannot silently produce a mixed or stale result.

The existing `recover` performs authenticated AES-GCM opening, bounded gzip
decompression and archive shape validation. Do not log or persist its
decrypted result outside this validation.

## Synthetic verification

`node --test server/cloud-archive-copy.test.js` exercises in-memory SQLite
through the actual Hrana adapter and existing archive crypto implementation.
It tests multipart exact readback, deduplication, current/previous retention,
bounded generation cleanup, older/conflicting source versions, lost stage/
part/publication acknowledgements, competing old/new uploaders, corruption,
legacy read compatibility, unrelated-table dependency protection, request
reserve, and explicit read high-water rollback refusal. These are isolated
fixtures, not live Turso/Supabase behavior or production disaster recovery.

### Live integration boundaries

The optional v2 secondary copy is scheduled after a verified Supabase
backup and a verified, non-electable Turso shadow, with the isolated
application check idle and a bounded reserve. Ordinary primary backups
and the legacy Turso fallback when Supabase is unavailable remain intact.
The v2 reader is separately available as cloud-recovery.js turso-v2 <slot>
and does not silently replace the legacy recovery path.

In the live adapter, the existing Turso circuit breaker may block the
independent readback immediately after a lost acknowledgement. This leaves
the stage or publication unconfirmed; the next bounded attempt may inspect
the authenticated persisted state. The relay does not bypass cooldown or
blindly replay a mutation to make the status look successful.
