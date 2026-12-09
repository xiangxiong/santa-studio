import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import { createWaffoCheckoutProvider } from '../waffo.mjs';

const merchantId = 'MER_' + 'A'.repeat(22);
const storeId = 'STO_' + 'B'.repeat(22);
const storeSlug = 'studio-example';
const productId = 'PROD_' + 'C'.repeat(22);
const checkoutSessionId = 'cs_' + randomUUID();
const orderId = randomUUID();
const hostedUrl = `https://pancake.waffo.ai/store/${storeSlug}/checkout/${checkoutSessionId}?pid=${productId}`;
const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const input = {
  orderId, productId, amountCents: 499, currency: 'USD', buyerIdentity: orderId,
  returnUrl: 'https://studio.example/checkout?checkout=returned&order=' + orderId,
};

function provider(mode, webhookPublicKey = keys.publicKey) {
  return createWaffoCheckoutProvider({
    merchantId, privateKey: keys.privateKey, storeId, storeSlug, mode,
    productIds: { 'photo-3': productId }, webhookPublicKey,
  });
}

function installTransport(t, { keyMode = 'prod', cashier = hostedUrl } = {}) {
  return t.mock.method(globalThis, 'fetch', async (inputUrl, options) => {
    const url = new URL(inputUrl);
    assert.equal(url.origin, 'https://api.waffo.ai');
    const headers = new Headers(options.headers);
    const body = JSON.parse(options.body);
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    if (url.pathname === '/v1/actions/auth/issue-session-token') {
      assert.equal(headers.get('X-Merchant-Id'), merchantId);
      assert.equal(body.storeId, storeId);
      return Response.json({ data: { token: 'merchant-portal-token', expiresAt } });
    }
    if (headers.has('Authorization')) {
      assert.equal(url.pathname, '/v1/graphql');
      assert.equal(headers.get('Authorization'), 'Bearer merchant-portal-token');
      assert.match(body.query, /__typename/);
      return headers.get('X-Environment') === keyMode
        ? Response.json({ data: { __typename: 'Query' } })
        : Response.json({ errors: [{ message: 'Token environment mismatch' }] }, { status: 403 });
    }
    if (url.pathname === '/v1/graphql') {
      assert.equal(body.variables.storeId, storeId);
      return Response.json({ data: { store: { id: storeId, onetimeProducts: [{
        id: productId, status: 'active', prices: [{ currency: 'USD', priceInfo: { amount: '4.99', taxCategory: 'digital_goods' } }],
      }] } } });
    }
    assert.equal(url.pathname, '/v1/actions/checkout/create-session');
    assert.equal(headers.get('X-Idempotency-Key'), orderId);
    assert.equal(body.orderMerchantExternalId, orderId);
    assert.deepEqual(body.metadata, { santaStudioProductId: productId });
    assert.equal(body.productId, productId);
    assert.equal(body.currency, 'USD');
    assert.equal(body.priceSnapshot.amount, '4.99');
    assert.equal(body.allowPromotionCodes, false);
    assert.equal(body.successUrl, input.returnUrl);
    return Response.json({ data: { sessionId: checkoutSessionId, checkoutUrl: cashier, expiresAt } });
  });
}

function signed(order, envelope = {}) {
  const now = Date.now();
  const body = JSON.stringify({
    eventType: 'order.completed', mode: 'prod', storeId,
    data: order,
    ...envelope,
  });
  const signature = sign('RSA-SHA256', Buffer.from(`${now}.${body}`), keys.privateKey).toString('base64');
  return [body, `t=${now},v1=${signature}`];
}

test('formal Waffo checkout validates credentials, fixed USD price and order-bound session URL', async t => {
  const transport = installTransport(t);
  const live = provider('live');
  assert.equal(live.mode, 'live');
  assert.equal((await live.createCheckout(input)).checkoutUrl, hostedUrl);
  assert.equal(transport.mock.callCount(), 4);
  assert.equal(new Headers(transport.mock.calls[1].arguments[1].headers).get('X-Environment'), 'prod');
  const order = {
    orderId: 'ORD_' + 'D'.repeat(22), orderMerchantExternalId: orderId,
    orderMetadata: { santaStudioProductId: productId },
    currency: 'USD', orderStatus: 'completed', paymentStatus: 'succeeded',
    listPrice: { subtotal: '4.99', taxAmount: '0.50', total: '5.49' }, chargedAmount: '5.49',
  };
  assert.deepEqual(live.verifyWebhook(...signed(order)), {
    orderId, providerOrderId: order.orderId, productId, amountCents: 499, currency: 'USD',
  });
  assert.throws(() => live.verifyWebhook(...signed(order, { mode: 'test' })), { code: 'invalid_payment' });
  assert.throws(() => live.verifyWebhook(...signed({ ...order, chargedAmount: '0.00' })), { code: 'invalid_payment' });
  const withoutReportedCharge = { ...order, chargedAmount: undefined, amount: '5.49' };
  assert.equal(live.verifyWebhook(...signed(withoutReportedCharge)).amountCents, 499);
  assert.throws(() => live.verifyWebhook(...signed({ ...withoutReportedCharge, paymentStatus: undefined })), { code: 'invalid_payment' });
  assert.throws(() => live.verifyWebhook(...signed({ ...withoutReportedCharge, amount: '5.48' })), { code: 'invalid_payment' });
  assert.throws(() => provider('live', null).verifyWebhook(...signed(order)), { code: 'invalid_signature' });
  assert.equal(live.verifyWebhook(...signed(order, { eventType: 'checkout.expired' })), null);
  assert.equal(live.verifyWebhook(...signed({ ...order, orderMerchantExternalId: undefined, orderMetadata: {} })), null);
});

test('test Waffo checkout marks cashier URLs and fails closed with a test key in live mode', async t => {
  const transport = installTransport(t, { keyMode: 'test' });
  await assert.rejects(provider('live').createCheckout(input), { code: 'waffo_live_key_failed' });
  assert.equal(transport.mock.callCount(), 2);
  const checkout = await provider().createCheckout(input);
  assert.equal(new URL(checkout.checkoutUrl).searchParams.get('test'), 'true');
});

test('Waffo checkout refuses a cashier from a different store', async t => {
  installTransport(t, { cashier: hostedUrl.replace(storeSlug, 'other-store') });
  await assert.rejects(provider('live').createCheckout(input), { code: 'waffo_checkout_failed' });
});
