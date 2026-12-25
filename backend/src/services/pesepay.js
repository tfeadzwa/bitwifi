import { createCipheriv, createDecipheriv } from 'node:crypto';

// PesePay's documented wire format, not a general-purpose encryption scheme.
// https://developers.pesepay.com/security/encryption/
const SANDBOX_BASE = 'https://api.test.sandbox.pesepay.com/payments-engine';
function cipherParameters(encryptionKey) {
  const key = Buffer.from(encryptionKey, 'utf8');
  if (key.length !== 32) throw new Error('PesePay encryption key must be 32 UTF-8 bytes.');
  return [key, key.subarray(0, 16)];
}
export function encryptPayload(data, encryptionKey) {
  const [key, iv] = cipherParameters(encryptionKey);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]).toString(
    'base64',
  );
}
export function decryptPayload(payload, encryptionKey) {
  const [key, iv] = cipherParameters(encryptionKey);
  const decipher = createDecipheriv('aes-256-cbc', key, iv);
  return JSON.parse(
    Buffer.concat([decipher.update(Buffer.from(payload, 'base64')), decipher.final()]).toString(
      'utf8',
    ),
  );
}

export class PesepaySandbox {
  constructor({ integrationKey, encryptionKey, resultUrl, fetcher = fetch }) {
    this.testNumbersOnly = true;
    this.integrationKey = integrationKey;
    this.encryptionKey = encryptionKey;
    this.resultUrl = resultUrl;
    this.fetcher = fetcher;
  }

  async request(path, { data, query } = {}) {
    const url = new URL(SANDBOX_BASE + path);
    if (query) Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));
    const options = {
      method: data ? 'POST' : 'GET',
      headers: { authorization: this.integrationKey, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    };
    if (data) options.body = JSON.stringify({ payload: encryptPayload(data, this.encryptionKey) });
    const response = await this.fetcher(url, options);
    if (!response.ok)
      throw new Error('PesePay sandbox request failed (HTTP ' + response.status + ').');
    const envelope = await response.json();
    if (typeof envelope?.payload !== 'string')
      throw new Error('Unexpected PesePay response envelope.');
    return decryptPayload(envelope.payload, this.encryptionKey);
  }

  // https://developers.pesepay.com/api/make-payment/
  makeEcocashPayment({ id, customerPhone, priceCents, currency }) {
    if (
      currency !== 'USD' ||
      !Number.isSafeInteger(priceCents) ||
      priceCents < 100 ||
      priceCents > 50000
    ) {
      throw new Error('EcoCash USD amount is outside the documented $1–$500 range.');
    }
    if (!/^07\d{8}$/.test(customerPhone)) throw new Error('Invalid Zimbabwe phone number.');
    return this.request('/v2/payments/make-payment', {
      data: {
        merchantReference: id,
        amountDetails: { amount: priceCents / 100, currencyCode: currency },
        reasonForPayment: 'BIT-WiFi sandbox order ' + id,
        resultUrl: this.resultUrl,
        paymentMethodCode: 'PZW211',
        customer: { phoneNumber: customerPhone },
        paymentMethodRequiredFields: { customerPhoneNumber: customerPhone },
      },
    });
  }

  // https://developers.pesepay.com/api/check-payment-status/
  checkPayment(referenceNumber) {
    if (typeof referenceNumber !== 'string' || !referenceNumber)
      throw new Error('Missing payment reference.');
    return this.request('/v1/payments/check-payment', { query: { referenceNumber } });
  }
}
