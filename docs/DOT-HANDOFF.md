# YTM Remote handoff for Dot

Based on main 96632d1. No production deployment, migration, credential change or hosted certification. Render has no selected workspace in this session. The relay still uses its existing authority. Keep independent_required closed.

## Implemented and checked locally

- Native PG transaction, D1 primary batch and Turso Hrana adapters with guarded owner identity, epoch and revision plus atomic insert-only receipts. All four local adapters passed 18-table scans, preference writes, stale fence, rollback and duplicate tests.
- cloud-native-named-journal.js binds nine portable services, classifies 27 reads and 41 potentially writing methods and binds signed DO slots to compiled statements and exact encrypted parameters. Workerd and PGlite passed restart, lost ACK, alert ordering and a subsequent savePreferences slot. This does not establish all 68 methods end to end.
- cloud-native-journal-recovery.js verifies encrypted before/after inventory differences against a separately verified head. D1 to Turso guarded shadow test passed, including deletion, wide JSON, tampering and ordering checks.
- PG selection accounts for measured synchronization cost. Cloud Manager ages endpoint observations separately. Hidden lone phones negotiate quiet heartbeats during confirmed sleep. Targeted tests passed.
- Run from server with Node 24 and locked dependencies in both server and relay-scheduler-worker. Run npm test and node relay-scheduler-worker/native-independent-app-log-materialization.test.cjs. The latter needs local loopback only.

## Next implementation and verification

1. Bind authenticated stable operation IDs and an independent grant and latest-head custodian. The new named path currently requires DO. Finish the alternate quorum path with a shared fenced handover and no fallback on ambiguous authority. Never activate the PG mirror as authority. Keep DO and D1 in one failure domain.
2. Persist encrypted recovery images under the same fenced revision before releasing results. Add segmented large writes beyond the 8 KiB slot, durable multi-batch createShare continuation, historical result lookup, expired-grant and cross-epoch recovery. Verify old writer exclusion, receipt history and all 18 table digests before activation. The current restoration helper ends at an ineligible shadow.
3. Use the pinned plan in server/cloud-single-survivor-certification.mjs on isolated existing free resources. For each of Neon, Supabase, D1 and Turso deny the other three credentials and egress. Verify 18 tables, 68 operations and nine services from cold startup, crash before/after each commit, conflict and replay, stale floor rejection and transfer with old writer fenced. Verify signed reports and quota meters. Only then connect the qualified production entry and enable four-way selection. Test outage and failback under stale, over-budget and high-latency observations.
4. Verify the existing Render service and Worker deployment IDs before rollout. Enroll and prove independent desktop wake before changing Companion or extension heartbeats. Check Asia/Jerusalem 01:00 stop, 15+ minutes without incoming traffic and actual Render spin-down, off-hours foreground wake, uninterrupted active playback and 09:55 prewake. Compare Cloud Manager timestamps, active owner and quotas to authenticated provider observations. Roll back the relay release if foreground reconnect or ownership checks regress.
