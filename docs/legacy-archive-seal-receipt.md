# Historical sealed legacy archive receipts
Ordinary verified encrypted backups can now retain a digest-only receipt of
the existing legacy native guard and exact serialized primary witness seen
during capture. It is **historical evidence only**: it neither confers
ownership nor authorizes promotion, write admission, journal replay or an
application ACK.

On a sealed, already connected current Supabase owner, the two existing
snapshot data SELECTs run under one native guarded transaction with the
same two primary witness reads previously required by the two separate
routed SELECTs. This introduces no extra provider request, extra DB scan, forced
checkpoint or logical write. Existing witness loads may fall back to a
no-op UPDATE of the witness row, exactly as in the legacy path. The
combined native guard lasts through both existing SELECTs and compression
and can briefly delay competing writes. Raw-route observations remain counted; the optional
archive uses the private guarded path (as the existing standby backup
already does), avoiding another application telemetry query wrapper.
If the normal backup is due while dirty, unavailable or not otherwise
eligible, it retains its existing ordinary path without manufacturing
seal evidence. The known Neon→Supabase standby backup retains its existing
native verification and witness check; the receipt is derived from that
already successful observation.

The receipt includes only schema table count, provider/owner names, epoch,
revision, sealed native digest, exact raw witness digest, historical
verification timestamp and a hash of the exact original JSON bytes. It is
encoded in a bounded RFC1952 gzip FEXTRA subfield; the original deflate
payload and CRC/length trailer remain byte-for-byte identical. Existing
AES-GCM slot-context authentication protects both header and payload.
Current and older gunzip users read the original table-array JSON unchanged.
Malformed, absent, inconsistent, or unconfirmed metadata is not evidence;
a normal archive with no receipt remains recoverable. On the sealed current-owner path a changed final
semantic seal instead aborts capture; the same attempted capture is never
reused or retried on the ordinary fallback path. Standby retains its existing
backup eligibility and fallback behavior, and receives a receipt only for
the exact semantic seal.

No extra storage key, local file or external service is introduced. The
existing encrypted archive save/readback verifies the exact uploaded
ciphertext, and secondary archive copy retains the same ciphertext. The
coarse backup status may show that a historical receipt was retained;
it reveals no raw data or hashes. A source archive copied to a second
logical provider does not by itself establish a separate supplier failure
domain or independently accepted journal, and rotating historical backup
slots are not an append-only write log. A restored old archive cannot be
used as a new authority seed. Actual production migration still requires
current independently retained commit/ownership evidence and safe cutover.

On an ordinary restart, the existing Supabase archive verification returns
the authenticated receipt marker from the very same encrypted slot read and
gunzip; no further read or new durable row is required. The original recovery
API still returns just the exact original JSON bytes. A marker is published
only after existing destination save/readback succeeds, and a failed readback
rolls back the rotating PostgreSQL slot instead of publishing a receipt.

The metadata adds bounded local decompression/validation work and up to
2 KiB of gzip-header data; it does not modify the deflate stream. All existing
archive byte and destination-chunk capacity checks still apply to the final
ciphertext (including this header). Metadata is optional and invalid metadata
must not prevent an otherwise recoverable archive.
