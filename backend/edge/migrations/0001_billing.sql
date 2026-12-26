CREATE TABLE wifi_packages(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, duration_minutes INTEGER NOT NULL CHECK(duration_minutes>0),
 price_cents INTEGER NOT NULL CHECK(price_cents>0), currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 active INTEGER NOT NULL DEFAULT 1, visible INTEGER NOT NULL DEFAULT 1, low_stock INTEGER NOT NULL DEFAULT 5,
 reyee_group TEXT, revision INTEGER NOT NULL DEFAULT 1
);
INSERT INTO wifi_packages(id,name,duration_minutes,price_cents,active,visible) VALUES
 ('30-minutes','30 minutes',30,25,1,1),('1-hour','1 hour',60,35,1,1),
 ('2-hours','2 hours',120,150,1,0),('1-day','1 day',1440,50,1,1),
 ('2-days','2 days',2880,100,1,1),('5-days','5 days',7200,200,0,0),
 ('1-week','1 week',10080,300,1,1),('2-weeks','2 weeks',20160,500,1,1),
 ('3-weeks','3 weeks',30240,700,1,1),('1-month','1 month',43200,1000,1,1);

CREATE TABLE orders(
 id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK(source IN ('pilot','checkout')),
 token_hash TEXT NOT NULL UNIQUE, idempotency_key TEXT NOT NULL UNIQUE,
 phone_hash TEXT, last_four TEXT, phone_cipher TEXT,
 package_id TEXT NOT NULL REFERENCES wifi_packages(id), minutes INTEGER NOT NULL,
 amount_cents INTEGER NOT NULL CHECK(amount_cents>0), currency TEXT NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 group_id TEXT NOT NULL, user_group_id INTEGER NOT NULL, profile_id TEXT NOT NULL,
 provider_reference TEXT UNIQUE, provider_status TEXT, created_at INTEGER NOT NULL, paid_at INTEGER,
 state TEXT NOT NULL CHECK(state IN ('SUBMITTING','AWAITING_VERIFICATION','REVIEW_REQUIRED','FAILED','PAID')),
 voucher_status TEXT NOT NULL CHECK(voucher_status IN ('WAITING','QUEUED','SENDING','REVIEW','CANCELLED','ISSUED')),
 voucher_id TEXT UNIQUE, voucher_cipher TEXT, issued_at INTEGER,
 checks INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, due INTEGER, review_stage TEXT,
 CHECK(state!='PAID' OR (paid_at IS NOT NULL AND provider_reference IS NOT NULL AND provider_status IS 'SUCCESS')),
 CHECK(voucher_status NOT IN ('QUEUED','SENDING','ISSUED') OR state='PAID'),
 CHECK(voucher_status!='ISSUED' OR (voucher_id IS NOT NULL AND voucher_cipher IS NOT NULL))
);
CREATE INDEX orders_due ON orders(due) WHERE due IS NOT NULL;
CREATE INDEX orders_phone ON orders(phone_hash,created_at);
CREATE INDEX orders_recent ON orders(created_at);
CREATE UNIQUE INDEX one_pilot ON orders(source) WHERE source='pilot';
CREATE TABLE payment_events(id INTEGER PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),event TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE notifications(id INTEGER PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),kind TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'DISABLED',created_at INTEGER NOT NULL);
CREATE TABLE audit_log(id INTEGER PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,subject TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE admin_sessions(token_hash TEXT PRIMARY KEY,username TEXT NOT NULL,expires_at INTEGER NOT NULL);
CREATE INDEX expires ON admin_sessions(expires_at);
CREATE TABLE snapshots(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL,synced_at INTEGER NOT NULL);

CREATE TRIGGER orders_insert AFTER INSERT ON orders BEGIN
 INSERT INTO payment_events(order_id,event,created_at) VALUES(NEW.id,NEW.state,NEW.created_at);
END;
CREATE TRIGGER orders_update AFTER UPDATE ON orders
WHEN OLD.state<>NEW.state OR OLD.voucher_status<>NEW.voucher_status BEGIN
 INSERT INTO payment_events(order_id,event,created_at) VALUES(NEW.id,NEW.state||'/'||NEW.voucher_status,unixepoch()*1000);
 INSERT INTO notifications(order_id,kind,created_at) SELECT NEW.id,'PURCHASE',unixepoch()*1000
 WHERE NEW.voucher_status='ISSUED' AND OLD.voucher_status!='ISSUED';
END;
