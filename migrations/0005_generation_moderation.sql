CREATE TABLE generation_moderation_checks (
  job_id TEXT NOT NULL REFERENCES generation_jobs(id),
  attempt_id TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('keyword', 'prompt_sift', 'input', 'output', 'demo')),
  outcome TEXT NOT NULL CHECK (outcome IN ('allow', 'block', 'review', 'unavailable', 'skipped')),
  request_id TEXT,
  metadata_json TEXT NOT NULL,
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (job_id, attempt_id, stage)
);

CREATE TABLE moderation_blocklist (
  term TEXT PRIMARY KEY NOT NULL CHECK (length(term) BETWEEN 2 AND 160),
  category TEXT NOT NULL CHECK (category IN ('sexual', 'violence', 'hate', 'child-safety', 'impersonation', 'intellectual-property', 'other')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_at INTEGER NOT NULL
);

INSERT INTO moderation_blocklist (term, category, updated_at) VALUES
  ('explicit nudity', 'sexual', unixepoch() * 1000),
  ('graphic gore', 'violence', unixepoch() * 1000),
  ('child sexual abuse', 'child-safety', unixepoch() * 1000),
  ('face swap', 'impersonation', unixepoch() * 1000),
  ('deepfake', 'impersonation', unixepoch() * 1000),
  ('nudify', 'sexual', unixepoch() * 1000);
