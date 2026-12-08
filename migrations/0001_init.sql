-- Video Compressor's own tables. Contact messages and sign-in sessions are
-- the only things the Worker stores; compressed video never reaches the
-- site (it is encoded in the visitor's browser, T5/P8).
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  submitted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shipsite_auth_sessions (
  sid TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  expires_at INTEGER NOT NULL
);
