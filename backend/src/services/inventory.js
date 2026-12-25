import { parse } from 'csv-parse/sync';
import { one, transaction } from '../db/transaction.js';
import { HttpError } from './orders.js';

export async function importBatch(db, { packageId, label, csv }, actor) {
  if (
    typeof csv !== 'string' ||
    typeof packageId !== 'string' ||
    typeof label !== 'string' ||
    !/^[- A-Za-z0-9_]{1,60}$/.test(label)
  )
    throw new HttpError(400, 'Supply packageId, batch label and CSV.');
  let records;
  try {
    records = parse(csv, { bom: true, trim: true, skip_empty_lines: true, max_record_size: 128 });
  } catch {
    throw new HttpError(400, 'Invalid CSV.');
  }
  const header = records.shift();
  if (
    header?.length !== 1 ||
    header[0] !== 'code' ||
    !records.length ||
    records.length > 1000 ||
    records.some((r) => !/^TEST-[A-Za-z0-9_-]{1,48}$/.test(r[0]))
  )
    throw new HttpError(400, 'Use a code column with 1-1000 TEST- fixtures only.');
  try {
    return await transaction(db, async (c) => {
      const batch = await one(
        c,
        'INSERT INTO voucher_batches(package_id,label) VALUES($1,$2) RETURNING id',
        [packageId, label],
      );
      await c.query(
        'INSERT INTO vouchers(batch_id,package_id,code) SELECT $1,$2,unnest($3::text[])',
        [batch.id, packageId, records.flat()],
      );
      await c.query("INSERT INTO audit_log(actor,action,subject) VALUES($1,'IMPORT',$2)", [
        actor,
        batch.id,
      ]);
      return { batchId: batch.id, count: records.length };
    });
  } catch (e) {
    if (e.code === '23505')
      throw new HttpError(409, 'Duplicate label or code. No vouchers imported.');
    if (e.code === '23503') throw new HttpError(400, 'Unknown package.');
    throw e;
  }
}
export async function reserve(c, order) {
  const row = await one(
    c,
    `UPDATE vouchers SET state='RESERVED',order_id=$1 WHERE id=(
 SELECT id FROM vouchers WHERE package_id=$2 AND state='AVAILABLE'
 ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id`,
    [order.id, order.package_id],
  );
  if (!row) {
    const error = new HttpError(409, 'No vouchers available.');
    error.code = 'VOUCHER_OUT_OF_STOCK';
    throw error;
  }
}
export async function allocate(c, id) {
  const assigned = await one(
    c,
    "UPDATE vouchers SET state='ALLOCATED',allocated_at=now() WHERE order_id=$1 AND state='RESERVED' RETURNING id",
    [id],
  );
  if (!assigned) throw Error('Missing reservation');
  await c.query("INSERT INTO notifications(order_id,kind) VALUES ($1,'PURCHASE')", [id]);
}
export const inventorySql = `SELECT p.id,p.name,count(v.id) FILTER(WHERE state='AVAILABLE')::int AS available,
 count(v.id) FILTER(WHERE state='RESERVED')::int AS reserved,count(v.id) FILTER(WHERE state='ALLOCATED')::int AS allocated,
 count(v.id) FILTER(WHERE state='AVAILABLE')<=p.low_stock AS low_stock
 FROM wifi_packages p LEFT JOIN vouchers v ON v.package_id=p.id GROUP BY p.id ORDER BY p.duration_minutes`;
