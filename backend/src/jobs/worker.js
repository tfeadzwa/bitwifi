import { deliver } from '../services/sms.js';

export async function sweep(db) {
  await db.query("UPDATE notifications SET state='REVIEW' WHERE state='SENDING' AND due<=now()");
  await db.query(
    "UPDATE orders SET state='REVIEW_REQUIRED' WHERE state IN ('SUBMITTING','PAYMENT_UNKNOWN') AND reserved_until<=now()",
  );
  await db.query('DELETE FROM admin_sessions WHERE expires_at<=now()');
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
  schedule(() => deliver(db, sender), 1000);
  schedule(() => sweep(db), 60000);
  return () => Promise.all(workers.map((stop) => stop()));
}
