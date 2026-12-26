CREATE TABLE recovery_unmatched_requests(
  phone_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(phone_hash,created_at)
);
CREATE INDEX unmatched_expiry ON recovery_unmatched_requests(created_at);
