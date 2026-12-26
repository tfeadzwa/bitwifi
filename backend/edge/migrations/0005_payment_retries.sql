ALTER TABLE orders ADD COLUMN retry_of TEXT REFERENCES orders(id);
ALTER TABLE orders ADD COLUMN checkout_hash TEXT;
CREATE UNIQUE INDEX one_retry_per_attempt ON orders(retry_of) WHERE retry_of IS NOT NULL;
CREATE INDEX checkout_attempts ON orders(checkout_hash,created_at);
