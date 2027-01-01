-- Payments captured for an order that was paid already, e.g. when somebody pays twice. They buy nothing and
-- should normally be refunded by hand, but while one is kept, a refund of the other must not end the plan.
-- payment_orders.payment_id names the payment an order relies on. When that one is refunded and another
-- takes its place, it is saved here too, so this may hold every payment of an order that has several.
-- Nothing to fill in: when this was written, production had no paid orders (checkout was never on). Extra
-- payments from before this migration were only logged.
CREATE TABLE extra_payments (
  -- Razorpay's payment id: the same payment is reported several times.
  payment_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES payment_orders (id) ON DELETE CASCADE,
  -- As charged. If this is not the price of the order, the payment is only kept for review.
  amount_paise INTEGER NOT NULL,
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX extra_payments_order ON extra_payments (order_id);
