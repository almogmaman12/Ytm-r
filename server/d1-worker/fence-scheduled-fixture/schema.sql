CREATE TABLE IF NOT EXISTS "ytmr_ai_shares_v1" ("id" TEXT NOT NULL CHECK(typeof("id")='text'),"room" TEXT NOT NULL CHECK(typeof("room")='text'),"secret_hash" TEXT CHECK("secret_hash" IS NULL OR (typeof("secret_hash")='text')),"slot" INTEGER CHECK("slot" IS NULL OR (typeof("slot")='integer' AND "slot" BETWEEN -32768 AND 32767)),"config" TEXT NOT NULL CHECK(typeof("config")='text' AND json_valid("config")),"history" TEXT NOT NULL DEFAULT '[]' CHECK(typeof("history")='text' AND json_valid("history")),"synced" INTEGER CHECK("synced" IS NULL OR (typeof("synced")='integer')),"requests" INTEGER NOT NULL DEFAULT 0 CHECK(typeof("requests")='integer'),"bytes" INTEGER NOT NULL DEFAULT 0 CHECK(typeof("bytes")='integer'),"full_requests" INTEGER NOT NULL DEFAULT 0 CHECK(typeof("full_requests")='integer'),"change_requests" INTEGER NOT NULL DEFAULT 0 CHECK(typeof("change_requests")='integer'),"last_access" INTEGER CHECK("last_access" IS NULL OR (typeof("last_access")='integer')),"failures" INTEGER NOT NULL DEFAULT 0 CHECK(typeof("failures")='integer'),"streak" INTEGER NOT NULL DEFAULT 0 CHECK(typeof("streak")='integer' AND "streak" BETWEEN -2147483648 AND 2147483647),"saved_bytes" INTEGER NOT NULL DEFAULT 0 CHECK(typeof("saved_bytes")='integer'),PRIMARY KEY("id"),UNIQUE("secret_hash"),UNIQUE("room","slot"),CHECK("slot">=0 AND "slot"<10)) WITHOUT ROWID;CREATE INDEX IF NOT EXISTS "ytmr_ai_shares_room_v1" ON "ytmr_ai_shares_v1"("room");CREATE TABLE IF NOT EXISTS "ytmr_calendar_v1" ("room_key" TEXT NOT NULL CHECK(typeof("room_key")='text'),"at_ms" INTEGER NOT NULL CHECK(typeof("at_ms")='integer'),"data" TEXT NOT NULL CHECK(typeof("data")='text' AND json_valid("data")),PRIMARY KEY("room_key")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_companion_backup_v1" ("room" TEXT NOT NULL CHECK(typeof("room")='text'),"envelope" TEXT NOT NULL CHECK(typeof("envelope")='text'),"updated" INTEGER NOT NULL CHECK(typeof("updated")='integer'),PRIMARY KEY("room")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_connections_v1" ("id" TEXT NOT NULL CHECK(typeof("id")='text'),"scope" TEXT NOT NULL CHECK(typeof("scope")='text'),"at_ms" INTEGER NOT NULL CHECK(typeof("at_ms")='integer'),"kind" TEXT NOT NULL CHECK(typeof("kind")='text'),PRIMARY KEY("id")) WITHOUT ROWID;CREATE INDEX IF NOT EXISTS "ytmr_connections_scope_at" ON "ytmr_connections_v1"("scope","at_ms" DESC);CREATE TABLE IF NOT EXISTS "ytmr_device_activity_v1" ("id" TEXT NOT NULL CHECK(typeof("id")='text'),"room_key" TEXT NOT NULL CHECK(typeof("room_key")='text'),"at_ms" INTEGER NOT NULL CHECK(typeof("at_ms")='integer'),"data" TEXT NOT NULL CHECK(typeof("data")='text' AND json_valid("data")),PRIMARY KEY("id")) WITHOUT ROWID;CREATE INDEX IF NOT EXISTS "ytmr_activity_room_at_v1" ON "ytmr_device_activity_v1"("room_key","at_ms" DESC);CREATE TABLE IF NOT EXISTS "ytmr_devices_v1" ("id" TEXT NOT NULL CHECK(typeof("id")='text'),"data" TEXT NOT NULL CHECK(typeof("data")='text' AND json_valid("data")),PRIMARY KEY("id")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_listening_sessions_v1" ("room" TEXT NOT NULL CHECK(typeof("room")='text'),"id" TEXT NOT NULL CHECK(typeof("id")='text' AND length("id")=36 AND length(replace("id",'-',''))=32 AND replace("id",'-','') NOT GLOB '*[^0-9a-f]*' AND substr("id",9,1)='-' AND substr("id",14,1)='-' AND substr("id",19,1)='-' AND substr("id",24,1)='-'),"day" TEXT NOT NULL CHECK(typeof("day")='text' AND "day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("day",'+0 days') IS "day" AND substr("day",1,4)<>'0000'),"track" TEXT NOT NULL CHECK(typeof("track")='text'),"title" TEXT NOT NULL CHECK(typeof("title")='text'),"artist" TEXT NOT NULL CHECK(typeof("artist")='text'),"site" TEXT NOT NULL CHECK(typeof("site")='text'),"video_id" TEXT NOT NULL CHECK(typeof("video_id")='text'),"duration" INTEGER NOT NULL CHECK(typeof("duration")='integer' AND "duration" BETWEEN -2147483648 AND 2147483647),"started" INTEGER NOT NULL CHECK(typeof("started")='integer'),"ended" INTEGER NOT NULL CHECK(typeof("ended")='integer'),"listened" INTEGER NOT NULL CHECK(typeof("listened")='integer'),"plays" INTEGER NOT NULL CHECK(typeof("plays")='integer' AND "plays" BETWEEN -2147483648 AND 2147483647),"short" INTEGER NOT NULL CHECK(typeof("short")='integer' AND "short" BETWEEN -2147483648 AND 2147483647),"art" TEXT NOT NULL DEFAULT '' CHECK(typeof("art")='text'),PRIMARY KEY("room","id","day")) WITHOUT ROWID;CREATE INDEX IF NOT EXISTS "ytmr_listening_room_day_v1" ON "ytmr_listening_sessions_v1"("room","day" DESC,"started" DESC);CREATE TABLE IF NOT EXISTS "ytmr_listening_settings_v1" ("room" TEXT NOT NULL CHECK(typeof("room")='text'),"data" TEXT NOT NULL CHECK(typeof("data")='text' AND json_valid("data")),PRIMARY KEY("room")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_migrations_v1" ("name" TEXT NOT NULL CHECK(typeof("name")='text'),PRIMARY KEY("name")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_ops_events_v1" ("id" TEXT NOT NULL CHECK(typeof("id")='text'),"scope" TEXT NOT NULL CHECK(typeof("scope")='text'),"at_ms" INTEGER NOT NULL CHECK(typeof("at_ms")='integer'),"kind" TEXT NOT NULL CHECK(typeof("kind")='text'),PRIMARY KEY("id")) WITHOUT ROWID;CREATE INDEX IF NOT EXISTS "ytmr_ops_events_scope_at" ON "ytmr_ops_events_v1"("scope","at_ms" DESC);CREATE TABLE IF NOT EXISTS "ytmr_ops_latency_v1" ("id" TEXT NOT NULL CHECK(typeof("id")='text'),"scope" TEXT NOT NULL CHECK(typeof("scope")='text'),"at_ms" INTEGER NOT NULL CHECK(typeof("at_ms")='integer'),"role" TEXT NOT NULL CHECK(typeof("role")='text'),"ms" INTEGER NOT NULL CHECK(typeof("ms")='integer' AND "ms" BETWEEN -2147483648 AND 2147483647),PRIMARY KEY("id")) WITHOUT ROWID;CREATE INDEX IF NOT EXISTS "ytmr_ops_latency_scope_at" ON "ytmr_ops_latency_v1"("scope","at_ms" DESC);CREATE TABLE IF NOT EXISTS "ytmr_ops_metrics_v1" ("boot" TEXT NOT NULL CHECK(typeof("boot")='text'),"day" TEXT NOT NULL CHECK(typeof("day")='text'),"name" TEXT NOT NULL CHECK(typeof("name")='text'),"calls" INTEGER NOT NULL CHECK(typeof("calls")='integer'),"errors" INTEGER NOT NULL CHECK(typeof("errors")='integer'),"ms" INTEGER NOT NULL CHECK(typeof("ms")='integer'),PRIMARY KEY("boot","day","name")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_ops_prefs_v1" ("scope" TEXT NOT NULL CHECK(typeof("scope")='text'),"data" TEXT NOT NULL CHECK(typeof("data")='text' AND json_valid("data")),PRIMARY KEY("scope")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_phone_layout_v1" ("room" TEXT NOT NULL CHECK(typeof("room")='text'),"layout" TEXT NOT NULL CHECK(typeof("layout")='text' AND json_valid("layout")),"updated" INTEGER NOT NULL CHECK(typeof("updated")='integer'),"lease_until" TEXT CHECK("lease_until" IS NULL OR (typeof("lease_until")='text' AND date(substr("lease_until",1,10),'+0 days') IS substr("lease_until",1,10) AND substr("lease_until",1,4)<>'0000' AND length("lease_until")=27 AND substr("lease_until",11,9) GLOB 'T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]' AND substr("lease_until",20) GLOB '.[0-9][0-9][0-9][0-9][0-9][0-9]Z' AND substr("lease_until",12,2)<='23')),PRIMARY KEY("room")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_private_config_v1" ("name" TEXT NOT NULL CHECK(typeof("name")='text'),"data" TEXT NOT NULL CHECK(typeof("data")='text' AND json_valid("data")),PRIMARY KEY("name")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_push_v1" ("endpoint" TEXT NOT NULL CHECK(typeof("endpoint")='text'),"room_key" TEXT NOT NULL CHECK(typeof("room_key")='text'),"key_id" TEXT NOT NULL CHECK(typeof("key_id")='text'),"sent" TEXT NOT NULL DEFAULT '{}' CHECK(typeof("sent")='text' AND json_valid("sent")),"push_keys" TEXT CHECK("push_keys" IS NULL OR (typeof("push_keys")='text' AND json_valid("push_keys"))),PRIMARY KEY("endpoint")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_relay_sessions_v1" ("id" TEXT NOT NULL CHECK(typeof("id")='text'),"started_ms" INTEGER NOT NULL CHECK(typeof("started_ms")='integer'),"observed_ms" INTEGER NOT NULL CHECK(typeof("observed_ms")='integer'),"ended_ms" INTEGER CHECK("ended_ms" IS NULL OR (typeof("ended_ms")='integer')),PRIMARY KEY("id")) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS "ytmr_usage_v1" ("boot" TEXT NOT NULL CHECK(typeof("boot")='text'),"day" TEXT NOT NULL CHECK(typeof("day")='text'),"calls" INTEGER NOT NULL CHECK(typeof("calls")='integer'),"errors" INTEGER NOT NULL CHECK(typeof("errors")='integer'),"ms" INTEGER NOT NULL CHECK(typeof("ms")='integer'),PRIMARY KEY("boot","day")) WITHOUT ROWID;CREATE TABLE ytmr_portable_writer_guard_v1 (
      id INTEGER PRIMARY KEY CHECK(id=1),
      epoch INTEGER NOT NULL CHECK(typeof(epoch)='integer' AND epoch>=0),
      phase TEXT NOT NULL CHECK(phase IN ('standby','active','frozen')),
      revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=0),
      digest TEXT NOT NULL CHECK(length(digest) IN (0,64)));CREATE TABLE ytmr_portable_writer_ticket_v1 (
      id INTEGER PRIMARY KEY CHECK(id=1),
      epoch INTEGER NOT NULL CHECK(typeof(epoch)='integer' AND epoch>0),
      nonce TEXT NOT NULL CHECK(length(nonce)=64));INSERT INTO ytmr_portable_writer_guard_v1(id,epoch,phase,revision,digest) VALUES (1,0,'standby',0,'');CREATE TRIGGER "fence_ytmr_ai_shares_v1_insert" BEFORE INSERT ON "ytmr_ai_shares_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ai_shares_v1_update" BEFORE UPDATE ON "ytmr_ai_shares_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ai_shares_v1_delete" BEFORE DELETE ON "ytmr_ai_shares_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_calendar_v1_insert" BEFORE INSERT ON "ytmr_calendar_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_calendar_v1_update" BEFORE UPDATE ON "ytmr_calendar_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_calendar_v1_delete" BEFORE DELETE ON "ytmr_calendar_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_companion_backup_v1_insert" BEFORE INSERT ON "ytmr_companion_backup_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_companion_backup_v1_update" BEFORE UPDATE ON "ytmr_companion_backup_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_companion_backup_v1_delete" BEFORE DELETE ON "ytmr_companion_backup_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_connections_v1_insert" BEFORE INSERT ON "ytmr_connections_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_connections_v1_update" BEFORE UPDATE ON "ytmr_connections_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_connections_v1_delete" BEFORE DELETE ON "ytmr_connections_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_device_activity_v1_insert" BEFORE INSERT ON "ytmr_device_activity_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_device_activity_v1_update" BEFORE UPDATE ON "ytmr_device_activity_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_device_activity_v1_delete" BEFORE DELETE ON "ytmr_device_activity_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_devices_v1_insert" BEFORE INSERT ON "ytmr_devices_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_devices_v1_update" BEFORE UPDATE ON "ytmr_devices_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_devices_v1_delete" BEFORE DELETE ON "ytmr_devices_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_listening_sessions_v1_insert" BEFORE INSERT ON "ytmr_listening_sessions_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_listening_sessions_v1_update" BEFORE UPDATE ON "ytmr_listening_sessions_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_listening_sessions_v1_delete" BEFORE DELETE ON "ytmr_listening_sessions_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_listening_settings_v1_insert" BEFORE INSERT ON "ytmr_listening_settings_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_listening_settings_v1_update" BEFORE UPDATE ON "ytmr_listening_settings_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_listening_settings_v1_delete" BEFORE DELETE ON "ytmr_listening_settings_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_migrations_v1_insert" BEFORE INSERT ON "ytmr_migrations_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_migrations_v1_update" BEFORE UPDATE ON "ytmr_migrations_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_migrations_v1_delete" BEFORE DELETE ON "ytmr_migrations_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_events_v1_insert" BEFORE INSERT ON "ytmr_ops_events_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_events_v1_update" BEFORE UPDATE ON "ytmr_ops_events_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_events_v1_delete" BEFORE DELETE ON "ytmr_ops_events_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_latency_v1_insert" BEFORE INSERT ON "ytmr_ops_latency_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_latency_v1_update" BEFORE UPDATE ON "ytmr_ops_latency_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_latency_v1_delete" BEFORE DELETE ON "ytmr_ops_latency_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_metrics_v1_insert" BEFORE INSERT ON "ytmr_ops_metrics_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_metrics_v1_update" BEFORE UPDATE ON "ytmr_ops_metrics_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_metrics_v1_delete" BEFORE DELETE ON "ytmr_ops_metrics_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_prefs_v1_insert" BEFORE INSERT ON "ytmr_ops_prefs_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_prefs_v1_update" BEFORE UPDATE ON "ytmr_ops_prefs_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_ops_prefs_v1_delete" BEFORE DELETE ON "ytmr_ops_prefs_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_phone_layout_v1_insert" BEFORE INSERT ON "ytmr_phone_layout_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_phone_layout_v1_update" BEFORE UPDATE ON "ytmr_phone_layout_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_phone_layout_v1_delete" BEFORE DELETE ON "ytmr_phone_layout_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_private_config_v1_insert" BEFORE INSERT ON "ytmr_private_config_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_private_config_v1_update" BEFORE UPDATE ON "ytmr_private_config_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_private_config_v1_delete" BEFORE DELETE ON "ytmr_private_config_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_push_v1_insert" BEFORE INSERT ON "ytmr_push_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_push_v1_update" BEFORE UPDATE ON "ytmr_push_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_push_v1_delete" BEFORE DELETE ON "ytmr_push_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_relay_sessions_v1_insert" BEFORE INSERT ON "ytmr_relay_sessions_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_relay_sessions_v1_update" BEFORE UPDATE ON "ytmr_relay_sessions_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_relay_sessions_v1_delete" BEFORE DELETE ON "ytmr_relay_sessions_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_usage_v1_insert" BEFORE INSERT ON "ytmr_usage_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_usage_v1_update" BEFORE UPDATE ON "ytmr_usage_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TRIGGER "fence_ytmr_usage_v1_delete" BEFORE DELETE ON "ytmr_usage_v1"
      BEGIN
        SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ytmr_portable_writer_guard_v1 g JOIN ytmr_portable_writer_ticket_v1 t
          ON t.id=1 AND t.epoch=g.epoch WHERE g.id=1 AND g.phase='active')
        THEN RAISE(ABORT,'portable writer fenced') END;
      END;CREATE TABLE portable_election_fixture_receipt (
  id INTEGER PRIMARY KEY CHECK(id=1),
  epoch INTEGER NOT NULL CHECK(typeof(epoch)='integer' AND epoch>0),
  transfer_id TEXT NOT NULL CHECK(length(transfer_id)=64),
  from_provider TEXT NOT NULL,
  checkpoint_digest TEXT NOT NULL CHECK(length(checkpoint_digest)=64),
  revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=0));CREATE TABLE fence_capability_marker (  id INTEGER PRIMARY KEY CHECK(id=1),  purpose TEXT NOT NULL CHECK(purpose='ytmr-d1-fence-capability-v1'),  database_id TEXT NOT NULL CHECK(length(database_id)=36),  target_minute INTEGER NOT NULL CHECK(target_minute>0 AND target_minute%60000=0),  state TEXT NOT NULL CHECK(state IN ('pending','running','verified','blocked')),  completed_at INTEGER CHECK(completed_at IS NULL OR completed_at>=target_minute),  winner TEXT CHECK(winner IS NULL OR winner IN ('a','b')),  digest TEXT CHECK(digest IS NULL OR length(digest)=64),  activation_verified INTEGER NOT NULL DEFAULT 0 CHECK(activation_verified IN (0,1)),  write_verified INTEGER NOT NULL DEFAULT 0 CHECK(write_verified IN (0,1)),  direct_verified INTEGER NOT NULL DEFAULT 0 CHECK(direct_verified IN (0,1)),  rollback_verified INTEGER NOT NULL DEFAULT 0 CHECK(rollback_verified IN (0,1)),  stale_verified INTEGER NOT NULL DEFAULT 0 CHECK(stale_verified IN (0,1)),  freeze_verified INTEGER NOT NULL DEFAULT 0 CHECK(freeze_verified IN (0,1)),  cleanup_verified INTEGER NOT NULL DEFAULT 0 CHECK(cleanup_verified IN (0,1)));UPDATE ytmr_portable_writer_guard_v1 SET epoch=CAST('9007199254740992' AS INTEGER),digest='5f2bb1e8b56d85d656c9fffeb35f3fbd2d2068d22acc356689a85b20ae590246' WHERE id=1;
