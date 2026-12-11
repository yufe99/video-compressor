-- Visit and key-action events (owner-accounts.md "Events"): the Worker's
-- /api/_site/events route writes one row per reported event. Compressed video
-- never reaches the site (it is encoded in the visitor's browser), so this
-- table holds only the measurement the site reports about its own visits.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  sid TEXT
);

CREATE INDEX IF NOT EXISTS shipsite_events_occurred_at ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS shipsite_events_name ON shipsite_events (name);
