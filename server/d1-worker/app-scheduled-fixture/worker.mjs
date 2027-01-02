// Offline generated from exact repository D1 SQL. Synthetic only.
const FIXTURE={
  "purpose": "ytmr-d1-app-capability-v1",
  "schemaVersion": 1,
  "schemaGuard": "(SELECT COUNT(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND NOT(name='_cf_KV' AND type='table' AND tbl_name='_cf_KV'))=25 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='app_capability_marker' AND tbl_name='app_capability_marker' AND sql='CREATE TABLE app_capability_marker (  id INTEGER PRIMARY KEY CHECK(id=1),  purpose TEXT NOT NULL CHECK(purpose=''ytmr-d1-app-capability-v1''),  target_minute INTEGER NOT NULL CHECK(target_minute>0 AND target_minute%60000=0),  state TEXT NOT NULL CHECK(state IN (''pending'',''running'',''verified'',''blocked'')),  completed_at INTEGER CHECK(completed_at IS NULL OR completed_at>=target_minute),  rows_verified INTEGER NOT NULL DEFAULT 0 CHECK(rows_verified IN (0,18)),  digest TEXT,  rollback_verified INTEGER NOT NULL DEFAULT 0 CHECK(rollback_verified IN (0,1)),  named_verified INTEGER NOT NULL DEFAULT 0 CHECK(named_verified IN (0,1)),  cleanup_verified INTEGER NOT NULL DEFAULT 0 CHECK(cleanup_verified IN (0,1)))') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND name='ytmr_activity_room_at_v1' AND tbl_name='ytmr_device_activity_v1' AND sql='CREATE INDEX \"ytmr_activity_room_at_v1\" ON \"ytmr_device_activity_v1\"(\"room_key\",\"at_ms\" DESC)') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND name='ytmr_ai_shares_room_v1' AND tbl_name='ytmr_ai_shares_v1' AND sql='CREATE INDEX \"ytmr_ai_shares_room_v1\" ON \"ytmr_ai_shares_v1\"(\"room\")') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_ai_shares_v1' AND tbl_name='ytmr_ai_shares_v1' AND sql='CREATE TABLE \"ytmr_ai_shares_v1\" (\"id\" TEXT NOT NULL CHECK(typeof(\"id\")=''text''),\"room\" TEXT NOT NULL CHECK(typeof(\"room\")=''text''),\"secret_hash\" TEXT CHECK(\"secret_hash\" IS NULL OR (typeof(\"secret_hash\")=''text'')),\"slot\" INTEGER CHECK(\"slot\" IS NULL OR (typeof(\"slot\")=''integer'' AND \"slot\" BETWEEN -32768 AND 32767)),\"config\" TEXT NOT NULL CHECK(typeof(\"config\")=''text'' AND json_valid(\"config\")),\"history\" TEXT NOT NULL DEFAULT ''[]'' CHECK(typeof(\"history\")=''text'' AND json_valid(\"history\")),\"synced\" INTEGER CHECK(\"synced\" IS NULL OR (typeof(\"synced\")=''integer'')),\"requests\" INTEGER NOT NULL DEFAULT 0 CHECK(typeof(\"requests\")=''integer''),\"bytes\" INTEGER NOT NULL DEFAULT 0 CHECK(typeof(\"bytes\")=''integer''),\"full_requests\" INTEGER NOT NULL DEFAULT 0 CHECK(typeof(\"full_requests\")=''integer''),\"change_requests\" INTEGER NOT NULL DEFAULT 0 CHECK(typeof(\"change_requests\")=''integer''),\"last_access\" INTEGER CHECK(\"last_access\" IS NULL OR (typeof(\"last_access\")=''integer'')),\"failures\" INTEGER NOT NULL DEFAULT 0 CHECK(typeof(\"failures\")=''integer''),\"streak\" INTEGER NOT NULL DEFAULT 0 CHECK(typeof(\"streak\")=''integer'' AND \"streak\" BETWEEN -2147483648 AND 2147483647),\"saved_bytes\" INTEGER NOT NULL DEFAULT 0 CHECK(typeof(\"saved_bytes\")=''integer''),PRIMARY KEY(\"id\"),UNIQUE(\"secret_hash\"),UNIQUE(\"room\",\"slot\"),CHECK(\"slot\">=0 AND \"slot\"<10)) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_calendar_v1' AND tbl_name='ytmr_calendar_v1' AND sql='CREATE TABLE \"ytmr_calendar_v1\" (\"room_key\" TEXT NOT NULL CHECK(typeof(\"room_key\")=''text''),\"at_ms\" INTEGER NOT NULL CHECK(typeof(\"at_ms\")=''integer''),\"data\" TEXT NOT NULL CHECK(typeof(\"data\")=''text'' AND json_valid(\"data\")),PRIMARY KEY(\"room_key\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_companion_backup_v1' AND tbl_name='ytmr_companion_backup_v1' AND sql='CREATE TABLE \"ytmr_companion_backup_v1\" (\"room\" TEXT NOT NULL CHECK(typeof(\"room\")=''text''),\"envelope\" TEXT NOT NULL CHECK(typeof(\"envelope\")=''text''),\"updated\" INTEGER NOT NULL CHECK(typeof(\"updated\")=''integer''),PRIMARY KEY(\"room\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND name='ytmr_connections_scope_at' AND tbl_name='ytmr_connections_v1' AND sql='CREATE INDEX \"ytmr_connections_scope_at\" ON \"ytmr_connections_v1\"(\"scope\",\"at_ms\" DESC)') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_connections_v1' AND tbl_name='ytmr_connections_v1' AND sql='CREATE TABLE \"ytmr_connections_v1\" (\"id\" TEXT NOT NULL CHECK(typeof(\"id\")=''text''),\"scope\" TEXT NOT NULL CHECK(typeof(\"scope\")=''text''),\"at_ms\" INTEGER NOT NULL CHECK(typeof(\"at_ms\")=''integer''),\"kind\" TEXT NOT NULL CHECK(typeof(\"kind\")=''text''),PRIMARY KEY(\"id\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_device_activity_v1' AND tbl_name='ytmr_device_activity_v1' AND sql='CREATE TABLE \"ytmr_device_activity_v1\" (\"id\" TEXT NOT NULL CHECK(typeof(\"id\")=''text''),\"room_key\" TEXT NOT NULL CHECK(typeof(\"room_key\")=''text''),\"at_ms\" INTEGER NOT NULL CHECK(typeof(\"at_ms\")=''integer''),\"data\" TEXT NOT NULL CHECK(typeof(\"data\")=''text'' AND json_valid(\"data\")),PRIMARY KEY(\"id\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_devices_v1' AND tbl_name='ytmr_devices_v1' AND sql='CREATE TABLE \"ytmr_devices_v1\" (\"id\" TEXT NOT NULL CHECK(typeof(\"id\")=''text''),\"data\" TEXT NOT NULL CHECK(typeof(\"data\")=''text'' AND json_valid(\"data\")),PRIMARY KEY(\"id\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND name='ytmr_listening_room_day_v1' AND tbl_name='ytmr_listening_sessions_v1' AND sql='CREATE INDEX \"ytmr_listening_room_day_v1\" ON \"ytmr_listening_sessions_v1\"(\"room\",\"day\" DESC,\"started\" DESC)') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_listening_sessions_v1' AND tbl_name='ytmr_listening_sessions_v1' AND sql='CREATE TABLE \"ytmr_listening_sessions_v1\" (\"room\" TEXT NOT NULL CHECK(typeof(\"room\")=''text''),\"id\" TEXT NOT NULL CHECK(typeof(\"id\")=''text'' AND length(\"id\")=36 AND length(replace(\"id\",''-'',''''))=32 AND replace(\"id\",''-'','''') NOT GLOB ''*[^0-9a-f]*'' AND substr(\"id\",9,1)=''-'' AND substr(\"id\",14,1)=''-'' AND substr(\"id\",19,1)=''-'' AND substr(\"id\",24,1)=''-''),\"day\" TEXT NOT NULL CHECK(typeof(\"day\")=''text'' AND \"day\" GLOB ''[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'' AND date(\"day\",''+0 days'') IS \"day\" AND substr(\"day\",1,4)<>''0000''),\"track\" TEXT NOT NULL CHECK(typeof(\"track\")=''text''),\"title\" TEXT NOT NULL CHECK(typeof(\"title\")=''text''),\"artist\" TEXT NOT NULL CHECK(typeof(\"artist\")=''text''),\"site\" TEXT NOT NULL CHECK(typeof(\"site\")=''text''),\"video_id\" TEXT NOT NULL CHECK(typeof(\"video_id\")=''text''),\"duration\" INTEGER NOT NULL CHECK(typeof(\"duration\")=''integer'' AND \"duration\" BETWEEN -2147483648 AND 2147483647),\"started\" INTEGER NOT NULL CHECK(typeof(\"started\")=''integer''),\"ended\" INTEGER NOT NULL CHECK(typeof(\"ended\")=''integer''),\"listened\" INTEGER NOT NULL CHECK(typeof(\"listened\")=''integer''),\"plays\" INTEGER NOT NULL CHECK(typeof(\"plays\")=''integer'' AND \"plays\" BETWEEN -2147483648 AND 2147483647),\"short\" INTEGER NOT NULL CHECK(typeof(\"short\")=''integer'' AND \"short\" BETWEEN -2147483648 AND 2147483647),\"art\" TEXT NOT NULL DEFAULT '''' CHECK(typeof(\"art\")=''text''),PRIMARY KEY(\"room\",\"id\",\"day\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_listening_settings_v1' AND tbl_name='ytmr_listening_settings_v1' AND sql='CREATE TABLE \"ytmr_listening_settings_v1\" (\"room\" TEXT NOT NULL CHECK(typeof(\"room\")=''text''),\"data\" TEXT NOT NULL CHECK(typeof(\"data\")=''text'' AND json_valid(\"data\")),PRIMARY KEY(\"room\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_migrations_v1' AND tbl_name='ytmr_migrations_v1' AND sql='CREATE TABLE \"ytmr_migrations_v1\" (\"name\" TEXT NOT NULL CHECK(typeof(\"name\")=''text''),PRIMARY KEY(\"name\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND name='ytmr_ops_events_scope_at' AND tbl_name='ytmr_ops_events_v1' AND sql='CREATE INDEX \"ytmr_ops_events_scope_at\" ON \"ytmr_ops_events_v1\"(\"scope\",\"at_ms\" DESC)') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_ops_events_v1' AND tbl_name='ytmr_ops_events_v1' AND sql='CREATE TABLE \"ytmr_ops_events_v1\" (\"id\" TEXT NOT NULL CHECK(typeof(\"id\")=''text''),\"scope\" TEXT NOT NULL CHECK(typeof(\"scope\")=''text''),\"at_ms\" INTEGER NOT NULL CHECK(typeof(\"at_ms\")=''integer''),\"kind\" TEXT NOT NULL CHECK(typeof(\"kind\")=''text''),PRIMARY KEY(\"id\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND name='ytmr_ops_latency_scope_at' AND tbl_name='ytmr_ops_latency_v1' AND sql='CREATE INDEX \"ytmr_ops_latency_scope_at\" ON \"ytmr_ops_latency_v1\"(\"scope\",\"at_ms\" DESC)') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_ops_latency_v1' AND tbl_name='ytmr_ops_latency_v1' AND sql='CREATE TABLE \"ytmr_ops_latency_v1\" (\"id\" TEXT NOT NULL CHECK(typeof(\"id\")=''text''),\"scope\" TEXT NOT NULL CHECK(typeof(\"scope\")=''text''),\"at_ms\" INTEGER NOT NULL CHECK(typeof(\"at_ms\")=''integer''),\"role\" TEXT NOT NULL CHECK(typeof(\"role\")=''text''),\"ms\" INTEGER NOT NULL CHECK(typeof(\"ms\")=''integer'' AND \"ms\" BETWEEN -2147483648 AND 2147483647),PRIMARY KEY(\"id\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_ops_metrics_v1' AND tbl_name='ytmr_ops_metrics_v1' AND sql='CREATE TABLE \"ytmr_ops_metrics_v1\" (\"boot\" TEXT NOT NULL CHECK(typeof(\"boot\")=''text''),\"day\" TEXT NOT NULL CHECK(typeof(\"day\")=''text''),\"name\" TEXT NOT NULL CHECK(typeof(\"name\")=''text''),\"calls\" INTEGER NOT NULL CHECK(typeof(\"calls\")=''integer''),\"errors\" INTEGER NOT NULL CHECK(typeof(\"errors\")=''integer''),\"ms\" INTEGER NOT NULL CHECK(typeof(\"ms\")=''integer''),PRIMARY KEY(\"boot\",\"day\",\"name\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_ops_prefs_v1' AND tbl_name='ytmr_ops_prefs_v1' AND sql='CREATE TABLE \"ytmr_ops_prefs_v1\" (\"scope\" TEXT NOT NULL CHECK(typeof(\"scope\")=''text''),\"data\" TEXT NOT NULL CHECK(typeof(\"data\")=''text'' AND json_valid(\"data\")),PRIMARY KEY(\"scope\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_phone_layout_v1' AND tbl_name='ytmr_phone_layout_v1' AND sql='CREATE TABLE \"ytmr_phone_layout_v1\" (\"room\" TEXT NOT NULL CHECK(typeof(\"room\")=''text''),\"layout\" TEXT NOT NULL CHECK(typeof(\"layout\")=''text'' AND json_valid(\"layout\")),\"updated\" INTEGER NOT NULL CHECK(typeof(\"updated\")=''integer''),\"lease_until\" TEXT CHECK(\"lease_until\" IS NULL OR (typeof(\"lease_until\")=''text'' AND date(substr(\"lease_until\",1,10),''+0 days'') IS substr(\"lease_until\",1,10) AND substr(\"lease_until\",1,4)<>''0000'' AND length(\"lease_until\")=27 AND substr(\"lease_until\",11,9) GLOB ''T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]'' AND substr(\"lease_until\",20) GLOB ''.[0-9][0-9][0-9][0-9][0-9][0-9]Z'' AND substr(\"lease_until\",12,2)<=''23'')),PRIMARY KEY(\"room\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_private_config_v1' AND tbl_name='ytmr_private_config_v1' AND sql='CREATE TABLE \"ytmr_private_config_v1\" (\"name\" TEXT NOT NULL CHECK(typeof(\"name\")=''text''),\"data\" TEXT NOT NULL CHECK(typeof(\"data\")=''text'' AND json_valid(\"data\")),PRIMARY KEY(\"name\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_push_v1' AND tbl_name='ytmr_push_v1' AND sql='CREATE TABLE \"ytmr_push_v1\" (\"endpoint\" TEXT NOT NULL CHECK(typeof(\"endpoint\")=''text''),\"room_key\" TEXT NOT NULL CHECK(typeof(\"room_key\")=''text''),\"key_id\" TEXT NOT NULL CHECK(typeof(\"key_id\")=''text''),\"sent\" TEXT NOT NULL DEFAULT ''{}'' CHECK(typeof(\"sent\")=''text'' AND json_valid(\"sent\")),\"push_keys\" TEXT CHECK(\"push_keys\" IS NULL OR (typeof(\"push_keys\")=''text'' AND json_valid(\"push_keys\"))),PRIMARY KEY(\"endpoint\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_relay_sessions_v1' AND tbl_name='ytmr_relay_sessions_v1' AND sql='CREATE TABLE \"ytmr_relay_sessions_v1\" (\"id\" TEXT NOT NULL CHECK(typeof(\"id\")=''text''),\"started_ms\" INTEGER NOT NULL CHECK(typeof(\"started_ms\")=''integer''),\"observed_ms\" INTEGER NOT NULL CHECK(typeof(\"observed_ms\")=''integer''),\"ended_ms\" INTEGER CHECK(\"ended_ms\" IS NULL OR (typeof(\"ended_ms\")=''integer'')),PRIMARY KEY(\"id\")) WITHOUT ROWID') AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ytmr_usage_v1' AND tbl_name='ytmr_usage_v1' AND sql='CREATE TABLE \"ytmr_usage_v1\" (\"boot\" TEXT NOT NULL CHECK(typeof(\"boot\")=''text''),\"day\" TEXT NOT NULL CHECK(typeof(\"day\")=''text''),\"calls\" INTEGER NOT NULL CHECK(typeof(\"calls\")=''integer''),\"errors\" INTEGER NOT NULL CHECK(typeof(\"errors\")=''integer''),\"ms\" INTEGER NOT NULL CHECK(typeof(\"ms\")=''integer''),PRIMARY KEY(\"boot\",\"day\")) WITHOUT ROWID')",
  "emptyGuard": "NOT EXISTS(SELECT 1 FROM \"ytmr_ai_shares_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_calendar_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_companion_backup_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_connections_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_device_activity_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_devices_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_listening_sessions_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_listening_settings_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_migrations_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_ops_events_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_ops_latency_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_ops_metrics_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_ops_prefs_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_phone_layout_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_private_config_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_push_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_relay_sessions_v1\") AND NOT EXISTS(SELECT 1 FROM \"ytmr_usage_v1\")",
  "commands": [
    {
      "sql": "INSERT INTO \"ytmr_ai_shares_v1\"(\"id\",\"room\",\"secret_hash\",\"slot\",\"config\",\"history\",\"synced\",\"requests\",\"bytes\",\"full_requests\",\"change_requests\",\"last_access\",\"failures\",\"streak\",\"saved_bytes\") VALUES (?1,?2,?3,?4,?5,?6,CAST(?7 AS INTEGER),CAST(?8 AS INTEGER),CAST(?9 AS INTEGER),CAST(?10 AS INTEGER),CAST(?11 AS INTEGER),CAST(?12 AS INTEGER),CAST(?13 AS INTEGER),?14,CAST(?15 AS INTEGER)) ON CONFLICT(\"id\") DO UPDATE SET \"room\"=excluded.\"room\",\"secret_hash\"=excluded.\"secret_hash\",\"slot\"=excluded.\"slot\",\"config\"=excluded.\"config\",\"history\"=excluded.\"history\",\"synced\"=excluded.\"synced\",\"requests\"=excluded.\"requests\",\"bytes\"=excluded.\"bytes\",\"full_requests\"=excluded.\"full_requests\",\"change_requests\"=excluded.\"change_requests\",\"last_access\"=excluded.\"last_access\",\"failures\"=excluded.\"failures\",\"streak\"=excluded.\"streak\",\"saved_bytes\"=excluded.\"saved_bytes\"",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "fixture-20261225",
        1,
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}",
        "9007199254740995",
        "9007199254740995",
        "9007199254740995",
        "9007199254740995",
        "9007199254740995",
        "9007199254740995",
        "9007199254740995",
        1,
        "9007199254740995"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_calendar_v1\"(\"room_key\",\"at_ms\",\"data\") VALUES (?1,CAST(?2 AS INTEGER),?3) ON CONFLICT(\"room_key\") DO UPDATE SET \"at_ms\"=excluded.\"at_ms\",\"data\"=excluded.\"data\"",
      "params": [
        "fixture-20261225",
        "9007199254740995",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_companion_backup_v1\"(\"room\",\"envelope\",\"updated\") VALUES (?1,?2,CAST(?3 AS INTEGER)) ON CONFLICT(\"room\") DO UPDATE SET \"envelope\"=excluded.\"envelope\",\"updated\"=excluded.\"updated\"",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "9007199254740995"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_connections_v1\"(\"id\",\"scope\",\"at_ms\",\"kind\") VALUES (?1,?2,CAST(?3 AS INTEGER),?4) ON CONFLICT(\"id\") DO UPDATE SET \"scope\"=excluded.\"scope\",\"at_ms\"=excluded.\"at_ms\",\"kind\"=excluded.\"kind\"",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "9007199254740995",
        "fixture-20261225"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_device_activity_v1\"(\"id\",\"room_key\",\"at_ms\",\"data\") VALUES (?1,?2,CAST(?3 AS INTEGER),?4) ON CONFLICT(\"id\") DO UPDATE SET \"room_key\"=excluded.\"room_key\",\"at_ms\"=excluded.\"at_ms\",\"data\"=excluded.\"data\"",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "9007199254740995",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_devices_v1\"(\"id\",\"data\") VALUES (?1,?2) ON CONFLICT(\"id\") DO UPDATE SET \"data\"=excluded.\"data\"",
      "params": [
        "fixture-20261225",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_listening_sessions_v1\"(\"room\",\"id\",\"day\",\"track\",\"title\",\"artist\",\"site\",\"video_id\",\"duration\",\"started\",\"ended\",\"listened\",\"plays\",\"short\",\"art\") VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,CAST(?10 AS INTEGER),CAST(?11 AS INTEGER),CAST(?12 AS INTEGER),?13,?14,?15) ON CONFLICT(\"room\",\"id\",\"day\") DO UPDATE SET \"track\"=excluded.\"track\",\"title\"=excluded.\"title\",\"artist\"=excluded.\"artist\",\"site\"=excluded.\"site\",\"video_id\"=excluded.\"video_id\",\"duration\"=excluded.\"duration\",\"started\"=excluded.\"started\",\"ended\"=excluded.\"ended\",\"listened\"=excluded.\"listened\",\"plays\"=excluded.\"plays\",\"short\"=excluded.\"short\",\"art\"=excluded.\"art\"",
      "params": [
        "fixture-20261225",
        "12345678-1234-4234-8234-123456789abc",
        "2026-12-24",
        "fixture-20261225",
        "fixture-20261225",
        "fixture-20261225",
        "fixture-20261225",
        "fixture-20261225",
        1,
        "9007199254740995",
        "9007199254740995",
        "9007199254740995",
        1,
        1,
        "fixture-20261225"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_listening_settings_v1\"(\"room\",\"data\") VALUES (?1,?2) ON CONFLICT(\"room\") DO UPDATE SET \"data\"=excluded.\"data\"",
      "params": [
        "fixture-20261225",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_migrations_v1\"(\"name\") VALUES (?1) ON CONFLICT(\"name\") DO NOTHING",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_ops_events_v1\"(\"id\",\"scope\",\"at_ms\",\"kind\") VALUES (?1,?2,CAST(?3 AS INTEGER),?4) ON CONFLICT(\"id\") DO UPDATE SET \"scope\"=excluded.\"scope\",\"at_ms\"=excluded.\"at_ms\",\"kind\"=excluded.\"kind\"",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "9007199254740995",
        "fixture-20261225"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_ops_latency_v1\"(\"id\",\"scope\",\"at_ms\",\"role\",\"ms\") VALUES (?1,?2,CAST(?3 AS INTEGER),?4,?5) ON CONFLICT(\"id\") DO UPDATE SET \"scope\"=excluded.\"scope\",\"at_ms\"=excluded.\"at_ms\",\"role\"=excluded.\"role\",\"ms\"=excluded.\"ms\"",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "9007199254740995",
        "fixture-20261225",
        1
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_ops_metrics_v1\"(\"boot\",\"day\",\"name\",\"calls\",\"errors\",\"ms\") VALUES (?1,?2,?3,CAST(?4 AS INTEGER),CAST(?5 AS INTEGER),CAST(?6 AS INTEGER)) ON CONFLICT(\"boot\",\"day\",\"name\") DO UPDATE SET \"calls\"=excluded.\"calls\",\"errors\"=excluded.\"errors\",\"ms\"=excluded.\"ms\"",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "fixture-20261225",
        "9007199254740995",
        "9007199254740995",
        "9007199254740995"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_ops_prefs_v1\"(\"scope\",\"data\") VALUES (?1,?2) ON CONFLICT(\"scope\") DO UPDATE SET \"data\"=excluded.\"data\"",
      "params": [
        "fixture-20261225",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_phone_layout_v1\"(\"room\",\"layout\",\"updated\",\"lease_until\") VALUES (?1,?2,CAST(?3 AS INTEGER),?4) ON CONFLICT(\"room\") DO UPDATE SET \"layout\"=excluded.\"layout\",\"updated\"=excluded.\"updated\",\"lease_until\"=excluded.\"lease_until\"",
      "params": [
        "fixture-20261225",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}",
        "9007199254740995",
        "2026-12-24T10:01:02.123456Z"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_private_config_v1\"(\"name\",\"data\") VALUES (?1,?2) ON CONFLICT(\"name\") DO UPDATE SET \"data\"=excluded.\"data\"",
      "params": [
        "fixture-20261225",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_push_v1\"(\"endpoint\",\"room_key\",\"key_id\",\"sent\",\"push_keys\") VALUES (?1,?2,?3,?4,?5) ON CONFLICT(\"endpoint\") DO UPDATE SET \"room_key\"=excluded.\"room_key\",\"key_id\"=excluded.\"key_id\",\"sent\"=excluded.\"sent\",\"push_keys\"=excluded.\"push_keys\"",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "fixture-20261225",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}",
        "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_relay_sessions_v1\"(\"id\",\"started_ms\",\"observed_ms\",\"ended_ms\") VALUES (?1,CAST(?2 AS INTEGER),CAST(?3 AS INTEGER),CAST(?4 AS INTEGER)) ON CONFLICT(\"id\") DO UPDATE SET \"started_ms\"=excluded.\"started_ms\",\"observed_ms\"=excluded.\"observed_ms\",\"ended_ms\"=excluded.\"ended_ms\"",
      "params": [
        "fixture-20261225",
        "9007199254740995",
        "9007199254740995",
        "9007199254740995"
      ]
    },
    {
      "sql": "INSERT INTO \"ytmr_usage_v1\"(\"boot\",\"day\",\"calls\",\"errors\",\"ms\") VALUES (?1,?2,CAST(?3 AS INTEGER),CAST(?4 AS INTEGER),CAST(?5 AS INTEGER)) ON CONFLICT(\"boot\",\"day\") DO UPDATE SET \"calls\"=excluded.\"calls\",\"errors\"=excluded.\"errors\",\"ms\"=excluded.\"ms\"",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "9007199254740995",
        "9007199254740995",
        "9007199254740995"
      ]
    }
  ],
  "reads": [
    {
      "sql": "SELECT \"id\",\"room\",\"secret_hash\",\"slot\",\"config\",\"history\",CAST(\"synced\" AS TEXT) AS \"synced\",CAST(\"requests\" AS TEXT) AS \"requests\",CAST(\"bytes\" AS TEXT) AS \"bytes\",CAST(\"full_requests\" AS TEXT) AS \"full_requests\",CAST(\"change_requests\" AS TEXT) AS \"change_requests\",CAST(\"last_access\" AS TEXT) AS \"last_access\",CAST(\"failures\" AS TEXT) AS \"failures\",\"streak\",CAST(\"saved_bytes\" AS TEXT) AS \"saved_bytes\" FROM \"ytmr_ai_shares_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"room_key\",CAST(\"at_ms\" AS TEXT) AS \"at_ms\",\"data\" FROM \"ytmr_calendar_v1\" WHERE \"room_key\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"room\",\"envelope\",CAST(\"updated\" AS TEXT) AS \"updated\" FROM \"ytmr_companion_backup_v1\" WHERE \"room\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"id\",\"scope\",CAST(\"at_ms\" AS TEXT) AS \"at_ms\",\"kind\" FROM \"ytmr_connections_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"id\",\"room_key\",CAST(\"at_ms\" AS TEXT) AS \"at_ms\",\"data\" FROM \"ytmr_device_activity_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"id\",\"data\" FROM \"ytmr_devices_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"room\",\"id\",\"day\",\"track\",\"title\",\"artist\",\"site\",\"video_id\",\"duration\",CAST(\"started\" AS TEXT) AS \"started\",CAST(\"ended\" AS TEXT) AS \"ended\",CAST(\"listened\" AS TEXT) AS \"listened\",\"plays\",\"short\",\"art\" FROM \"ytmr_listening_sessions_v1\" WHERE \"room\"=?1 AND \"id\"=?2 AND \"day\"=?3",
      "params": [
        "fixture-20261225",
        "12345678-1234-4234-8234-123456789abc",
        "2026-12-24"
      ]
    },
    {
      "sql": "SELECT \"room\",\"data\" FROM \"ytmr_listening_settings_v1\" WHERE \"room\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"name\" FROM \"ytmr_migrations_v1\" WHERE \"name\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"id\",\"scope\",CAST(\"at_ms\" AS TEXT) AS \"at_ms\",\"kind\" FROM \"ytmr_ops_events_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"id\",\"scope\",CAST(\"at_ms\" AS TEXT) AS \"at_ms\",\"role\",\"ms\" FROM \"ytmr_ops_latency_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"boot\",\"day\",\"name\",CAST(\"calls\" AS TEXT) AS \"calls\",CAST(\"errors\" AS TEXT) AS \"errors\",CAST(\"ms\" AS TEXT) AS \"ms\" FROM \"ytmr_ops_metrics_v1\" WHERE \"boot\"=?1 AND \"day\"=?2 AND \"name\"=?3",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"scope\",\"data\" FROM \"ytmr_ops_prefs_v1\" WHERE \"scope\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"room\",\"layout\",CAST(\"updated\" AS TEXT) AS \"updated\",\"lease_until\" FROM \"ytmr_phone_layout_v1\" WHERE \"room\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"name\",\"data\" FROM \"ytmr_private_config_v1\" WHERE \"name\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"endpoint\",\"room_key\",\"key_id\",\"sent\",\"push_keys\" FROM \"ytmr_push_v1\" WHERE \"endpoint\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"id\",CAST(\"started_ms\" AS TEXT) AS \"started_ms\",CAST(\"observed_ms\" AS TEXT) AS \"observed_ms\",CAST(\"ended_ms\" AS TEXT) AS \"ended_ms\" FROM \"ytmr_relay_sessions_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "SELECT \"boot\",\"day\",CAST(\"calls\" AS TEXT) AS \"calls\",CAST(\"errors\" AS TEXT) AS \"errors\",CAST(\"ms\" AS TEXT) AS \"ms\" FROM \"ytmr_usage_v1\" WHERE \"boot\"=?1 AND \"day\"=?2",
      "params": [
        "fixture-20261225",
        "fixture-20261225"
      ]
    }
  ],
  "expected": [
    [
      {
        "id": "fixture-20261225",
        "room": "fixture-20261225",
        "secret_hash": "fixture-20261225",
        "slot": 1,
        "config": "{\"n\":9007199254740995,\"name\":\"אלפא\"}",
        "history": "{\"n\":9007199254740995,\"name\":\"אלפא\"}",
        "synced": "9007199254740995",
        "requests": "9007199254740995",
        "bytes": "9007199254740995",
        "full_requests": "9007199254740995",
        "change_requests": "9007199254740995",
        "last_access": "9007199254740995",
        "failures": "9007199254740995",
        "streak": 1,
        "saved_bytes": "9007199254740995"
      }
    ],
    [
      {
        "room_key": "fixture-20261225",
        "at_ms": "9007199254740995",
        "data": "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      }
    ],
    [
      {
        "room": "fixture-20261225",
        "envelope": "fixture-20261225",
        "updated": "9007199254740995"
      }
    ],
    [
      {
        "id": "fixture-20261225",
        "scope": "fixture-20261225",
        "at_ms": "9007199254740995",
        "kind": "fixture-20261225"
      }
    ],
    [
      {
        "id": "fixture-20261225",
        "room_key": "fixture-20261225",
        "at_ms": "9007199254740995",
        "data": "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      }
    ],
    [
      {
        "id": "fixture-20261225",
        "data": "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      }
    ],
    [
      {
        "room": "fixture-20261225",
        "id": "12345678-1234-4234-8234-123456789abc",
        "day": "2026-12-24",
        "track": "fixture-20261225",
        "title": "fixture-20261225",
        "artist": "fixture-20261225",
        "site": "fixture-20261225",
        "video_id": "fixture-20261225",
        "duration": 1,
        "started": "9007199254740995",
        "ended": "9007199254740995",
        "listened": "9007199254740995",
        "plays": 1,
        "short": 1,
        "art": "fixture-20261225"
      }
    ],
    [
      {
        "room": "fixture-20261225",
        "data": "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      }
    ],
    [
      {
        "name": "fixture-20261225"
      }
    ],
    [
      {
        "id": "fixture-20261225",
        "scope": "fixture-20261225",
        "at_ms": "9007199254740995",
        "kind": "fixture-20261225"
      }
    ],
    [
      {
        "id": "fixture-20261225",
        "scope": "fixture-20261225",
        "at_ms": "9007199254740995",
        "role": "fixture-20261225",
        "ms": 1
      }
    ],
    [
      {
        "boot": "fixture-20261225",
        "day": "fixture-20261225",
        "name": "fixture-20261225",
        "calls": "9007199254740995",
        "errors": "9007199254740995",
        "ms": "9007199254740995"
      }
    ],
    [
      {
        "scope": "fixture-20261225",
        "data": "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      }
    ],
    [
      {
        "room": "fixture-20261225",
        "layout": "{\"n\":9007199254740995,\"name\":\"אלפא\"}",
        "updated": "9007199254740995",
        "lease_until": "2026-12-24T10:01:02.123456Z"
      }
    ],
    [
      {
        "name": "fixture-20261225",
        "data": "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      }
    ],
    [
      {
        "endpoint": "fixture-20261225",
        "room_key": "fixture-20261225",
        "key_id": "fixture-20261225",
        "sent": "{\"n\":9007199254740995,\"name\":\"אלפא\"}",
        "push_keys": "{\"n\":9007199254740995,\"name\":\"אלפא\"}"
      }
    ],
    [
      {
        "id": "fixture-20261225",
        "started_ms": "9007199254740995",
        "observed_ms": "9007199254740995",
        "ended_ms": "9007199254740995"
      }
    ],
    [
      {
        "boot": "fixture-20261225",
        "day": "fixture-20261225",
        "calls": "9007199254740995",
        "errors": "9007199254740995",
        "ms": "9007199254740995"
      }
    ]
  ],
  "expectedDigest": "581d0f7ab9711eacdd0e04c7cf95550946da217fb43b66b8b4eca16a68148cf0",
  "deleteRows": [
    {
      "sql": "DELETE FROM \"ytmr_ai_shares_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_calendar_v1\" WHERE \"room_key\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_companion_backup_v1\" WHERE \"room\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_connections_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_device_activity_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_devices_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_listening_sessions_v1\" WHERE \"room\"=?1 AND \"id\"=?2 AND \"day\"=?3",
      "params": [
        "fixture-20261225",
        "12345678-1234-4234-8234-123456789abc",
        "2026-12-24"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_listening_settings_v1\" WHERE \"room\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_migrations_v1\" WHERE \"name\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_ops_events_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_ops_latency_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_ops_metrics_v1\" WHERE \"boot\"=?1 AND \"day\"=?2 AND \"name\"=?3",
      "params": [
        "fixture-20261225",
        "fixture-20261225",
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_ops_prefs_v1\" WHERE \"scope\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_phone_layout_v1\" WHERE \"room\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_private_config_v1\" WHERE \"name\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_push_v1\" WHERE \"endpoint\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_relay_sessions_v1\" WHERE \"id\"=?1",
      "params": [
        "fixture-20261225"
      ]
    },
    {
      "sql": "DELETE FROM \"ytmr_usage_v1\" WHERE \"boot\"=?1 AND \"day\"=?2",
      "params": [
        "fixture-20261225",
        "fixture-20261225"
      ]
    }
  ],
  "namedWrite": [
    {
      "sql": "INSERT INTO ytmr_devices_v1(id,data) VALUES (?1,?2) RETURNING id,CASE WHEN data=?2 THEN 'yes' ELSE 'no' END AS applied",
      "params": [
        "0123456789abcdef",
        "{\"id\":\"0123456789abcdef\",\"hash\":\"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc\",\"token\":\"synthetic-owner-abcdefghijkl\",\"name\":\"Synthetic\",\"created\":1,\"lastSeen\":2,\"paused\":false,\"calendar\":false,\"profile\":\"viewer\"}"
      ]
    },
    {
      "sql": "UPDATE ytmr_devices_v1 SET data=json_set(data,'$.'||?2,json(?3)) WHERE id=?1 RETURNING id,json_type(data,'$.'||?2) AS applied",
      "params": [
        "0123456789abcdef",
        "calendar",
        "true"
      ]
    },
    {
      "sql": "UPDATE ytmr_devices_v1 SET data=json_set(data,'$.name',?2,'$.lastSeen',CAST(?3 AS INTEGER)) WHERE id=?1 AND json_type(data,'$.nativeNameReceiptProtocol') IS NULL RETURNING id,json_extract(data,'$.name') AS applied,CAST(json_extract(data,'$.lastSeen') AS TEXT) AS observed",
      "params": [
        "0123456789abcdef",
        "Synthetic two",
        "3"
      ]
    },
    {
      "sql": "INSERT INTO ytmr_phone_layout_v1(room,layout,updated,lease_until)\n      VALUES (?1,?2,CAST(?3 AS INTEGER),(strftime('%Y-%m-%dT%H:%M:%f','now','+6 seconds')||'000Z'))\n      ON CONFLICT(room) DO UPDATE SET layout=excluded.layout,updated=MAX(excluded.updated,ytmr_phone_layout_v1.updated+1),lease_until=(strftime('%Y-%m-%dT%H:%M:%f','now','+6 seconds')||'000Z')\n      WHERE ytmr_phone_layout_v1.updated>=0 AND ytmr_phone_layout_v1.updated<9223372036854775807\n      AND (ytmr_phone_layout_v1.lease_until IS NULL OR ytmr_phone_layout_v1.lease_until<=(strftime('%Y-%m-%dT%H:%M:%f','now')||'000Z'))\n      RETURNING room,CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated",
      "params": [
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "{\"landing\":\"dashboard\",\"density\":\"compact\",\"cards\":[{\"id\":\"music\",\"show\":true,\"wide\":false},{\"id\":\"pc\",\"show\":true,\"wide\":false},{\"id\":\"chrome\",\"show\":true,\"wide\":false},{\"id\":\"calendar\",\"show\":true,\"wide\":false},{\"id\":\"health\",\"show\":true,\"wide\":false}],\"actions\":[\"next\"],\"nav\":[{\"id\":\"dashboard\",\"show\":true},{\"id\":\"playing\",\"show\":true},{\"id\":\"search\",\"show\":true},{\"id\":\"library\",\"show\":true},{\"id\":\"queue\",\"show\":true},{\"id\":\"pc\",\"show\":true}]}",
        "1234"
      ]
    },
    {
      "sql": "UPDATE ytmr_phone_layout_v1 SET lease_until=MAX(COALESCE(lease_until,''),(strftime('%Y-%m-%dT%H:%M:%f','now','+6 seconds')||'000Z'))\n      WHERE room=?1 RETURNING room,CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated,CAST(CASE WHEN julianday(lease_until) IS NOT NULL AND lease_until>=(strftime('%Y-%m-%dT%H:%M:%f','now','+6 seconds')||'000Z') THEN 1 ELSE 0 END AS TEXT) AS lease_valid",
      "params": [
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      ]
    }
  ],
  "namedRead": [
    {
      "sql": "SELECT id,CAST(data AS TEXT) AS data FROM ytmr_devices_v1 WHERE id=?1",
      "params": [
        "0123456789abcdef"
      ]
    },
    {
      "sql": "SELECT room,CAST(layout AS TEXT) AS layout,CAST(updated AS TEXT) AS updated FROM ytmr_phone_layout_v1 WHERE room=?1",
      "params": [
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      ]
    },
    {
      "sql": "SELECT lease_until FROM ytmr_phone_layout_v1 WHERE room=?1",
      "params": [
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      ]
    }
  ],
  "namedRevoke": [
    {
      "sql": "DELETE FROM ytmr_devices_v1 WHERE id=?1 RETURNING id",
      "params": [
        "0123456789abcdef"
      ]
    },
    {
      "sql": "UPDATE ytmr_devices_v1 SET data=json_set(data,'$.'||?2,json(?3)) WHERE id=?1 RETURNING id,json_type(data,'$.'||?2) AS applied",
      "params": [
        "0123456789abcdef",
        "calendar",
        "false"
      ]
    },
    {
      "sql": "DELETE FROM ytmr_phone_layout_v1 WHERE room=?1",
      "params": [
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      ]
    }
  ],
  "namedExpected": {
    "device": {
      "id": "0123456789abcdef",
      "hash": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      "token": "synthetic-owner-abcdefghijkl",
      "name": "Synthetic two",
      "created": 1,
      "lastSeen": 3,
      "paused": false,
      "calendar": true,
      "profile": "viewer"
    },
    "layout": {
      "landing": "dashboard",
      "density": "compact",
      "cards": [
        {
          "id": "music",
          "show": true,
          "wide": false
        },
        {
          "id": "pc",
          "show": true,
          "wide": false
        },
        {
          "id": "chrome",
          "show": true,
          "wide": false
        },
        {
          "id": "calendar",
          "show": true,
          "wide": false
        },
        {
          "id": "health",
          "show": true,
          "wide": false
        }
      ],
      "actions": [
        "next"
      ],
      "nav": [
        {
          "id": "dashboard",
          "show": true
        },
        {
          "id": "playing",
          "show": true
        },
        {
          "id": "search",
          "show": true
        },
        {
          "id": "library",
          "show": true
        },
        {
          "id": "queue",
          "show": true
        },
        {
          "id": "pc",
          "show": true
        }
      ]
    },
    "room": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "id": "0123456789abcdef"
  }
};
// Never expose a public SQL or capability API. This scheduled fixture is not
// a production data provider, migration tool, or authority witness.
const enc=new TextEncoder();
const validMinute=x=>typeof x==='string'&&/^[1-9][0-9]{12}$/.test(x)&&Number(x)%60000===0;
const statement=(sql,...params)=>({sql,params});
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const MAX_BATCH=100;
const guardSQL=FIXTURE.schemaGuard;
const claim=statement(`UPDATE app_capability_marker SET state='running'
 WHERE id=1 AND purpose=?1 AND target_minute=?2 AND state='pending' AND completed_at IS NULL
 AND ${guardSQL} AND ${FIXTURE.emptyGuard} RETURNING state`,FIXTURE.purpose);
const runningGuard=target=>statement(`SELECT CASE WHEN ${guardSQL} AND EXISTS(
 SELECT 1 FROM app_capability_marker WHERE id=1 AND purpose=?1 AND target_minute=?2 AND state='running' AND completed_at IS NULL)
 THEN 1 ELSE json_extract('wrong fixture','$') END AS safe`,FIXTURE.purpose,target);
// Only immutable offline-generated statements reach this function. Use the
// same primary-bound prepare/bind/batch and response validation contract as
// cloud-atomic.d1, without a Node Buffer dependency or runtime SQL input.
async function run(binding,commands){
  if(typeof binding?.withSession!=='function'||!Array.isArray(commands)||commands.length<1||commands.length>MAX_BATCH)
    throw Error('Invalid binding/batch');
  if(commands.some(op=>typeof op.sql!=='string'||!Array.isArray(op.params)||op.params.length>100||
    op.params.some(v=>v!==null&&typeof v!=='string'&&!Number.isSafeInteger(v))))throw Error('Invalid statement');
  const session=binding.withSession('first-primary');
  const result=await session.batch(commands.map(({sql,params})=>{
    const prepared=session.prepare(sql);
    return params.length?prepared.bind(...params):prepared;
  }));
  if(!Array.isArray(result)||result.length!==commands.length||result.some(r=>r?.success!==true||!Array.isArray(r.results)))
    throw Error('Unknown batch outcome');
  return result.map(r=>r.results);
}
async function guarded(binding,target,ops){
  const [check,...rows]=await run(binding,[runningGuard(target),...ops]);
  if(check.length!==1||check[0].safe!==1)throw Error('Fixture guard unconfirmed');
  return rows;
}
function validNamed(results){
  const [device,layout,lease]=results;
  if(device.length!==1||layout.length!==1||lease.length!==1)return false;
  const actual=JSON.parse(device[0].data);
  return same(actual,FIXTURE.namedExpected.device)&&same(JSON.parse(layout[0].layout),FIXTURE.namedExpected.layout)&&
    layout[0].updated==='1234'&&typeof lease[0].lease_until==='string'&&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(lease[0].lease_until);
}
const fixed404=()=>new Response('Not found',{status:404,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex,nofollow'}});
export function createFixture(clock=Date.now){
  async function scheduled(controller,env){
    const targetRaw=env?.CAPABILITY_TARGET_MINUTE,at=clock();
    if(!validMinute(targetRaw)||controller?.scheduledTime!==Number(targetRaw)||!Number.isSafeInteger(at)||
       at<Number(targetRaw)||at-Number(targetRaw)>=60000)return;
    const target=Number(targetRaw),binding=env.CAPABILITY_DB;
    try{
      const [claimed]=await run(binding,[{...claim,params:[...claim.params,target]}]);
      if(claimed.length!==1||claimed[0].state!=='running')return;
    }catch{return;} // uncertain claim never replayed
    let rowsVerified=0,digest=null,rollback=false,named=false,cleanup=false;
    try{
      await guarded(binding,target,FIXTURE.commands);
      const rows=await guarded(binding,target,FIXTURE.reads);
      if(!same(rows,FIXTURE.expected))throw Error('Canonical rows differ');
      const actual=hex(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(rows))));
      if(actual!==FIXTURE.expectedDigest||rows.length!==18)throw Error('Canonical digest differs');
      rowsVerified=18;digest=actual;
      // Constraint failure must roll back the preceding good statement too.
      let rejected=false;
      try{await guarded(binding,target,[
        statement("UPDATE ytmr_devices_v1 SET data=?1 WHERE id=?2",'{"mutated":true}','fixture-20261225'),
        statement('UPDATE ytmr_phone_layout_v1 SET lease_until=?1 WHERE room=?2','2026-12-24T24:01:02.123456Z','fixture-20261225')
      ]);}catch(e){rejected=/CHECK constraint failed.*lease_until|SQLITE_CONSTRAINT_CHECK/i.test(String(e?.message||''));}
      if(!rejected||!same(await guarded(binding,target,FIXTURE.reads),FIXTURE.expected))throw Error('Rollback not verified');
      rollback=true;
      await guarded(binding,target,FIXTURE.namedWrite);
      if(!validNamed(await guarded(binding,target,FIXTURE.namedRead)))throw Error('Named readback differs');
      await guarded(binding,target,FIXTURE.namedRevoke);
      const [revoked,removed]=await guarded(binding,target,[
        statement('SELECT COUNT(*) AS n FROM ytmr_devices_v1 WHERE id=?1',FIXTURE.namedExpected.id),
        statement('SELECT COUNT(*) AS n FROM ytmr_phone_layout_v1 WHERE room=?1',FIXTURE.namedExpected.room)
      ]);
      if(revoked[0]?.n!==0||removed[0]?.n!==0)throw Error('Named revoke failed');
      named=true;
      await guarded(binding,target,FIXTURE.deleteRows);
      const [empty]=await guarded(binding,target,[statement(`SELECT CASE WHEN ${FIXTURE.emptyGuard} THEN 1 ELSE 0 END AS empty`)]);
      if(empty[0]?.empty!==1)throw Error('Cleanup not verified');
      cleanup=true;
    }catch{/* Retain failing synthetic rows for diagnosis. Never continue/retry. */}
    try{
      const completed=clock(),success=rowsVerified===18&&digest===FIXTURE.expectedDigest&&rollback&&named&&cleanup;
      if(!Number.isSafeInteger(completed)||completed<target||completed-target>120000)return;
      const [updated]=await run(binding,[statement(`UPDATE app_capability_marker SET
        state=?1,completed_at=?2,rows_verified=?3,digest=?4,rollback_verified=?5,named_verified=?6,cleanup_verified=?7
        WHERE id=1 AND purpose=?8 AND target_minute=?9 AND state='running' AND completed_at IS NULL AND ${guardSQL}
        RETURNING state`,success?'verified':'blocked',completed,rowsVerified,digest,rollback?1:0,named?1:0,cleanup?1:0,FIXTURE.purpose,target)]);
      if(updated.length!==1||updated[0].state!==(success?'verified':'blocked'))return;
      // Independent primary readback, no retry or extra side effect.
      await run(binding,[statement('SELECT state,completed_at FROM app_capability_marker WHERE id=1 AND target_minute=?1',target)]);
    }catch{/* unconfirmed state stays durable, never replays */}
  }
  return {fetch:fixed404,scheduled};
}
export default createFixture();
