import { createHmac, randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { body, fail, first, same, statement } from './shared.js';

// The Worker secret stays outside D1. Use a separate context for each account.
async function derive(e, username, password, salt) {
  const material = createHmac('sha256', e.BILLING_KEY)
    .update('bitwifi:password:v1:' + username + ':')
    .update(password)
    .digest();
  const key = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(salt, 'hex'), iterations: 100000 },
    key,
    256,
  );
  return Buffer.from(bits).toString('hex');
}

export async function authenticate(e, username, password) {
  if (
    !['admin', 'viewer'].includes(username) ||
    typeof password !== 'string' ||
    !password ||
    password.length > 256
  )
    return null;
  const row = await first(e, 'SELECT * FROM account_passwords WHERE username=?', username);
  if (!row) return null;
  if (row.revision === 0) {
    const bootstrap = username === 'admin' ? e.ADMIN_PASS : e.VIEWER_PASS;
    return bootstrap?.length >= 32 && same(password, bootstrap) ? row : null;
  }
  return same(await derive(e, username, password, row.salt), row.verifier) ? row : null;
}

export async function changePassword(req, e, username, sessionHash) {
  const { currentPassword, newPassword } = await body(req);
  if (
    typeof newPassword !== 'string' ||
    newPassword.length > 256 ||
    [...newPassword.trim()].length < 15
  )
    fail(400, 'Use at least 15 characters and at most 256.');
  const account = await authenticate(e, username, currentPassword);
  if (!account) fail(403, 'Your current password is incorrect.');
  if (
    same(currentPassword, newPassword) ||
    same(newPassword, username === 'admin' ? e.ADMIN_PASS : e.VIEWER_PASS)
  )
    fail(400, 'Choose a different password.');
  const salt = randomBytes(16).toString('hex');
  const verifier = await derive(e, username, newPassword, salt);
  const now = Date.now();
  const [saved] = await e.DB.batch([
    statement(
      e,
      `UPDATE account_passwords SET revision=revision+1,salt=?,verifier=?,changed_at=?
      WHERE username=? AND revision=? AND EXISTS (
        SELECT 1 FROM admin_sessions WHERE token_hash=? AND username=? AND expires_at>?
      ) RETURNING revision`,
      salt,
      verifier,
      now,
      username,
      account.revision,
      sessionHash,
      username,
      now,
    ),
    statement(
      e,
      "INSERT INTO audit_log(actor,action,subject,created_at) SELECT ?,'CHANGE_PASSWORD',?,? WHERE changes()>0",
      username,
      username,
      now,
    ),
    statement(e, 'DELETE FROM admin_sessions WHERE username=? AND changes()>0', username),
  ]);
  if (!saved.results.length) fail(409, 'Account changed. Sign in again.');
}
