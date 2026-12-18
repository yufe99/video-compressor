-- shipsite_events is the site's one event table (owner-accounts.md
-- "Events"): the Worker's POST /api/_site/events writes one row per reported
-- event, and Studio's data view and the QA run read it back.
--
-- The contract shape is exactly
--   id TEXT PRIMARY KEY, name TEXT, path TEXT, props TEXT (JSON text),
--   occurred_at TEXT (ISO-8601), sid TEXT
-- 0002 creates that shape on a fresh database. This migration guarantees it on
-- a database whose table was made by an older or different schema, and it
-- keeps every event that is already stored: the rows are copied into the
-- contract table first, and only the then-empty source table is dropped.
-- Extra columns of an old shape are not carried over (the contract has no room
-- for them); nothing else is thrown away.
--
-- The columns carry no NOT NULL here, so a row an older writer stored with a
-- NULL column still copies across. D1 applies a migration as one transaction:
-- if a statement fails (for example an old table that does not use these
-- column names at all) nothing is applied and no event is lost.
--
-- Applied once, add-only: no trigger, no automatic deletion, no scheduled
-- cleanup. Removing rows older than 90 days needs the owner's explicit
-- consent and never happens here.

-- A database that has not run 0002 yet gets the contract table here.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT,
  path TEXT,
  props TEXT,
  occurred_at TEXT,
  sid TEXT
);

-- The rebuild target, so the source table can still be read while it is
-- copied. It is renamed over shipsite_events once the copy is complete.
CREATE TABLE IF NOT EXISTS shipsite_events_contract_0003 (
  id TEXT PRIMARY KEY,
  name TEXT,
  path TEXT,
  props TEXT,
  occurred_at TEXT,
  sid TEXT
);

-- Every row already stored moves across with its id and its occurred_at.
INSERT OR IGNORE INTO shipsite_events_contract_0003 (id, name, path, props, occurred_at, sid)
  SELECT id, name, path, props, occurred_at, sid FROM shipsite_events;

-- The copy is complete; the emptied source table goes (its indexes with it).
DROP TABLE shipsite_events;
ALTER TABLE shipsite_events_contract_0003 RENAME TO shipsite_events;

-- The read paths 0002 indexes: occurred_at (funnels, cleanup) and name
-- (per-event counts). Recreated on the rebuilt table.
CREATE INDEX IF NOT EXISTS shipsite_events_occurred_at ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS shipsite_events_name ON shipsite_events (name);
