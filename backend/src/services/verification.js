const failures = new Set([
  'FAILED',
  'CANCELLED',
  'DECLINED',
  'INSUFFICIENT_FUNDS',
  'AUTHORIZATION_FAILED',
  'TIME_OUT',
  'CLOSED_PERIOD_ELAPSED',
  'REVERSED',
]);

// The original order amount is stored in integer cents. Only a verified
// SUCCESS for the same reference, amount and currency can mark it paid.
export function classifyVerification(order, result) {
  if (
    !result ||
    result.referenceNumber !== order.provider_reference ||
    (result.merchantReference != null && result.merchantReference !== order.id)
  ) {
    return 'REVIEW_REQUIRED';
  }
  if (result.transactionStatus === 'SUCCESS') {
    const amount = result.amountDetails?.amount;
    const amountCents =
      typeof amount === 'number' && Number.isFinite(amount) ? Math.round(amount * 100) : NaN;
    if (
      !Number.isInteger(amountCents) ||
      Math.abs(amount * 100 - amountCents) > 0.000001 ||
      amountCents !== order.amount_cents ||
      result.amountDetails.currencyCode !== order.currency
    ) {
      return 'REVIEW_REQUIRED';
    }
    return 'PAID';
  }
  if (failures.has(result.transactionStatus)) return 'FAILED';
  return 'AWAITING_VERIFICATION';
}
