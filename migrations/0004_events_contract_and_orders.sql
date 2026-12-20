-- The event store and the order record the paid funnel reads (owner-accounts.md
-- "Events" and "The selling funnel"). This migration runs after 0002 and 0003
-- and is safe to replay: on a clean local database, on a database that already
-- stores events, and on a database where 0004 itself already ran. Every
-- statement is CREATE ... IF NOT EXISTS and no statement depends on an earlier
-- one having changed a row, so a second execution changes nothing and errors
-- nothing.
--
-- SQLite (and D1) has no `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, so this
-- file deliberately contains no ALTER TABLE: a bare ADD COLUMN would fail on
-- the second run and abort the whole migration. The events table's columns are
-- asserted by the CREATE below instead, and 0003 already rebuilds an older
-- table into the same shape while keeping its rows.
--
-- Add-only: no trigger, no automatic deletion, no scheduled cleanup. Removing
-- rows older than 90 days needs the owner's explicit consent and never happens
-- here.

-- shipsite_events, exactly the contract shape the Worker's POST
-- /api/_site/events writes (worker.mjs handleSiteEvents) and Studio's data view
-- and the QA run read back:
--   id           "evt_" and 16 lowercase hex characters (PRIMARY KEY); the
--                Worker's own server-only rows use "evs_"
--   name         ^[a-z][a-z0-9_]{1,39}$ (page_view, task_start, task_complete,
--                task_error, export, paywall_shown, cta_click, tool_job and the
--                server-only checkout_started / purchase / refund / paid_task)
--   path         the page's path, never an address, a query string or a fragment
--   props        JSON text of a few short scalars (probe, retry, funnel tags,
--                site_version_id, plan_id, offer_id, moment); never what the
--                visitor typed or uploaded, never an address or an identifier
--   occurred_at  the Worker's ISO-8601 time, not the page's clock
--   sid          the visit's id, only in the "session" mode after consent,
--                empty otherwise
-- A database that has run 0002/0003 already has this table and keeps every
-- row; this statement is then a no-op.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  sid TEXT
);

-- The read paths: occurred_at (funnels over a window, the separate cleanup),
-- name (per-event counts), and both together (one funnel step per day).
CREATE INDEX IF NOT EXISTS shipsite_events_occurred_at ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS shipsite_events_name ON shipsite_events (name);
CREATE INDEX IF NOT EXISTS shipsite_events_name_occurred_at ON shipsite_events (name, occurred_at);
-- Only "session" mode after consent stores a sid; grouping one visit's steps
-- stays cheap, and rows with no visit (aggregate mode) are not indexed.
CREATE INDEX IF NOT EXISTS shipsite_events_sid ON shipsite_events (sid) WHERE sid IS NOT NULL;

-- shipsite_orders: one row per checkout the site started and the payment the
-- provider confirmed for it, so a paid funnel step has an order to point at and
-- the payment webhook stays idempotent. A test-mode checkout and a real one
-- live in the same table and differ by `test` (1 for a test payment), never by
-- a second table: the offline test order walks the same path as a real one.
--   id            the site's order id ("ord_..."), one per checkout
--   provider      "stripe" or "waffo", the Worker's own value
--   provider_ref  the provider's opaque checkout id, hashed on the server
--                 (unpadded base64url SHA-256, <= 80 characters); never a raw
--                 checkout id, a checkout URL, a secret or a browser-supplied
--                 order reference
--   plan          the tier the order buys ("pro", "pro-annual")
--   amount        what the buyer pays for this order, in `currency`, as a
--                 number (after any offer); compared with the page's price
--   currency      "USD"
--   status        pending | paid | credited,` | refunded | failed
--                 ("credited" means the plan was actually granted, so a
--                 retried webhook finds the order already credited and does
--                 not grant it twice; "refunded" is set from the provider's
--                 verified refund report)
--   test          1 for a test-mode order (the offline test single, Waffo's
--                 test store) and 0 for a real payment, so Shipsite's revenue
--                 reads real orders and its checks read test ones: a test order
--                 never counts as revenue and a real one never hides in test
--                 data
--   metadata      JSON text of the sanitized attribution the checkout route
--                 keeps (offer, variant, moment, ref, sid, landing) plus the
--                 order's environment; never a checkout URL, a raw provider
--                 id, a secret or personal data
--   created_at    the Worker's ISO time the order was opened
--   updated_at    the last status change; paid_at / refunded_at when they
--                 happened, NULL before
CREATE TABLE IF NOT EXISTS shipsite_orders (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_ref TEXT,
  plan TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'pending',
  test INTEGER NOT NULL DEFAULT 0 CHECK (test IN (0, 1)),
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT,
  paid_at TEXT,
  refunded_at TEXT
);

-- One order per provider checkout: a duplicate webhook, a retried callback or
-- a replayed test walks find the row already there instead of inserting a
-- second paid order. The index is partial so an order opened before the
-- provider answered (no provider_ref yet) still inserts.
CREATE UNIQUE INDEX IF NOT EXISTS shipsite_orders_provider_ref ON shipsite_orders (provider, provider_ref) WHERE provider_ref IS NOT NULL;

-- The paid funnel's read paths: orders over a window, per plan, and the
-- owner's revenue separated from test orders.
CREATE INDEX IF NOT EXISTS shipsite_orders_created_at ON shipsite_orders (created_at);
CREATE INDEX IF NOT EXISTS shipsite_orders_plan_created_at ON shipsite_orders (plan, created_at);
CREATE INDEX IF NOT EXISTS shipsite_orders_test_created_at ON shipsite_orders (test, created_at);
CREATE INDEX IF NOT EXISTS shipsite_orders_status ON shipsite_orders (status);
