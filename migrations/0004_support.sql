CREATE TABLE support_cases (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  topic TEXT NOT NULL CHECK (topic IN ('support', 'billing', 'report', 'appeal')),
  category TEXT CHECK (category IN ('sexual', 'violence', 'hate', 'child-safety', 'impersonation', 'intellectual-property', 'other')),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 10 AND 2000),
  email TEXT,
  email_hash TEXT,
  address_hash TEXT,
  session_id TEXT NOT NULL,
  wallet_id TEXT NOT NULL,
  result_ref TEXT,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'in_review', 'resolved')),
  operator_reply TEXT CHECK (length(operator_reply) <= 3000),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((topic = 'report') = (category IS NOT NULL))
);

CREATE INDEX support_queue ON support_cases(status, created_at);
CREATE INDEX support_session_rate ON support_cases(session_id, created_at);
CREATE INDEX support_email_rate ON support_cases(email_hash, created_at) WHERE email_hash IS NOT NULL;
CREATE INDEX support_address_rate ON support_cases(address_hash, created_at) WHERE address_hash IS NOT NULL;
CREATE INDEX support_result ON support_cases(result_ref) WHERE result_ref IS NOT NULL;

CREATE TABLE moderation_restrictions (
  wallet_id TEXT PRIMARY KEY NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('restricted', 'suspended', 'terminated')),
  reason TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE moderation_removals (
  job_id TEXT PRIMARY KEY NOT NULL,
  reason TEXT NOT NULL,
  removed_at INTEGER NOT NULL
);
