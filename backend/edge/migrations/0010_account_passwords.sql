CREATE TABLE account_passwords (
  username TEXT PRIMARY KEY CHECK(username IN ('admin','viewer')),
  revision INTEGER NOT NULL DEFAULT 0,
  salt TEXT,
  verifier TEXT,
  changed_at INTEGER,
  CHECK ((revision=0 AND salt IS NULL AND verifier IS NULL) OR
         (revision>0 AND salt IS NOT NULL AND verifier IS NOT NULL))
);
INSERT INTO account_passwords(username) VALUES ('admin'),('viewer');
