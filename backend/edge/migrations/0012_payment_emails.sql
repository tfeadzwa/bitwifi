CREATE TABLE payment_emails(
  order_id TEXT NOT NULL REFERENCES orders(id),
  kind TEXT NOT NULL CHECK(kind IN ('PAID','FAILED','ISSUANCE_REVIEW')),
  created_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'QUEUED' CHECK(state IN ('QUEUED','SENDING','ACCEPTED','REVIEW','SKIPPED')),
  due INTEGER, started_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
  message_id TEXT, diagnostic TEXT,
  PRIMARY KEY(order_id,kind)
);
CREATE INDEX payment_emails_due ON payment_emails(due) WHERE state='QUEUED';
CREATE INDEX payment_emails_sending ON payment_emails(started_at) WHERE state='SENDING';
CREATE TRIGGER payment_email_outcome AFTER UPDATE OF state ON orders
WHEN NEW.source='checkout' AND OLD.state<>NEW.state AND NEW.state IN ('PAID','FAILED')
BEGIN
  INSERT INTO payment_emails(order_id,kind,created_at,due)
  VALUES(NEW.id,NEW.state,COALESCE(NEW.paid_at,unixepoch()*1000),unixepoch()*1000)
  ON CONFLICT(order_id,kind) DO NOTHING;
END;
CREATE TRIGGER payment_email_review AFTER UPDATE OF voucher_status ON orders
WHEN NEW.source='checkout' AND NEW.state='PAID' AND OLD.voucher_status<>'REVIEW' AND NEW.voucher_status='REVIEW'
BEGIN
  INSERT INTO payment_emails(order_id,kind,created_at,due)
  VALUES(NEW.id,'ISSUANCE_REVIEW',unixepoch()*1000,unixepoch()*1000)
  ON CONFLICT(order_id,kind) DO NOTHING;
END;
