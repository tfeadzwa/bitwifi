CREATE TABLE recovery_links(
  token_hash TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  expires_at INTEGER NOT NULL
);
CREATE INDEX recovery_links_expiry ON recovery_links(expires_at);
