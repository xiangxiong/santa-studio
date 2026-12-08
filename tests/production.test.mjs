import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const serverPath = fileURLToPath(new URL('../server.mjs', import.meta.url));
const publicOrigin = 'https://rapvideo.tech';
const address = 'buyer@example.test';
const webhookSecret = 'local-test-webhook-secret';
const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/9ioAAAAASUVORK5CYII=';

async function fakeProvider(t) {
  const calls = [];
  let failGeneration = false;
  let origin;
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks).toString());
    calls.push({ path: request.url, auth: request.headers.authorization, data });

    let result;
    switch (request.url) {
      case '/email':
        result = { id: 'email-delivery' };
        break;
      case '/checkout':
        result = { checkoutUrl: origin + '/payment/' + data.orderId };
        break;
      case '/image':
        if (failGeneration) {
          response.writeHead(503).end();
          return;
        }
        result = { resultUrl: origin + '/media/' + data.requestId };
        break;
      default:
        response.writeHead(404).end();
        return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));
  return {
    calls,
    env: {
      AUTH_EMAIL_ENDPOINT: origin + '/email',
      AUTH_EMAIL_FROM: 'Santa Studio <studio@example.test>',
      AUTH_EMAIL_API_KEY: 'fake-email-key',
      CHECKOUT_ENDPOINT: origin + '/checkout',
      CHECKOUT_WEBHOOK_SECRET: webhookSecret,
      IMAGE_ENDPOINT: origin + '/image',
    },
    failImage(enabled) {
      failGeneration = enabled;
    },
  };
}

async function stateFile(t) {
  const directory = await mkdtemp(join(tmpdir(), 'santa-production-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'state.json');
}

async function startStudio(t, file, overrides = {}) {
  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      PUBLIC_ORIGIN: publicOrigin,
      STUDIO_MODE: 'production',
      STUDIO_STATE_FILE: file,
      AUTH_EMAIL_ENDPOINT: '',
      IMAGE_ENDPOINT: '',
      VIDEO_ENDPOINT: '',
      CHECKOUT_ENDPOINT: '',
      WAFFO_MODE: '',
      ...overrides,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const closed = once(child, 'close');
  const stop = async () => {
    child.kill();
    await closed;
  };
  t.after(stop);
  const origin = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Studio startup timed out:\n' + output)), 5000);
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
      reject(new Error('Studio exited before startup:\n' + output));
    });
  });

  async function request(path, { cookie, data, expected = 200, headers: extra = {} } = {}) {
    const headers = new Headers(extra);
    if (cookie) headers.set('Cookie', cookie);
    const method = data === undefined ? 'GET' : 'POST';
    if (method === 'POST') {
      headers.set('Content-Type', 'application/json');
      headers.set('Origin', publicOrigin);
    }
    const response = await fetch(origin + path, {
      method,
      headers,
      body: data === undefined || typeof data === 'string' ? data : JSON.stringify(data),
    });
    const body = await response.json();
    assert.equal(response.status, expected, method + ' ' + path + ': ' + JSON.stringify(body));
    const setCookie = response.headers.get('set-cookie');
    return { body, setCookie, cookie: setCookie?.split(';')[0] };
  }

  return { request, stop };
}

async function signIn(request, provider, cookie) {
  const challenge = await request('/api/login/start', { cookie, data: { email: address } });
  assert.equal(challenge.body.demo, false);
  assert.ok(!Object.hasOwn(challenge.body, 'code'));

  const delivery = provider.calls.filter(call => call.path === '/email').at(-1);
  assert.equal(delivery.auth, 'Bearer fake-email-key');
  assert.deepEqual(delivery.data.to, [address]);
  const code = delivery.data.text.match(/\b\d{6}\b/)?.[0];
  assert.ok(code, 'email delivery should contain a six-digit code');

  const result = await request('/api/login', { cookie, data: { email: address, code } });
  assert.equal(result.body.email, address);
  return { account: result.body, cookie: result.cookie ?? cookie };
}

