import { mkdir, writeFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:3000';
const api = {
  openapi: '3.1.0',
  info: {
    title: 'BIT-WiFi local checkout',
    version: '0.2.0',
    description:
      'Local simulations. Use a unique random 32-byte hexadecimal bearer per purchase. Keep it private for retrieval.',
  },
  servers: [{ url: base }],
  paths: {},
  components: {
    securitySchemes: {
      order: {
        type: 'http',
        scheme: 'bearer',
        description: '32 random bytes as 64 lowercase hex characters',
      },
      admin: { type: 'http', scheme: 'bearer', description: 'Admin login session' },
      callback: {
        type: 'apiKey',
        in: 'header',
        name: 'Authorization',
        description: 'Sandbox integration key. Gateway only.',
      },
    },
  },
};
const collection = {
  info: {
    name: api.info.title,
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: base },
    { key: 'packageId', value: '2-days' },
  ],
  item: [],
};
function add(
  method,
  path,
  summary,
  { auth, body, query, status = 200, example, optional = [], alsoCreated = false } = {},
) {
  const params = [];
  const headers = [];
  const schema = { type: 'object', properties: {} };
  const url = (path.startsWith('/health') || path.startsWith('/ready') ? '' : '/api/v1') + path;
  const download = path.endsWith('/download');
  const op = {
    summary,
    parameters: params,
    responses: {
      [status]: {
        description: summary,
        content: download
          ? { 'text/plain': { schema: { type: 'string' } } }
          : { 'application/json': { schema: { type: 'object' }, example } },
      },
      default: {
        description: 'Request rejected or service unavailable',
        content: { 'application/json': { schema: { type: 'object' } } },
      },
    },
  };
  if (alsoCreated)
    op.responses[201] = {
      description: 'Order reserved and submission attempted',
      content: { 'application/json': { schema: { type: 'object' }, example } },
    };
  if (path.includes('{id}'))
    params.push({ name: 'id', in: 'path', required: true, schema: { type: 'string' } });
  if (query)
    params.push({
      name: query,
      in: 'query',
      required: query === 'packageId',
      schema: query === 'page' ? { type: 'integer', minimum: 1 } : { type: 'string' },
    });
  if (auth) {
    op.security = [{ [auth]: [] }];
    headers.push({
      key: 'Authorization',
      value: auth === 'callback' ? '{{sandboxIntegrationKey}}' : 'Bearer {{' + auth + 'Token}}',
    });
  }
  if (alsoCreated) {
    params.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
    headers.push({ key: 'Idempotency-Key', value: '{{idempotencyKey}}' });
  }
  const request = {
    method: method.toUpperCase(),
    header: headers,
    url:
      '{{baseUrl}}' +
      url.replace('{id}', path.includes('packages') ? '{{packageId}}' : '{{orderId}}') +
      (query ? '?' + query + '=' + (query === 'page' ? '1' : '{{packageId}}') : ''),
  };
  if (body) {
    schema.required = Object.keys(body).filter((k) => !optional.includes(k));
    for (const [k, v] of Object.entries(body))
      schema.properties[k] = { type: typeof v === 'number' ? 'integer' : typeof v, example: v };
    op.requestBody = { required: true, content: { 'application/json': { schema } } };
    headers.push({ key: 'Content-Type', value: 'application/json' });
    request.body = { mode: 'raw', raw: JSON.stringify(body, null, 2) };
  }
  (api.paths[url] ??= {})[method] = op;
  const item = { name: summary, request };
  if (alsoCreated)
    item.event = [
      {
        listen: 'test',
        script: {
          type: 'text/javascript',
          exec: [
            "if (pm.response.code < 300) pm.environment.set('orderId', pm.response.json().data.id);",
          ],
        },
      },
    ];
  if (path.endsWith('/login'))
    item.event = [
      {
        listen: 'test',
        script: {
          type: 'text/javascript',
          exec: [
            "if (pm.response.code === 200) pm.environment.set('adminToken', pm.response.json().data.token);",
          ],
        },
      },
    ];
  collection.item.push(item);
}
const get = (path, name, opts) => add('get', path, name, opts);
const post = (path, name, opts) => add('post', path, name, opts);
get('/health', 'Check liveness', {
  example: { status: 'ok', service: 'bitwifi-api', mode: 'local' },
});
get('/ready', 'Check database and schema', { example: { status: 'ready', database: 'connected' } });
get('/config', 'Read local modes');
get('/packages', 'List packages');
get('/packages/{id}', 'Get package');
get('/payment-methods', 'Check EcoCash eligibility', { query: 'packageId' });
const order = {
  auth: 'order',
  example: {
    success: true,
    data: {
      id: 'c7679c7a-e6a9-4379-b761-0218a56fb003',
      mode: 'mock',
      packageId: '2-days',
      amountCents: 100,
      currency: 'USD',
      state: 'AWAITING_VERIFICATION',
      voucherStatus: 'WAITING',
      smsStatus: null,
    },
  },
};
post('/orders', 'Reserve and initiate payment', {
  ...order,
  body: { packageId: '2-days', customerPhone: '0777777777' },
  alsoCreated: true,
});
get('/orders/{id}', 'Read order', order);
get('/orders/{id}/status', 'Poll local status', order);
get('/orders/{id}/voucher', 'Retrieve voucher', {
  auth: 'order',
  example: { success: true, data: { code: 'TEST-ONE' } },
});
get('/orders/{id}/voucher/download', 'Download voucher', { auth: 'order' });
post('/orders/{id}/voucher/resend', 'Queue recovery', { auth: 'order', status: 202 });
post('/webhooks/pesepay', 'Signal provider check (sandbox only)', {
  auth: 'callback',
  body: { referenceNumber: 'fixture' },
  status: 202,
});
post('/admin/auth/login', 'Sign in', {
  body: { username: 'admin', password: '{{adminPassword}}' },
});
post('/admin/auth/logout', 'Sign out', { auth: 'admin' });
get('/admin/ruijie', 'Read latest Ruijie profile and inventory snapshot', { auth: 'admin' });
for (const route of [
  'orders',
  'payments',
  'customers',
  'packages',
  'vouchers',
  'vouchers/batches',
  'vouchers/inventory',
  'ruijie/issuance',
  'sms',
  'reports',
  'audit',
]) {
  get('/admin/' + route, 'Admin - ' + route, { auth: 'admin', query: 'page' });
}
post('/admin/vouchers/import', 'Import test inventory', {
  auth: 'admin',
  status: 201,
  body: { label: 'First test batch', packageId: '2-days', csv: 'code\nTEST-ONE\nTEST-TWO' },
});
const fields = {
  name: 'Trial',
  priceCents: 150,
  durationMinutes: 90,
  active: true,
  lowStock: 5,
  reyeeGroup: 'demo',
};
post('/admin/packages', 'Add package', {
  auth: 'admin',
  status: 201,
  body: { id: 'trial', ...fields },
  optional: ['active', 'lowStock', 'reyeeGroup'],
});
add('patch', '/admin/packages/{id}', 'Edit package', {
  auth: 'admin',
  body: fields,
  optional: Object.keys(fields),
});
const dir = new URL('../../docs/', import.meta.url);
await mkdir(dir, { recursive: true });
for (const [name, data] of Object.entries({
  'openapi.json': api,
  'bitwifi.postman_collection.json': collection,
}))
  await writeFile(new URL(name, dir), JSON.stringify(data, null, 2) + '\n');
console.log('Documented', collection.item.length, 'operations');
