ALTER TABLE orders ADD COLUMN recovery_state TEXT;
ALTER TABLE orders ADD COLUMN recovery_expiry INTEGER;
ALTER TABLE notifications ADD COLUMN recovery_source TEXT;
