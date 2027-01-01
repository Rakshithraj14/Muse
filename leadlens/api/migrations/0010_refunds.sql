-- Processed refunds as Razorpay reports them. The payment may be unknown, or not reported yet,
-- so there is no reference to an order.
CREATE TABLE refunds (
  -- Razorpay's refund id: the same refund is reported several times.
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX refunds_payment ON refunds (payment_id);

-- When the month this order bought ends. Every payment or refund that moves the month moves this too.
-- A refund after that takes nothing away.
ALTER TABLE payment_orders ADD COLUMN month_end TEXT;
-- For orders paid before this migration the value below is only an APPROXIMATION: a month from the payment. It is
-- wrong for early renewals and for months that an upgrade moved, so do not trust it to settle a refund of
-- such an order; work out its real month by hand first. When this was written, production had no paid
-- orders (checkout was never on, plans were granted by hand), so no real order gets this value there.
UPDATE payment_orders SET month_end = strftime('%Y-%m-%dT%H:%M:%fZ', paid_at, '+1 month') WHERE status = 'paid';
-- Set once refunds reach the whole amount and the month was taken back.
ALTER TABLE payment_orders ADD COLUMN refunded_at TEXT;

CREATE INDEX payment_orders_payment ON payment_orders (payment_id);
