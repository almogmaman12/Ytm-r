-- Alternative migration ONLY for a newly verified empty synthetic D1 DB.
-- No target minute is embedded or committed. Provisioner must separately
-- INSERT the single marker with the exact authorized UTC epoch-ms minute:
-- INSERT INTO capability_marker(id,purpose,target_minute,state) VALUES (1,'ytmr-d1-capability-v1',?1,'pending');
CREATE TABLE capability_marker (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  purpose TEXT NOT NULL CHECK (purpose = 'ytmr-d1-capability-v1'),
  target_minute INTEGER NOT NULL CHECK (target_minute > 0 AND target_minute % 60000 = 0),
  state TEXT NOT NULL CHECK (state IN ('pending','running','verified','blocked')),
  completed_at INTEGER CHECK (completed_at IS NULL OR completed_at >= target_minute)
);
CREATE TABLE capability_requests (
  nonce TEXT PRIMARY KEY CHECK (length(nonce) = 64),
  accepted INTEGER NOT NULL
);
CREATE INDEX capability_requests_accepted ON capability_requests(accepted);
CREATE TABLE capability_probe (
  id TEXT PRIMARY KEY,
  value INTEGER NOT NULL CHECK (value = 1),
  created INTEGER NOT NULL
);
CREATE INDEX capability_probe_created ON capability_probe(created);
