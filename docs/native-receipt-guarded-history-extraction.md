# Guarded receipt archive source extraction

This private additive adapter obtains at most 32 explicitly selected hot
receipt UUID rows from the **already held** current sealed legacy PostgreSQL
owner transaction. Both Neon and Supabase use the existing native endpoint
brand. It cannot begin a transaction, create a pool, choose a standby,
promote an owner, scan a prefix, wake a provider, or perform a mutation.
The caller must be the serialized, currently verified router owner path, with
an actual branded active query closure and its exact process-issued seal
token/currentness predicate. This is not a new public route or an expanded
raw-query interface.

Before and after the one indexed private-config UUID lookup it verifies the
exact frozen native guard (owner endpoint/epoch/revision/digest) and the
existing primary-only legacy witness read, including identical raw sealed
witness digest, source, epoch, current cursor, checkpoint digest, verification
time and 18 table declaration. The optional capture never invokes the legacy
primary-read dummy UPDATE fallback. Missing primary metadata, stale seal,
quota/authorization loss, malformed or unavailable row, different guard,
changed raw witness state, unbranded query or non-owner endpoint fails closed.
The host must pass the existing ledger's read-only and exact raw-digest
observation methods, not fixture or user-provided callbacks.

Only exact, unique requested UUIDs are allowed. A single indexed
`name=ANY($1::text[])` query bounds each encrypted receipt server-side.
No scan, count or provider re-query occurs for missing rows and no partial
result is returned. The existing historical AEAD/AAD/domain/body/epoch
inspection and nonoverlapping revision interval checks create an encrypted
candidate with its actual source owner/resource/checkpoint identity. The
original rows remain untouched.

The next private router integration should piggyback an **existing current
sealed owner transaction** with a reviewed bounded request and reserve, never
schedule a new provider connection solely to discover archive candidates.
The adapter performs at most two primary read-only legacy witness reads, two
native guard observations and one exact UUID lookup; it adds no new database
dependency to the existing guarded legacy owner. It is unavailable without
verified current legacy authority; this is not independent owner activation.

A verified source candidate is still not independent journal acceptance,
historical completeness, segment publication, cap admission, recovery ACK or
permission to replace hot rows. The future retention writer requires an
independently approved guarded append of the immutable encrypted segment,
exact post-stage checkpoint/copies and signed retained publication. No UUID
reservation can be freed by absence/unknown outcome. No pruning or
count-policy change is authorized here.

Tests execute the real branded endpoint/active-query wrapper and real
primary-only ledger decoder with isolated synthetic transport responses.
No provider connection, actual witness write, production import or hosted
qualification occurred.
