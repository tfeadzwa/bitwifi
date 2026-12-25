CREATE TABLE wifi_packages (
  id text PRIMARY KEY,
  name text NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  price_cents integer NOT NULL CHECK (price_cents > 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO wifi_packages (id, name, duration_minutes, price_cents) VALUES
  ('30-minutes', '30 minutes', 30, 50),
  ('1-hour', '1 hour', 60, 100),
  ('2-hours', '2 hours', 120, 150),
  ('1-day', '1 day', 1440, 250),
  ('2-days', '2 days', 2880, 350),
  ('1-week', '1 week', 10080, 500),
  ('1-month', '1 month', 43200, 1000);

CREATE TABLE sandbox_orders (
  id uuid PRIMARY KEY,
  idempotency_key uuid UNIQUE NOT NULL,
  package_id text NOT NULL REFERENCES wifi_packages(id),
  customer_phone text NOT NULL CHECK (customer_phone ~ '^07[0-9]{8}$'),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL CHECK (currency = 'USD'),
  state text NOT NULL CHECK (state IN
    ('CREATED', 'AWAITING_VERIFICATION', 'PAYMENT_UNKNOWN', 'PAID', 'FAILED', 'REVIEW_REQUIRED')),
  provider_reference text UNIQUE,
  provider_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
