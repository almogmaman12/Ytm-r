# Local named-operation cost trace: 68 operations, three SQL dialects

This is deterministic synthetic fixture instrumentation at source base
`ed00b399a2cd97ff2bdb588ec1dde042934f832f` **plus the then-pending independently reviewed device-revocation source diff**, not a hosted test or production quota estimate. Measured pending source blobs: `cloud-app-ops.js` 49b12e31cd8d1afbff5762beaf4d73d4e0ac8c31 and `neon-store.js` 2b138d3403316bec00e3098ed23f34ce3daae682. The pending server.js change (d4c32ecbfc3d9c344003a5383ca6a844458722a2) was present but is not invoked by these fixtures. The dense transport adapter `cloud-atomic.js` 2316a4f6574644cd30495e15b7b1758230e0383b is already part of that exact base. All trace instrumentation files are the same reviewed fixture-only blobs. The existing four
coverage groups exercise all 68 named operations. PostgreSQL uses PGlite
local transactions. For D1/Turso, the operations group exercises the
existing mock first-primary D1 session/batch or Hrana conditional-pipeline
shape backed by local SQLite; the other three groups execute local SQLite
transactions directly. The latter are *not* D1/Hrana transport tests.

The optional trace counts named invocation outcomes, attempted and actual
local atomic/transport callback invocations, statements, and exact UTF-8
bytes of serialized logical SQL+params JSON. It separately counts zero-batch
invocations, rejected invocations and maximum observed per-invocation/per-
batch values. “Returned” means no exception, including a valid no-op/null
response, not necessarily an applied mutation. The local transaction count
includes actual callback entry; it is not provider billed native operations.
No SQL/params/arguments/results are logged, only numbers and fixed method
names. Fixture setup and independent readbacks outside named calls are
excluded. Worker replay/fencing/authority overhead is not measured.

Reproduce on Node 24 from `server/`:

```sh
YTMR_LOCAL_NAMED_COST_TRACE=1 node --test cloud-app-ops.test.js cloud-batch-ops.test.js cloud-operations.test.js > local-cost.log
node cloud-operation-cost-trace-summary.js < local-cost.log > local-cost.json
node --test cloud-operation-cost-trace-summary.test.js
```

The offline summary rejects incomplete inventory/groups, malformed statistics
and duplicate individual operations-group provider traces. It exports all 68
per-method returned/rejected aggregates and execution-kind labels; it is
not a signed evidence artifact. No external provider was contacted.

## Measured aggregate (all existing repeated fixture scenarios)

| SQL dialect | Returned invocations | Actual local batch calls | Statements | Logical bytes | Rejected invocations | Actual local batch calls (rejected) | Logical bytes (rejected) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| postgres | 281 | 390 | 450 | 318089 | 11 | 4 | 2526 |
| d1 | 181 | 290 | 322 | 220888 | 7 | 2 | 1447 |
| turso | 181 | 290 | 322 | 220888 | 7 | 2 | 1447 |

Summing one **observed per-method maximum** from each of the 68 methods
is a sample-comparison envelope, not an actual sequential execution or a
worst-case bound: PostgreSQL 87 local batch callbacks / 102 statements /
92,953 logical bytes; D1 and Turso each 86 / 102 / 94,992. Different maxima
may come from different calls. It omits setup, readbacks, extra fault
scenarios, Worker/native authority overhead, and actual network/provider
cost. Do not substitute these counts for existing hosted reserve limits.

Two concrete prerequisites for a future isolated hosted plan:

- `createShare` reached 20 local transactions in one observed invocation
  under existing slot contention cases. The D1 Worker reserves 32 native
  batch units per request, including unmeasured guard/replay checks. Do not
  combine multiple large named invocations under the same reservation.
- A 300-row `appendActivity` fixture produced 51,370 logical SQL+params
  JSON bytes on D1/Turso and at least 44,244 bytes for the named
  D1 invoke JSON envelope **before** its claim/scope. This particular
  sample cannot fit the current 32,768-byte Worker body limit even before
  overhead. The separate full-coverage hosted plan must use an explicitly
  bounded smaller synthetic operation for initial verification, and test
  request limit/chunk behavior with independent scopes; do not silently
  shrink the production operation or infer large-batch certification.
  A successful smaller sample does not certify the large-batch case.

