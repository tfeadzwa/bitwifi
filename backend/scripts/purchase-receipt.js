import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isUuid } from '../src/services/orders.js';

const receiptFile = '.local/pesepay-purchase.json';

export async function readReceipt(path = receiptFile) {
  try {
    const saved = JSON.parse(await readFile(path, 'utf8'));
    if (!isUuid(saved?.key) || !/^[0-9a-f]{64}$/.test(saved?.token)) throw Error('Invalid receipt');
    return saved;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

// Commit the recovery token before any payment submission. Only one terminal can win.
export async function reserveReceipt(path = receiptFile) {
  const saved = { key: randomUUID(), token: randomBytes(32).toString('hex') };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(saved), { flag: 'wx', mode: 0o600, flush: true });
  return saved;
}
