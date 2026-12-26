ALTER TABLE orders ADD COLUMN sms_requested INTEGER NOT NULL DEFAULT 0 CHECK(sms_requested IN (0,1));
ALTER TABLE notifications ADD COLUMN reference TEXT;
ALTER TABLE notifications ADD COLUMN provider_status TEXT;
ALTER TABLE notifications ADD COLUMN started_at INTEGER;
CREATE UNIQUE INDEX purchase_sms ON notifications(order_id) WHERE kind='PURCHASE';
CREATE INDEX pending_sms ON notifications(state,created_at) WHERE state IN ('QUEUED','SENDING');
CREATE TRIGGER queue_checkout_sms AFTER INSERT ON notifications
WHEN NEW.kind='PURCHASE' AND EXISTS (
 SELECT 1 FROM orders WHERE id=NEW.order_id AND source='checkout' AND sms_requested=1
 AND state='PAID' AND voucher_status='ISSUED' AND phone_cipher IS NOT NULL
) BEGIN
 UPDATE notifications SET state='QUEUED' WHERE id=NEW.id;
END;
