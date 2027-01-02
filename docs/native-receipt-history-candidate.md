# Native receipt history candidate (read-only, unqualified)

The existing native per-operation AES-GCM codecs authenticate their original
receipt domain and UUID and validate the expected historical structure.
A candidate may contain mark-read, warning and notification category updates,
phone layout, AI share revocation, and paired-device revocation. The device
inspector also checks the original generation-bound UUID and effect HMAC.
Only ciphertext, operation UUID and digest/checkpoint metadata leave the
decoder. This never claims that the current application row still exists or
that a historical mutation was independently accepted.

Preparation rejects mixed/unknown formats (including independent intent
receipts lacking their original proof), wrong keys, duplicate UUIDs, and
different owner/epoch or future revision. Previous-generation receipts are
untouched until an independently retained lineage proof can be supplied.

The function is not connected to the production router. It neither checks
ownership by itself nor authorizes publication, reserves capacity, replaces
the original row, removes data, or returns an application ACK. A future
publisher must prove the exact guarded current checkpoint, original row
values, durable verified copies including the surviving target, and the
immutable publication floor. Original keys must remain occupied and all
active receipt read paths must resolve archive pointers before any hot-count
change is safe. The shared production 512 cap stays unchanged.
