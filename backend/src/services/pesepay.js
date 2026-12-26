import { createCipheriv, createDecipheriv } from 'node:crypto';

// PesePay's documented wire format, not a general-purpose encryption scheme.
// https://developers.pesepay.com/security/encryption/
const SANDBOX_BASE = 'https://api.test.sandbox.pesepay.com/payments-engine';
const LIVE_BASE = 'https://api.pesepay.com/api/payments-engine';
export async function ecocashLimits(fetcher = fetch) {
  const response = await fetcher(LIVE_BASE + '/v1/payment-methods/for-currency?currencyCode=USD', {
    headers: { 'content-type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Error('Cannot read PesePay limits');
  const methods = await response.json();
  const matches = Array.isArray(methods) ? methods.filter((m) => m?.code === 'PZW211') : [];
  const m = matches[0];
  if (
    matches.length !== 1 ||
    m.active !== true ||
    m.deleted === true ||
    m.redirectRequired !== false ||
    !Array.isArray(m.currencies) ||
    !m.currencies.includes('USD') ||
    !Number.isFinite(m.minimumAmount) ||
    !Number.isFinite(m.maximumAmount) ||
    m.minimumAmount < 0 ||
    m.minimumAmount > m.maximumAmount ||
    m.maximumAmount <= 0
  )
    throw Error('EcoCash USD unavailable');
  return {
    min: Math.max(1, Math.ceil(m.minimumAmount * 100 - 1e-8)),
    max: Math.floor(m.maximumAmount * 100 + 1e-8),
  };
}

export function productionSettings(env) {
  const { PESEPAY_INTEGRATION_KEY: integrationKey, PESEPAY_ENCRYPTION_KEY: encryptionKey } = env;
  if (
    env.PESEPAY_SANDBOX !== 'false' ||
    env.PESEPAY_CURRENCY !== 'USD' ||
    env.PESEPAY_ECOCASH_METHOD_CODE !== 'PZW211' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(integrationKey) ||
    typeof encryptionKey !== 'string' ||
    !/^[!-~]{32}$/.test(encryptionKey)
  )
    throw Error('Invalid production settings');
  return { integrationKey, encryptionKey };
}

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

class Pesepay {
  constructor({ integrationKey, encryptionKey, resultUrl, fetcher = fetch }, environment) {
    this.environment = environment;
    this.testNumbersOnly = environment === 'sandbox';
    this.integrationKey = integrationKey;
    this.encryptionKey = encryptionKey;
    this.resultUrl = resultUrl;
    this.fetcher = fetcher;
  }

  async request(path, { data, query } = {}) {
    const url = new URL((this.environment === 'live' ? LIVE_BASE : SANDBOX_BASE) + path);
    if (query) Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));
    const options = {
      method: data ? 'POST' : 'GET',
      headers: { authorization: this.integrationKey, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    };
    if (data) options.body = JSON.stringify({ payload: encryptPayload(data, this.encryptionKey) });
    const response = await this.fetcher(url, options);
    if (!response.ok) throw new Error('PesePay request failed (HTTP ' + response.status + ').');
    const envelope = await response.json();
    if (typeof envelope?.payload !== 'string')
      throw new Error('Unexpected PesePay response envelope.');
    return decryptPayload(envelope.payload, this.encryptionKey);
  }

  // https://developers.pesepay.com/api/make-payment/
  makeEcocashPayment({ id, customerPhone, priceCents, currency }) {
    if (currency !== 'USD' || !Number.isSafeInteger(priceCents) || !this.accepts(priceCents)) {
      throw new Error('EcoCash USD amount is outside the accepted range.');
    }
    if (!/^07[789]\d{7}$/.test(customerPhone)) throw new Error('Invalid Zimbabwe phone number.');
    return this.request('/v2/payments/make-payment', {
      data: {
        merchantReference: id,
        amountDetails: { amount: priceCents / 100, currencyCode: currency },
        reasonForPayment:
          (this.testNumbersOnly ? 'BIT-WiFi sandbox order ' : 'BIT-WiFi order ') + id,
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
export class PesepaySandbox extends Pesepay {
  constructor(options) {
    super(options, 'sandbox');
  }
  accepts(cents) {
    return cents >= 100 && cents <= 50000;
  }
}
export class PesepayLive extends Pesepay {
  constructor(options) {
    super(options, 'live');
    this.limits = options.limits;
    this.approval = options.approval;
  }
  accepts(cents) {
    return (
      Number.isSafeInteger(cents) &&
      cents > 0 &&
      cents >= this.limits?.min &&
      cents <= this.limits?.max
    );
  }
  makeEcocashPayment(input) {
    const approval = this.approval;
    this.approval = null;
    if (
      !approval ||
      input.customerPhone !== approval.phone ||
      input.priceCents !== approval.cents ||
      !this.resultUrl ||
      new URL(this.resultUrl).protocol !== 'https:'
    )
      throw Error('No matching payment approval');
    return super.makeEcocashPayment(input);
  }
}