function deliver(request, event, expected = 200, signingKey = webhookSecret) {
  const data = JSON.stringify(event, null, 2);
  const signature = createHmac('sha256', signingKey).update(data).digest('hex');
  return request('/api/payment/webhook', {
    data,
    expected,
    headers: { 'X-Studio-Signature': 'sha256=' + signature },
  });
}

test('production keeps verified balances across browsers and retries payments and media safely', { timeout: 15_000 }, async t => {
  const provider = await fakeProvider(t);
  const file = await stateFile(t);
  const { request, stop } = await startStudio(t, file, provider.env);
  const health = await request('/api/health');
  assert.deepEqual(health.body, { status: 'ok' });
  assert.equal(health.setCookie, null);

  const firstBrowser = await request('/api/session');
  assert.match(firstBrowser.setCookie, /; Secure\b/);
  assert.equal(firstBrowser.body.freeAvailable, false);
  assert.equal(firstBrowser.body.email, null);
  assert.equal(firstBrowser.body.modes.auth, 'live');
  const { cookie: guestCookie } = firstBrowser;
  const mediaRequest = { tool: 'family', template: 'example', ratio: '16:9', photos: [{ name: 'family.png', dataUrl: photo }], requestId: randomUUID() };

  const guest = await request('/api/generate', { cookie: guestCookie, data: mediaRequest, expected: 401 });
  assert.equal(guest.body.code, 'sign_in_required');
  assert.equal(guest.body.session.freeAvailable, false);
  assert.equal(provider.calls.length, 0);

  const firstLogin = await signIn(request, provider, guestCookie);
  assert.equal(firstLogin.account.freeAvailable, true);
  const cookie = firstLogin.cookie;
  const trial = await request('/api/generate', { cookie, data: { ...mediaRequest, requestId: randomUUID() } });
  assert.equal(trial.body.watermarked, true);
  assert.equal(trial.body.session.freeAvailable, false);

  const checkoutRequest = { pack: 'photo-3', requestId: randomUUID() };
  const startCheckout = () => request('/api/checkout', { cookie, data: checkoutRequest });
  const [{ body: checkout }, { body: retry }] = await Promise.all([startCheckout(), startCheckout()]);
  assert.equal(checkout.demo, false);
  assert.deepEqual(retry, checkout);
  const sentOrders = provider.calls.filter(call => call.path === '/checkout');
  assert.equal(sentOrders.length, 1);
  assert.deepEqual(sentOrders[0].data, {
    orderId: checkout.orderId, pack: 'photo-3', amountCents: 499, currency: 'USD',
    returnUrl: publicOrigin + '/?checkout=returned&order=' + checkout.orderId,
    cancelUrl: publicOrigin + '/pricing?checkout=cancelled',
    webhookUrl: publicOrigin + '/api/payment/webhook',
  });

  const orderPath = '/api/checkout/' + checkout.orderId;
  const status = async () => (await request(orderPath, { cookie })).body;
  const foreign = await request(orderPath, { expected: 404 });
  assert.equal(foreign.body.code, 'not_found');

  const payment = { orderId: checkout.orderId, status: 'paid', amountCents: 499, currency: 'USD' };
  await deliver(request, payment, 401, 'invalid-key');
  await deliver(request, { ...payment, amountCents: 1 }, 400);
  assert.equal((await status()).status, 'pending');
  assert.equal((await status()).session.credits, 0);
  await Promise.all([deliver(request, payment), deliver(request, payment)]);
  assert.equal((await status()).status, 'paid');
  assert.equal((await status()).session.credits, 3);

  provider.failImage(true);
  const failedJob = await request('/api/generate', { cookie, data: mediaRequest, expected: 502 });
  assert.equal(failedJob.body.code, 'provider_failed');
  assert.equal(failedJob.body.session.credits, 3);
  assert.equal(failedJob.body.session.freeAvailable, false);
  provider.failImage(false);
  const generated = await request('/api/generate', { cookie, data: mediaRequest });
  assert.equal(generated.body.demo, false);
  assert.equal(generated.body.watermarked, false);
  assert.equal(generated.body.session.credits, 2);
  assert.deepEqual(await request('/api/generate', { cookie, data: mediaRequest }).then(result => result.body), generated.body);
  const imageCalls = provider.calls.filter(call => call.path === '/image');
  assert.equal(imageCalls.length, 3);
  assert.equal(imageCalls[0].data.watermarked, true);
  assert.equal(imageCalls[1].data.requestId, imageCalls[2].data.requestId);

  // A fresh process clears the OTP resend cooldown. Account balances and paid orders must persist.
  await stop();
  const { request: reopened } = await startStudio(t, file, provider.env);
  const newBrowser = await reopened('/api/session');
  assert.notEqual(newBrowser.cookie, guestCookie);
  assert.equal(newBrowser.body.credits, 0);
  const secondLogin = await signIn(reopened, provider, newBrowser.cookie);
  assert.equal(secondLogin.account.credits, 2);
  assert.equal(secondLogin.account.freeAvailable, false);
  assert.equal((await reopened(orderPath, { cookie: secondLogin.cookie })).body.status, 'paid');
  assert.deepEqual((await reopened('/api/checkout', { cookie: secondLogin.cookie, data: checkoutRequest })).body, checkout);
  assert.equal(provider.calls.filter(call => call.path === '/checkout').length, 1);

  const signedOut = await reopened('/api/logout', { cookie: secondLogin.cookie, data: {} });
  const signedOutCookie = signedOut.cookie ?? secondLogin.cookie;
  assert.equal(signedOut.body.email, null);
  assert.equal(signedOut.body.freeAvailable, false);
  assert.equal(signedOut.body.credits, 0);
  await reopened(orderPath, { cookie: signedOutCookie, expected: 404 });
});

