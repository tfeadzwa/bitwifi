-- An operator can release specific past recovery attempts without rewriting SMS history.
CREATE TABLE recovery_quota_resets (
  notification_id INTEGER PRIMARY KEY REFERENCES notifications(id),
  reset_at INTEGER NOT NULL
);
