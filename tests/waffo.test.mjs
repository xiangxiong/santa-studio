import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const serverPath = fileURLToPath(new URL('../server.mjs', import.meta.url));
const transport = fileURLToPath(new URL('./fixtures/waffo-network.mjs', import.meta.url));
const publicOrigin = 'https://studio.example.test';
const merchant = 'MER_' + 'M'.repeat(22);
const store = 'STO_' + 'S'.repeat(22);
const photoPack = 'PROD_' + 'B'.repeat(22);
const alternatePack = 'PROD_' + 'A'.repeat(22);
const buyerEmail = 'buyer@example.test';

function testKeyPair() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

const merchantKeys = testKeyPair();
const webhookKeys = testKeyPair();

async function startStudio(t, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'santa-waffo-test-'));
  const log = join(directory, 'network.jsonl');
  const child = spawn(process.execPath, ['--import', transport, serverPath], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      PUBLIC_ORIGIN: publicOrigin,
      STUDIO_STATE_FILE: join(directory, 'state.json'),
      CHECKOUT_ENDPOINT: '',
      WAFFO_MODE: 'test',
      WAFFO_MERCHANT_ID: merchant,
      WAFFO_PRIVATE_KEY: merchantKeys.privateKey,
      WAFFO_STORE_ID: store,
      WAFFO_WEBHOOK_PUBLIC_KEY: webhookKeys.publicKey,
      WAFFO_PRODUCT_PHOTO_1: alternatePack,
      WAFFO_PRODUCT_PHOTO_3: photoPack,
      WAFFO_PRODUCT_PHOTO_12: 'PROD_' + 'C'.repeat(22),
      WAFFO_PRODUCT_VIDEO: 'PROD_' + 'D'.repeat(22),
      WAFFO_PRODUCT_VIDEO_HD: 'PROD_' + 'E'.repeat(22),
      VIDEO_PRICE_CENTS: '499',
      VIDEO_HD_PRICE_CENTS: '999',
      TEST_WAFFO_LOG: log,
      TEST_WAFFO_KEY_MODE: 'test',
      TEST_WAFFO_PHOTO_3_PRICE: '4.99',
      TEST_WAFFO_MERCHANT_PUBLIC_KEY: merchantKeys.publicKey,
      ...overrides,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  t.after(async () => {
    child.kill();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });

  const origin = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Studio did not start:\n' + output)), 5000);
    function capture(chunk) {
      output += chunk;
      const match = output.match(/Santa Studio is running on (http:\/\/127\.0\.0\.1:[1-9]\d*)\s/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    }
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.once('close', () => {
      clearTimeout(timer);
      reject(new Error('Studio exited before starting:\n' + output));
    });
  });

  async function request(path, { cookie, data, headers = {}, expected = 200, browserRequest = true } = {}) {
    if (cookie) headers.Cookie = cookie;
    let method = 'GET';
    let body;
    if (data !== undefined) {
      method = 'POST';
      if (browserRequest) headers.Origin = publicOrigin;
      headers['Content-Type'] = 'application/json';
      body = typeof data === 'string' ? data : JSON.stringify(data);
    }
    const response = await fetch(origin + path, { method, headers, body });
    const json = await response.json();
    assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(json)}`);
    return {
      body: json,
      cookie: response.headers.get('set-cookie')?.split(';')[0],
    };
  }

  async function calls() {
    return readFile(log, 'utf8').then(
      value => value.trim().split('\n').map(line => JSON.parse(line)),
      error => { if (error.code === 'ENOENT') return []; throw error; },
    );
  }

  return { request, calls };
}

function paidEvent(orderId, { envelope, detail } = {}) {
  return {
    id: randomUUID(),
    eventId: 'PAY_' + 'P'.repeat(22),
    timestamp: new Date().toISOString(),
    eventType: 'order.completed',
    storeId: store,
    storeName: 'Santa Studio',
    mode: 'test',
    ...envelope,
    data: {
      orderId: 'ORD_' + 'O'.repeat(22),
      orderMerchantExternalId: orderId,
      orderStatus: 'completed',
      paymentStatus: 'succeeded',
      buyerEmail,
      currency: 'USD',
      orderMetadata: { santaStudioProductId: photoPack },
      chargedAmount: '5.49',
      listPrice: { subtotal: '4.99', total: '5.49', taxAmount: '0.50', discountAmount: '0.00' },
      ...detail,
    },
  };
}

function deliver(request, event, { expected, badSignature } = {}) {
  const raw = JSON.stringify(event, null, 2);
  const timestamp = Date.now();
  const key = badSignature ? merchantKeys.privateKey : webhookKeys.privateKey;
  const signature = sign('RSA-SHA256', Buffer.from(`${timestamp}.${raw}`), key).toString('base64');
  return request('/api/payment/waffo/webhook', {
    data: raw,
    headers: { 'X-Waffo-Signature': `t=${timestamp},v1=${signature}` },
    expected,
    browserRequest: false,
  });
}

test('Waffo Test checkout settles a matching signed payment exactly once', { timeout: 15_000 }, async t => {
  const { request, calls } = await startStudio(t);
  const { cookie } = await request('/api/session');
  const { cookie: differentBrowser } = await request('/api/session');
  const data = { pack: 'photo-3', requestId: randomUUID(), amountCents: 1, currency: 'EUR' };

  const pay = () => request('/api/checkout', { cookie, data });
  const [{ body: checkout }, { body: retry }] = await Promise.all([pay(), pay()]);
  assert.equal(checkout.demo, false);
  assert.equal(retry.orderId, checkout.orderId);
  assert.equal(retry.checkoutUrl, checkout.checkoutUrl);
  const hostedUrl = new URL(checkout.checkoutUrl);
  assert.equal(hostedUrl.origin, 'https://pancake.waffo.ai');
  assert.equal(hostedUrl.hash, '');

  const upstream = await calls();
  const sessions = upstream.filter(call => call.path === '/v1/actions/checkout/create-session');
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].body.orderMerchantExternalId, checkout.orderId);
  assert.equal(sessions[0].idempotencyKey, checkout.orderId);
  assert.equal(sessions[0].body.productId, photoPack);
  assert.equal(sessions[0].body.currency, 'USD');
  assert.equal(sessions[0].body.priceSnapshot.amount, '4.99');
  assert.equal(sessions[0].body.metadata.santaStudioProductId, photoPack);
  const callback = new URL(sessions[0].body.successUrl);
  assert.equal(callback.origin, publicOrigin);
  assert.ok([...callback.searchParams.values()].includes(checkout.orderId));

  const orderPath = `/api/checkout/${checkout.orderId}`;
  const status = async () => (await request(orderPath, { cookie })).body;
  await request(orderPath, { cookie: differentBrowser, expected: 404 });
  assert.equal((await status()).status, 'pending');
  assert.equal((await status()).session.credits, 0);

  const event = paidEvent(checkout.orderId);
  await deliver(request, event, { expected: 401, badSignature: true });
  const mismatches = [
    { detail: { orderMerchantExternalId: randomUUID() } },
    { detail: { currency: 'EUR' } },
    { detail: { chargedAmount: '5.48' } },
    { detail: { chargedAmount: undefined, amount: '5.49' } },
    { detail: { listPrice: { subtotal: '4.98', total: '5.49', taxAmount: '0.51', discountAmount: '0' } } },
    { detail: { orderMetadata: { santaStudioProductId: alternatePack } } },
    { detail: { paymentStatus: 'failed' } },
    { envelope: { mode: 'prod' } },
    { envelope: { storeId: 'STO_' + 'X'.repeat(22) } },
  ];
  for (const mismatch of mismatches) {
    await deliver(request, paidEvent(checkout.orderId, mismatch), { expected: 400 });
    assert.equal((await status()).session.credits, 0, JSON.stringify(mismatch));
  }

  await Promise.all([deliver(request, event), deliver(request, event)]);
  await deliver(request, { ...event, id: randomUUID() });
  assert.equal((await status()).status, 'paid');
  assert.equal((await status()).session.credits, 3);

  const { body: unpaid } = await request('/api/checkout', { cookie, data: { ...data, requestId: randomUUID() } });
  const unpaidSession = new URL(unpaid.checkoutUrl).pathname.split('/').at(-1);
  await deliver(request, {
    ...paidEvent(unpaid.orderId), eventType: 'checkout.expired',
    data: { sessionId: unpaidSession, status: 'expired', orderId: null },
  });
  const { body: unpaidStatus } = await request(`/api/checkout/${unpaid.orderId}`, { cookie });
  assert.equal(unpaidStatus.status, 'pending');
  assert.equal(unpaidStatus.session.credits, 3);
});

test('a production key cannot create a checkout in Test configuration', { timeout: 10_000 }, async t => {
  const { request, calls } = await startStudio(t, { TEST_WAFFO_KEY_MODE: 'prod' });
  const { cookie } = await request('/api/session');
  const result = await request('/api/checkout', { cookie, data: { pack: 'photo-3' }, expected: 502 });
  assert.equal(result.body.code, 'waffo_test_key_failed');
  assert.equal(result.body.checkoutUrl, undefined);
  const upstream = await calls();
  assert.ok(upstream.some(call => call.path === '/v1/graphql' && call.environment === 'test'));
  assert.ok(upstream.every(call => call.path !== '/v1/actions/checkout/create-session'));
});

test('an unexpected Waffo catalog price prevents checkout', { timeout: 10_000 }, async t => {
  const { request, calls } = await startStudio(t, { TEST_WAFFO_PHOTO_3_PRICE: '9.99' });
  const { cookie } = await request('/api/session');
  const result = await request('/api/checkout', { cookie, data: { pack: 'photo-3' }, expected: 502 });
  assert.equal(result.body.code, 'waffo_product_mismatch');
  assert.equal(result.body.checkoutUrl, undefined);
  assert.ok((await calls()).every(call => call.path !== '/v1/actions/checkout/create-session'));
});

test('local demo purchases continue to work with no Waffo configuration', { timeout: 10_000 }, async t => {
  const { request, calls } = await startStudio(t, {
    WAFFO_MODE: '', WAFFO_MERCHANT_ID: '', WAFFO_PRIVATE_KEY: '', WAFFO_STORE_ID: '',
    WAFFO_WEBHOOK_PUBLIC_KEY: '', WAFFO_PRODUCT_PHOTO_1: '', WAFFO_PRODUCT_PHOTO_3: '',
    WAFFO_PRODUCT_PHOTO_12: '', WAFFO_PRODUCT_VIDEO: '', WAFFO_PRODUCT_VIDEO_HD: '',
  });
  const { cookie } = await request('/api/session');
  const data = { pack: 'photo-1', requestId: randomUUID() };
  const demo = await request('/api/checkout', { cookie, data });
  assert.equal(demo.body.demo, true);
  assert.equal(demo.body.requiresConfirmation, true);
  const confirm = () => request('/api/checkout', { cookie, data: { ...data, confirm: true } });
  assert.equal((await confirm()).body.session.credits, 1);
  assert.equal((await confirm()).body.session.credits, 1);
  assert.deepEqual(await calls(), []);
});
