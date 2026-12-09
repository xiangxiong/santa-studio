ALTER TABLE checkout_orders RENAME TO checkout_orders_previous;

CREATE TABLE checkout_orders (
  id TEXT PRIMARY KEY,
  wallet_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  pack_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('generic', 'waffo-test', 'waffo-live', 'demo')),
  product_id TEXT,
  provider_order_id TEXT,
  currency TEXT NOT NULL CHECK (currency = 'USD'),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  credit_kind TEXT NOT NULL CHECK (credit_kind IN ('image', 'video', 'video-hd')),
  credit_count INTEGER NOT NULL CHECK (credit_count > 0),
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  checkout_url TEXT,
  checkout_expires_at INTEGER,
  lease_token TEXT,
  lease_until INTEGER,
  store_id TEXT,
  UNIQUE (wallet_id, provider, request_id),
  UNIQUE (provider, provider_order_id)
);

INSERT INTO checkout_orders (
  id, wallet_id, request_id, pack_id, provider, product_id, provider_order_id,
  currency, amount_cents, credit_kind, credit_count, created_at, paid_at,
  checkout_url, checkout_expires_at, lease_token, lease_until
)
SELECT id, wallet_id, request_id, pack_id, provider, product_id, provider_order_id,
  currency, amount_cents, credit_kind, credit_count, created_at, paid_at,
  checkout_url, checkout_expires_at, lease_token, lease_until
FROM checkout_orders_previous;

DROP TABLE checkout_orders_previous;
