export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const host = env.HOST ?? '127.0.0.1';
  const port = Number(env.PORT ?? 3000);
  const diagnostics = env.ENABLE_SANDBOX_PAYMENTS === 'true';
  const mode = env.PAYMENT_MODE ?? (diagnostics ? 'sandbox' : 'mock');
  const smsMode = env.SMS_MODE ?? 'mock';
  const voucherMode = env.VOUCHER_MODE ?? 'inventory';
  if (!['inventory', 'ruijie-simulated'].includes(voucherMode))
    throw Error('Live voucher generation requires a live payment provider.');
  if (
    !['mock', 'sandbox'].includes(mode) ||
    !['mock', 'dry-run'].includes(smsMode) ||
    !['development', 'test'].includes(nodeEnv) ||
    (nodeEnv === 'test' && mode !== 'mock')
  )
    throw Error('Live or unknown mode disabled.');
  const enableSandboxPayments = mode === 'sandbox';
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  if (nodeEnv === 'production') {
    throw new Error('Production is intentionally disabled in this milestone.');
  }
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('This milestone must bind to a loopback address.');
  }
  const config = {
    nodeEnv,
    smsMode,
    voucherMode,
    diagnostics,
    host,
    port,
    enableSandboxPayments,
    corsOrigins: (env.CORS_ORIGINS ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
    pesepay: {
      integrationKey: env.PESEPAY_INTEGRATION_KEY ?? '',
      encryptionKey: env.PESEPAY_ENCRYPTION_KEY ?? '',
      resultUrl: env.PESEPAY_RESULT_URL ?? 'http://localhost:3000/api/v1/webhooks/pesepay',
    },
  };
  if (enableSandboxPayments) {
    if (
      !config.pesepay.integrationKey ||
      Buffer.byteLength(config.pesepay.encryptionKey, 'utf8') !== 32
    ) {
      throw new Error(
        'Set your sandbox integration key and 32-byte encryption key before enabling payments.',
      );
    }
    const url = new URL(config.pesepay.resultUrl);
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    ) {
      throw new Error('PESEPAY_RESULT_URL must be an HTTPS URL or local HTTP test URL.');
    }
  }
  return config;
}