test('production without provider settings does not expose demo codes or credit grants', { timeout: 10_000 }, async t => {
  const { request } = await startStudio(t, await stateFile(t));
  const { body: session, cookie } = await request('/api/session');
  assert.equal(session.modes.auth, 'unavailable');
  assert.equal(session.modes.checkout, 'unavailable');

  const auth = await request('/api/login/start', { cookie, expected: 503, data: { email: address } });
  assert.equal(auth.body.code, 'auth_unavailable');
  assert.equal(auth.body.session.email, null);
  const checkout = await request('/api/checkout', { cookie, expected: 503, data: { pack: 'photo-3', confirm: true } });
  assert.equal(checkout.body.code, 'checkout_unavailable');
  assert.equal(checkout.body.session.credits, 0);
});

test('existing demo credits and sign-ins do not carry over to live media', { timeout: 10_000 }, async t => {
  const file = await stateFile(t);
  const demo = await startStudio(t, file, { STUDIO_MODE: 'demo' });
  const { cookie } = await demo.request('/api/session');
  const challenge = await demo.request('/api/login/start', { cookie, data: { email: address } });
  assert.equal(challenge.body.demo, true);
  await demo.request('/api/login', { cookie, data: { email: address, code: challenge.body.code } });
  const purchase = await demo.request('/api/checkout', { cookie, data: { pack: 'photo-3', confirm: true } });
  assert.equal(purchase.body.session.credits, 3);
  await demo.stop();

  const provider = await fakeProvider(t);
  const { request } = await startStudio(t, file, provider.env);
  const beforeLogin = await request('/api/session', { cookie });
  assert.equal(beforeLogin.body.email, null);
  assert.equal(beforeLogin.body.credits, 0);
  const { cookie: verifiedCookie } = await signIn(request, provider, cookie);
  const generate = expected => request('/api/generate', {
    cookie: verifiedCookie,
    expected,
    data: { tool: 'family', template: 'example', ratio: '16:9', photos: [{ dataUrl: photo }], requestId: randomUUID() },
  });
  provider.failImage(true);
  const failure = await generate(502);
  assert.equal(failure.body.session.freeAvailable, true);
  assert.equal(failure.body.session.credits, 0);
  provider.failImage(false);
  const trial = await generate(200);
  assert.equal(trial.body.watermarked, true);
  assert.equal(trial.body.session.freeAvailable, false);
  assert.equal((await generate(402)).body.code, 'insufficient_credits');
  assert.equal(provider.calls.filter(call => call.path === '/image').length, 2);
});
