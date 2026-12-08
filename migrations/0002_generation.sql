CREATE TABLE credits (
  id TEXT PRIMARY KEY NOT NULL,
  wallet_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('live', 'test', 'demo')),
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'video-hd')),
  remaining INTEGER NOT NULL CHECK (remaining >= 0),
  expires_at INTEGER NOT NULL
);

CREATE INDEX credits_available ON credits(wallet_id, kind, source, expires_at)
  WHERE remaining > 0;

CREATE TABLE generation_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  wallet_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('running', 'succeeded', 'failed')),
  reservation TEXT NOT NULL CHECK (reservation IN ('credit', 'trial', 'preview')),
  credit_id TEXT REFERENCES credits(id),
  lease_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  result_json TEXT,
  CHECK ((reservation = 'credit') = (credit_id IS NOT NULL)),
  UNIQUE (wallet_id, request_id)
);

CREATE UNIQUE INDEX generation_one_trial ON generation_jobs(wallet_id)
  WHERE reservation = 'trial' AND state IN ('running', 'succeeded');

CREATE INDEX generation_expiration ON generation_jobs(wallet_id, expires_at)
  WHERE state = 'running';

CREATE TRIGGER generation_reserve_new AFTER INSERT ON generation_jobs
WHEN NEW.state = 'running' AND NEW.reservation = 'credit'
BEGIN
  UPDATE credits SET remaining = remaining - 1
    WHERE id = NEW.credit_id AND wallet_id = NEW.wallet_id AND remaining > 0;
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'Credit could not be reserved') END;
END;

CREATE TRIGGER generation_reserve_retry AFTER UPDATE OF state ON generation_jobs
WHEN OLD.state = 'failed' AND NEW.state = 'running' AND NEW.reservation = 'credit'
BEGIN
  UPDATE credits SET remaining = remaining - 1
    WHERE id = NEW.credit_id AND wallet_id = NEW.wallet_id AND remaining > 0;
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'Credit could not be reserved') END;
END;

CREATE TRIGGER generation_restore_credit AFTER UPDATE OF state ON generation_jobs
WHEN OLD.state = 'running' AND NEW.state = 'failed' AND OLD.reservation = 'credit'
BEGIN
  UPDATE credits SET remaining = remaining + 1
    WHERE id = OLD.credit_id AND wallet_id = OLD.wallet_id;
END;
