-- Keep existing durations, availability, voucher mappings and stock settings.
INSERT INTO wifi_packages (id, name, duration_minutes, price_cents) VALUES
  ('30-minutes', '30 minutes', 30, 25),
  ('1-hour', '1 hour', 60, 35),
  ('1-day', '1 day', 1440, 50),
  ('2-days', '2 days', 2880, 100),
  ('5-days', '5 days', 7200, 200),
  ('1-week', '1 week', 10080, 300),
  ('2-weeks', '2 weeks', 20160, 500),
  ('3-weeks', '3 weeks', 30240, 700),
  ('1-month', '1 month', 43200, 1000)
ON CONFLICT (id) DO UPDATE SET price_cents = EXCLUDED.price_cents
WHERE wifi_packages.price_cents IS DISTINCT FROM EXCLUDED.price_cents;
