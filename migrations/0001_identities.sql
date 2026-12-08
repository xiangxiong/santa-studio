CREATE TABLE IF NOT EXISTS studio_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT,
  verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS studio_otp_challenges (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL REFERENCES studio_sessions(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  code_hash TEXT,
  live INTEGER NOT NULL CHECK (live IN (0, 1)),
  state TEXT NOT NULL CHECK (state IN ('sending', 'ready', 'used', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  resend_at INTEGER NOT NULL,
  consumed_by TEXT
);

CREATE INDEX IF NOT EXISTS studio_otp_session ON studio_otp_challenges (session_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS studio_otp_email ON studio_otp_challenges (email, resend_at) WHERE live = 1;
CREATE INDEX IF NOT EXISTS studio_otp_expiry ON studio_otp_challenges (expires_at);
