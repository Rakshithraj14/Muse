-- PLACEHOLDERS: the scan limits are not decided yet, and a plan without a price cannot be bought.
CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- AI scans per calendar month (UTC).
  scans_per_month INTEGER NOT NULL CHECK (scans_per_month >= 0),
  -- For one month, in paise. Null means not for sale.
  price_paise INTEGER CHECK (price_paise >= 100)
);

INSERT INTO plans (id, name, scans_per_month, price_paise) VALUES
  ('free', 'Free', 0, NULL),
  ('pro', 'Pro', 200, NULL),
  ('team', 'Team', 1000, NULL);

-- What the user has without paying: "free", or more if it was given to them, e.g. for the beta.
-- A running subscription comes first; see api/src/billing/entitlement.ts.
ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'team'));

-- One row per user who ever paid. Whether it is running follows from the times, so nothing
-- has to run when a period ends.
CREATE TABLE subscriptions (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  plan TEXT NOT NULL REFERENCES plans (id),
  period_end TEXT NOT NULL,
  cancel_at_end INTEGER NOT NULL DEFAULT 0,
  -- What follows this period. Only paid for if next_period_end is set.
  next_plan TEXT REFERENCES plans (id),
  next_period_end TEXT,
  -- The payment that was applied last.
  last_order_id TEXT,
  -- Changes on every write, so two writers cannot overwrite each other.
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

-- One month of a plan each. The id is Razorpay's order id.
CREATE TABLE payment_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  plan TEXT NOT NULL REFERENCES plans (id),
  amount_paise INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('created', 'paid')),
  payment_id TEXT,
  created_at TEXT NOT NULL,
  paid_at TEXT
);

CREATE INDEX payment_orders_user ON payment_orders (user_id);
