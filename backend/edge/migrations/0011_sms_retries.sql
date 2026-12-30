ALTER TABLE notifications ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notifications ADD COLUMN retry_at INTEGER;
ALTER TABLE notifications ADD COLUMN attempt_log TEXT NOT NULL DEFAULT '[]';
CREATE INDEX retry_sms ON notifications(retry_at) WHERE state='RETRY';
