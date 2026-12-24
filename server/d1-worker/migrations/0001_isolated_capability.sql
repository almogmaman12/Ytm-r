-- Provision ONLY in a dedicated empty D1 capability database. Never apply
-- to ytmr application databases or ownership witness.
CREATE TABLE capability_marker (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  purpose TEXT NOT NULL CHECK (purpose = 'ytmr-d1-capability-v1')
);
INSERT INTO capability_marker VALUES (1,'ytmr-d1-capability-v1');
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
