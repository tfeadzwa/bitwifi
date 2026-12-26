import { deliver } from '../services/sms.js';

export async function sweep(db) {
  await db.query(`WITH stalled AS (
    UPDATE ruijie_issuance SET state='REVIEW',updated_at=now()
    WHERE state='SENDING' AND updated_at<now()-interval '3 minutes' RETURNING order_id)
    INSERT INTO payment_events(order_id,event) SELECT order_id,'VOUCHER_REVIEW' FROM stalled`);
  await db.query("UPDATE notifications SET state='REVIEW' WHERE state='SENDING' AND due<=now()");
  await db.query(
    "UPDATE orders SET state='REVIEW_REQUIRED' WHERE state IN ('SUBMITTING','PAYMENT_UNKNOWN') AND reserved_until<=now()",
  );
  await db.query('DELETE FROM admin_sessions WHERE expires_at<=now()');
  await db.query(
    "UPDATE ruijie_issuance r SET state='REVIEW',updated_at=now() FROM orders o WHERE o.id=r.order_id AND o.state='REVIEW_REQUIRED' AND r.state='WAITING'",
  );
}
export function startWorkers(db, checkout, sender) {
  const workers = [];
  function schedule(work, interval) {
    let running;
    const timer = setInterval(() => {
      if (!running)
        running = work()
          .catch(() => console.error('Background operation failed'))
          .finally(() => {
            running = null;
          });
    }, interval);
    workers.push(() => {
      clearInterval(timer);
      return running;
    });
  }
  schedule(() => checkout.reconcile(), 1000);
  if (checkout.issuer) schedule(() => checkout.fulfill(), 1000);
  schedule(() => deliver(db, sender, checkout.mode), 1000);
  schedule(() => sweep(db), 60000);
  return () => Promise.all(workers.map((stop) => stop()));
}