## Per-operation observed return statistics

Columns are native local callback total / logical UTF-8 byte total, then
maximum local callbacks / maximum logical bytes in one returned invocation.
D1 and Turso observed numeric totals match on this fixture; their execution
kinds remain distinct in generated JSON. All values are local, not billed.
For rejected calls, named-input bytes and individual group details use
the reproducible JSON above.

| Named operation | PG total callbacks / bytes | PG max callbacks / bytes | D1/Turso total callbacks / bytes | D1/Turso max callbacks / bytes |
| --- | ---: | ---: | ---: | ---: |
| `appendActivity` | 6 / 105060 | 1 / 51323 | 3 / 52671 | 1 / 51370 |
| `clearListening` | 2 / 284 | 1 / 142 | 1 / 142 | 1 / 142 |
| `confirmShareAccess` | 3 / 2561 | 1 / 854 | 3 / 2564 | 1 / 855 |
| `createShare` | 125 / 79069 | 20 / 11940 | 125 / 76005 | 20 / 11470 |
| `deleteCalendar` | 6 / 1044 | 1 / 186 | 3 / 522 | 1 / 189 |
| `deleteCompanionBackup` | 2 / 308 | 1 / 154 | 1 / 148 | 1 / 148 |
| `exportListening` | 6 / 2780 | 1 / 520 | 3 / 1342 | 1 / 496 |
| `failShareSync` | 7 / 2415 | 1 / 345 | 7 / 2373 | 1 / 339 |
| `flushOps` | 4 / 4650 | 1 / 1186 | 2 / 2694 | 1 / 1428 |
| `flushSystem` | 10 / 6294 | 1 / 1015 | 5 / 3572 | 1 / 1186 |
| `getCompanionBackup` | 6 / 1302 | 1 / 217 | 3 / 633 | 1 / 211 |
| `getListeningSettings` | 2 / 400 | 1 / 200 | 1 / 168 | 1 / 168 |
| `getOpsPreferences` | 2 / 386 | 1 / 193 | 1 / 161 | 1 / 161 |
| `heartbeatShare` | 3 / 1175 | 1 / 392 | 3 / 1187 | 1 / 396 |
| `importDevices` | 2 / 1104 | 1 / 552 | 2 / 1190 | 1 / 595 |
| `insertDevice` | 2 / 738 | 1 / 369 | 1 / 356 | 1 / 356 |
| `listDevices` | 3 / 234 | 1 / 78 | 3 / 234 | 1 / 78 |
| `listListeningSettings` | 2 / 216 | 1 / 108 | 1 / 108 | 1 / 108 |
| `listShares` | 2 / 1166 | 1 / 583 | 2 / 1154 | 1 / 577 |
| `listeningStats` | 6 / 21072 | 1 / 3512 | 3 / 15174 | 1 / 5058 |
| `loadCalendar` | 4 / 860 | 1 / 215 | 2 / 436 | 1 / 218 |
| `loadLayout` | 8 / 1648 | 1 / 206 | 4 / 800 | 1 / 200 |
| `loadNotificationKey` | 4 / 1116 | 1 / 279 | 2 / 480 | 1 / 240 |
| `loadPreferences` | 2 / 156 | 1 / 78 | 1 / 72 | 1 / 72 |
| `loadSubscriptions` | 6 / 1320 | 1 / 220 | 3 / 588 | 1 / 196 |
| `lookupDevice` | 3 / 342 | 1 / 114 | 3 / 324 | 1 / 108 |
| `measureTableStorage` | 2 / 306 | 1 / 153 | 0 / 0 | 0 / 0 |
| `pruneActivity` | 2 / 208 | 1 / 104 | 1 / 113 | 1 / 113 |
| `pruneListening` | 2 / 550 | 1 / 275 | 1 / 282 | 1 / 282 |
| `pruneOps` | 2 / 490 | 1 / 245 | 1 / 263 | 1 / 263 |
| `pruneSystem` | 2 / 498 | 1 / 249 | 1 / 267 | 1 / 267 |
| `putCompanionBackup` | 2 / 790 | 1 / 395 | 1 / 392 | 1 / 392 |
| `readActivity` | 12 / 3652 | 1 / 321 | 6 / 1820 | 1 / 320 |
| `readConnections` | 2 / 520 | 1 / 260 | 1 / 263 | 1 / 263 |
| `readEvents` | 2 / 518 | 1 / 259 | 1 / 262 | 1 / 262 |
| `readHostCalendarSnapshots` | 2 / 384 | 1 / 192 | 1 / 195 | 1 / 195 |
| `readHostDevices` | 2 / 194 | 1 / 97 | 1 / 91 | 1 / 91 |
| `readHostPushSubscriptions` | 2 / 344 | 1 / 172 | 1 / 154 | 1 / 154 |
| `readLatency` | 2 / 508 | 1 / 254 | 1 / 257 | 1 / 257 |
| `readLayoutLease` | 3 / 891 | 1 / 297 | 3 / 951 | 1 / 317 |
| `readOpsBreakdown` | 6 / 1520 | 1 / 254 | 3 / 1735 | 1 / 579 |
| `readRelaySession` | 6 / 1476 | 1 / 248 | 3 / 720 | 1 / 242 |
| `readRelaySessions` | 2 / 526 | 1 / 263 | 1 / 272 | 1 / 272 |
| `readShare` | 2 / 1226 | 1 / 613 | 2 / 1202 | 1 / 601 |
| `readShareByHash` | 4 / 2276 | 1 / 569 | 4 / 2252 | 1 / 563 |
| `readShareForSync` | 2 / 1372 | 1 / 686 | 2 / 1364 | 1 / 682 |
| `readShareSnapshot` | 5 / 1605 | 1 / 321 | 5 / 1545 | 1 / 309 |
| `readUsageTotals` | 6 / 1472 | 1 / 246 | 3 / 1708 | 1 / 570 |
| `reconfigureShare` | 3 / 4113 | 1 / 1371 | 3 / 3957 | 1 / 1319 |
| `recordNotifications` | 4 / 1020 | 1 / 257 | 2 / 460 | 1 / 232 |
| `recordShareAccess` | 3 / 1482 | 1 / 494 | 3 / 1581 | 1 / 527 |
| `renameDevice` | 2 / 472 | 1 / 237 | 2 / 536 | 1 / 269 |
| `revokeDevice` | 1 / 100 | 1 / 100 | 1 / 94 | 1 / 94 |
| `revokeShare` | 3 / 1179 | 1 / 393 | 3 / 1143 | 1 / 381 |
| `rotateShare` | 3 / 2406 | 1 / 802 | 3 / 2334 | 1 / 778 |
| `saveCalendar` | 12 / 6368 | 1 / 539 | 6 / 3124 | 1 / 529 |
| `saveLayout` | 12 / 12296 | 1 / 1040 | 6 / 6094 | 1 / 1031 |
| `saveLayoutIfCurrent` | 6 / 6102 | 1 / 1070 | 6 / 6482 | 1 / 1144 |
| `savePreferences` | 2 / 504 | 1 / 252 | 1 / 239 | 1 / 239 |
| `saveShareSnapshotIfCurrent` | 4 / 2500 | 1 / 759 | 4 / 2421 | 1 / 728 |
| `setDeviceAccess` | 2 / 393 | 1 / 197 | 2 / 367 | 1 / 184 |
| `setDeviceProfile` | 1 / 186 | 1 / 186 | 1 / 179 | 1 / 179 |
| `setListeningSettings` | 6 / 1586 | 1 / 267 | 3 / 754 | 1 / 254 |
| `setOpsPreferences` | 2 / 598 | 1 / 299 | 1 / 286 | 1 / 286 |
| `startRelay` | 8 / 2972 | 1 / 398 | 4 / 1774 | 1 / 470 |
| `subscribe` | 8 / 4230 | 1 / 539 | 4 / 2015 | 1 / 514 |
| `unsubscribe` | 2 / 438 | 1 / 219 | 1 / 201 | 1 / 201 |
| `upsertListening` | 6 / 10118 | 1 / 2080 | 3 / 5641 | 1 / 2274 |
