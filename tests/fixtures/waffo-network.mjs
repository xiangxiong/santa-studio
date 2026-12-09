import assert from 'node:assert/strict';
import { createHash, randomUUID, verify } from 'node:crypto';
import { appendFileSync } from 'node:fs';

// Keep the SDK's protocol and cryptography intact while replacing its network.
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  assert.equal(url.origin, 'https://api.waffo.ai');
  assert.equal(options.method, 'POST');
  const headers = new Headers(options.headers);
  const body = JSON.parse(options.body);
  const timestamp = headers.get('x-timestamp');
  const authorization = headers.get('authorization');
  const idempotencyKey = headers.get('x-idempotency-key');
  appendFileSync(process.env.TEST_WAFFO_LOG, JSON.stringify({
    path: url.pathname, body, idempotencyKey, environment: headers.get('x-environment'),
  }) + '\n');

  if (authorization) {
    assert.equal(url.pathname, '/v1/graphql');
    assert.equal(authorization, 'Bearer fixture-portal-token');
    assert.equal(headers.get('x-environment'), 'test');
    if (process.env.TEST_WAFFO_KEY_MODE === 'prod') {
      return Response.json({ errors: [{ message: 'Token environment mismatch' }] }, { status: 403 });
    }
    return Response.json({ data: { __typename: 'Query' } });
  }

  assert.equal(headers.get('x-merchant-id'), process.env.WAFFO_MERCHANT_ID);
  assert.match(timestamp, /^\d{10}$/);
  const bodyHash = createHash('sha256').update(options.body).digest('base64');
  const canonical = `POST\n${url.pathname}\n${timestamp}\n${bodyHash}`;
  assert.ok(verify('RSA-SHA256', Buffer.from(canonical), process.env.TEST_WAFFO_MERCHANT_PUBLIC_KEY,
    Buffer.from(headers.get('x-signature'), 'base64')));

  if (url.pathname === '/v1/graphql') {
    assert.match(body.query, /onetimeProducts/);
    assert.equal(body.variables.storeId, process.env.WAFFO_STORE_ID);
    const products = [
      ['WAFFO_PRODUCT_PHOTO_1', '1.99'],
      ['WAFFO_PRODUCT_PHOTO_3', process.env.TEST_WAFFO_PHOTO_3_PRICE],
      ['WAFFO_PRODUCT_PHOTO_12', '9.90'],
      ['WAFFO_PRODUCT_VIDEO', '4.99'],
      ['WAFFO_PRODUCT_VIDEO_HD', '9.99'],
    ].map(([name, amount]) => ({
      id: process.env[name],
      status: 'active',
      prices: [{ currency: 'USD', priceInfo: { amount, taxCategory: 'digital_goods' } }],
    }));
    return Response.json({ data: {
      store: { id: process.env.WAFFO_STORE_ID, onetimeProducts: products },
    } });
  }

  const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
  if (url.pathname === '/v1/actions/auth/issue-session-token') {
    assert.equal(body.purpose, 'portal');
    assert.equal(body.storeId, process.env.WAFFO_STORE_ID);
    return Response.json({ data: { token: 'fixture-portal-token', expiresAt } });
  }
  assert.equal(url.pathname, '/v1/actions/checkout/create-session');
  const sessionId = 'cs_' + randomUUID();
  return Response.json({ data: {
    sessionId,
    checkoutUrl: `https://pancake.waffo.ai/store/santa-studio/checkout/${sessionId}`,
    expiresAt,
    checkoutVersion: 'v2',
  } });
};
