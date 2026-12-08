CREATE TABLE studio_google_accounts (
  subject TEXT PRIMARY KEY NOT NULL,
  wallet_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

ALTER TABLE studio_sessions ADD COLUMN wallet_id TEXT REFERENCES studio_google_accounts(wallet_id);

CREATE INDEX studio_verified_email ON studio_sessions(email)
  WHERE verified = 1 AND wallet_id IS NULL;

CREATE TABLE studio_google_challenges (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES studio_sessions(id) ON DELETE CASCADE,
  session_token_hash TEXT NOT NULL,
  state_hash TEXT NOT NULL UNIQUE,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX studio_google_challenge_expiry ON studio_google_challenges(expires_at);
