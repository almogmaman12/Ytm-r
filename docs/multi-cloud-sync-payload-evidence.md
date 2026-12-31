# Passive synchronization payload evidence

The guarded PostgreSQL checkpoint already transfers bounded JSON row
payloads, deletion-key payloads, and (when needed) comparison manifests.
The relay counts the UTF-8 bytes of those existing strings without additional
queries, provider wakeups, or stored row contents. Row payload is counted once
per acknowledged target insertion (regardless of incremental or full copy);
deletion keys and valid comparison manifests are counted separately.
An unchanged sealed checkpoint can therefore report zero logical data bytes.

Only an acknowledged source transaction, target transaction and successful
ownership-witness checkpoint CAS publish the measurement. It is tied to the
exact current sealed direction, epoch and cursor, and expires after two
hours. No cached measurement is used as evidence after a new dirty write,
unverified checkpoint, or ownership transfer.

This is **not** network-wire usage, actual provider-billed transfer, an upper
bound on bandwidth, or a normalized elective-switch cost. It does not include
protocol framing, TLS, SQL text, hash/schema scans, source lookup keys,
failed/unknown requests, authentication overhead or provider-side processing.
The Cloud Manager shows the logical payload and the missing billing evidence
separately, and the election policy still requires a defensible transfer cost
from a qualified source. No forced switch or new capability is enabled.

Local PostgreSQL tests compare counted bytes against the actual JSON passed
to SQL (including UTF-8 multibyte data), verify full, incremental and
unchanged copies, and check that the measurement cannot survive a change
of ownership. The phone report tests exact checkpoint binding and Hebrew
labels. These are isolated tests, not a measured hosting invoice.
