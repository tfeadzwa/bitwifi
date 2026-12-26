import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyVerification } from '../src/services/verification.js';

test('PesePay terminal failures stop verification while processing states keep checking', () => {
  const classify = (transactionStatus) =>
    classifyVerification(
      { provider_reference: 'ref' },
      { referenceNumber: 'ref', transactionStatus },
    );
  for (const state of [
    'FAILED',
    'TERMINATED',
    'TIME_OUT',
    'CLOSED',
    'CLOSED_PERIOD_ELAPSED',
    'INSUFFICIENT_FUNDS',
    'CANCELLED',
    'ERROR',
    'DECLINED',
    'AUTHORIZATION_FAILED',
    'SERVICE_UNAVAILABLE',
    'REVERSED',
  ])
    assert.equal(classify(state), 'FAILED', state);
  for (const state of ['INITIATED', 'PROCESSING', 'PENDING', 'PARTIALLY_PAID'])
    assert.equal(classify(state), 'AWAITING_VERIFICATION', state);
});
