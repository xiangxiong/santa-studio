import { HttpError, readText } from './http.mjs';
import { accountWallet } from './identities.mjs';
import { callProvider, providerUrl } from './providers.mjs';

const orderIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const day = 86_400_000;
const duplicateWaits = [0, 50, 125, 250, 500, 750, 1000, 1500, 2000];

async function orderForRequest(db, { walletId, requestId, pack, provider, productId = null }) {
  const order = await db.prepare(`
    INSERT INTO checkout_orders (
      id, wallet_id, request_id, pack_id, provider, product_id, currency,
      amount_cents, credit_kind, credit_count, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?)
    ON CONFLICT(wallet_id, provider, request_id) DO NOTHING
    RETURNING *
  `).bind(
    crypto.randomUUID(), walletId, requestId, pack.id, provider, productId,
    pack.priceCents, pack.creditKind, pack.credits, Date.now(),
  ).first();

  return order ?? await db.prepare(`
    SELECT * FROM checkout_orders WHERE wallet_id = ? AND provider = ? AND request_id = ?
  `).bind(walletId, provider, requestId).first();
}

function validateCheckoutRetry(order, pack) {
  const now = Date.now();
  if (!order || order.pack_id !== pack.id || now - order.created_at >= day ||
      (order.checkout_expires_at !== null && now >= order.checkout_expires_at)) {
    throw new HttpError(409, 'checkout_request_conflict', 'Start a new checkout for this pack.');
  }
}

async function hostedCheckout(db, order, pack, config, sessionId) {
  const token = crypto.randomUUID();
  // The upstream client reuses the order ID as its idempotency key. The database lease
  // also prevents separate Worker isolates from calling it for the same order at once.
  const allowance = order.provider === 'waffo-test'
    ? 70_000
    : (config.adapters.checkout.timeoutMs ?? 120_000) + 10_000;
  let claimed = false;
  for (const wait of duplicateWaits) {
    if (wait) {
      await new Promise(resolve => setTimeout(resolve, wait));
      order = await db.prepare('SELECT * FROM checkout_orders WHERE id = ?').bind(order.id).first();
    }
    validateCheckoutRetry(order, pack);
    if (order.checkout_url) return { orderId: order.id, checkoutUrl: order.checkout_url };

    const now = Date.now();
    const lease = await db.prepare(`
      UPDATE checkout_orders SET lease_token = ?, lease_until = ?
      WHERE id = ? AND checkout_url IS NULL AND (lease_until IS NULL OR lease_until <= ?)
      RETURNING id
    `).bind(token, now + allowance, order.id, now).first();
    if (lease) {
      claimed = true;
      break;
    }
  }
  if (!claimed) throw new HttpError(409, 'checkout_in_progress', 'Checkout is being prepared. Please retry shortly.');

  try {
    const returnUrl = config.publicOrigin + '/?checkout=returned&order=' + order.id;
    let upstream;
    if (order.provider === 'waffo-test') {
      upstream = await config.waffo.createCheckout({
        orderId: order.id,
        productId: order.product_id,
        amountCents: order.amount_cents,
        currency: order.currency,
        buyerIdentity: sessionId,
        returnUrl,
      });
    } else {
      upstream = await callProvider(config.adapters.checkout, {
        orderId: order.id,
        pack: order.pack_id,
        amountCents: order.amount_cents,
        currency: order.currency,
        returnUrl,
        cancelUrl: config.publicOrigin + '/pricing?checkout=cancelled',
        webhookUrl: config.publicOrigin + '/api/payment/webhook',
      });
    }
    const checkoutUrl = providerUrl(upstream.checkoutUrl);
    const expiry = order.provider === 'waffo-test' ? Date.parse(upstream.expiresAt) : null;
    if (expiry !== null && (!Number.isFinite(expiry) || expiry <= Date.now())) {
      throw new HttpError(502, 'waffo_checkout_failed', 'Waffo returned an expired test checkout.');
    }
    const saved = await db.prepare(`
      UPDATE checkout_orders SET
        checkout_url = ?, checkout_expires_at = ?, lease_token = NULL, lease_until = NULL
      WHERE id = ? AND lease_token = ?
      RETURNING checkout_url
    `).bind(checkoutUrl, expiry, order.id, token).first();
    if (!saved) {
      throw new HttpError(409, 'checkout_in_progress', 'Checkout is being prepared. Please retry shortly.');
    }
    return { orderId: order.id, checkoutUrl: saved.checkout_url };
  } catch (error) {
    // A failed provider call can be retried immediately by the same order ID.
    await db.prepare(`
      UPDATE checkout_orders SET lease_token = NULL, lease_until = NULL
      WHERE id = ? AND lease_token = ?
    `).bind(order.id, token).run();
    throw error;
  }
}

function invalidPayment() {
  return new HttpError(400, 'invalid_payment', 'The payment does not match an open order.');
}

async function settleOrder(db, event) {
  const now = Date.now();
  const source = { generic: 'live', 'waffo-test': 'test', demo: 'demo' }[event.provider];
  const match = `id = ? AND provider = ? AND currency = ? AND amount_cents = ? AND product_id IS ?`;
  const args = [event.orderId, event.provider, event.currency, event.amountCents, event.productId ?? null];
  const providerOrderId = event.providerOrderId ?? null;
  try {
    const [, , checked] = await db.batch([
      db.prepare(`
        UPDATE checkout_orders SET paid_at = ?, provider_order_id = ?
        WHERE ${match} AND paid_at IS NULL
      `).bind(now, providerOrderId, ...args),
      db.prepare(`
        INSERT INTO credits (id, wallet_id, source, kind, remaining, expires_at)
        SELECT id, wallet_id, ?, credit_kind, credit_count, paid_at + ?
        FROM checkout_orders
        WHERE ${match} AND paid_at IS NOT NULL AND provider_order_id IS ?
        ON CONFLICT(id) DO NOTHING
      `).bind(source, 365 * day, ...args, providerOrderId),
      db.prepare(`
        SELECT id FROM checkout_orders
        WHERE ${match} AND paid_at IS NOT NULL AND provider_order_id IS ?
      `).bind(...args, providerOrderId),
    ]);
    if (!checked.results.length) throw invalidPayment();
  } catch (error) {
    if (/UNIQUE constraint failed: checkout_orders\.provider, checkout_orders\.provider_order_id/.test(String(error))) {
      throw invalidPayment();
    }
    throw error;
  }
}

export async function checkout(db, session, input, config) {
  const pack = typeof input.pack === 'string' && Object.hasOwn(config.packs, input.pack)
    ? config.packs[input.pack]
    : null;
  if (!pack) throw new HttpError(422, 'invalid_pack', 'Select a valid pack.');

  const requestId = typeof input.requestId === 'string' && orderIdPattern.test(input.requestId)
    ? input.requestId : crypto.randomUUID();
  if (config.waffo) {
    const productId = config.waffoProductIds[pack.id];
    if (!productId) {
      throw new HttpError(503, 'checkout_product_missing', 'This pack is not configured for Waffo test checkout.');
    }
    const order = await orderForRequest(db, {
      walletId: 's:' + session.id, pack, provider: 'waffo-test', requestId, productId,
    });
    return { demo: false, ...await hostedCheckout(db, order, pack, config, session.id) };
  }

  if (config.adapters.checkout) {
    const wallet = accountWallet(session);
    if (!wallet) {
      throw new HttpError(401, 'sign_in_required', 'Sign in to continue.');
    }
    const kind = pack.creditKind === 'image' ? 'image' : 'video';
    if (!config.adapters[kind]) {
      throw new HttpError(503, 'generation_unavailable', 'Live generation is not configured for this pack.');
    }
    const order = await orderForRequest(db, {
      walletId: wallet, pack, provider: 'generic', requestId,
    });
    return { demo: false, ...await hostedCheckout(db, order, pack, config, session.id) };
  }

  if (config.mode === 'production') {
    throw new HttpError(503, 'checkout_unavailable', 'Checkout is not configured.');
  }
  if (input.confirm !== true) return { demo: true, requiresConfirmation: true, pack };
  const order = await orderForRequest(db, {
    walletId: 's:' + session.id, pack, provider: 'demo', requestId,
  });
  validateCheckoutRetry(order, pack);
  await settleOrder(db, {
    provider: 'demo', orderId: order.id, currency: order.currency, amountCents: order.amount_cents,
  });
  return { demo: true };
}

export async function checkoutStatus(db, session, orderId) {
  const order = orderIdPattern.test(orderId) && await db.prepare(`
    SELECT wallet_id, paid_at FROM checkout_orders WHERE id = ?
  `).bind(orderId).first();
  if (!order || (order.wallet_id !== 's:' + session.id && order.wallet_id !== accountWallet(session))) {
    throw new HttpError(404, 'not_found', 'This checkout order could not be found.');
  }
  return { status: order.paid_at === null ? 'pending' : 'paid' };
}

async function genericPayment(request, config) {
  const raw = await readText(request, 32 * 1024);
  const signature = request.headers.get('x-studio-signature')?.replace(/^sha256=/i, '');
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) {
    throw new HttpError(401, 'invalid_signature', 'Payment verification failed.');
  }
  const bytes = Uint8Array.from(signature.match(/../g), part => Number.parseInt(part, 16));
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(config.checkoutWebhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
  );
  if (!await crypto.subtle.verify('HMAC', key, bytes, encoder.encode(raw))) {
    throw new HttpError(401, 'invalid_signature', 'Payment verification failed.');
  }
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'invalid_json', 'Send a valid JSON object.');
  }
  if (!event || event.status !== 'paid' || typeof event.orderId !== 'string' ||
      !orderIdPattern.test(event.orderId) || event.currency !== 'USD' ||
      !Number.isSafeInteger(event.amountCents) || event.amountCents < 1) {
    throw invalidPayment();
  }
  return event;
}

export async function paymentWebhook(db, request, config, provider) {
  if (provider === 'waffo') {
    if (!config.waffo) throw new HttpError(404, 'not_found', 'The Waffo webhook is disabled.');
    const raw = await readText(request, 128 * 1024);
    const event = config.waffo.verifyWebhook(raw, request.headers.get('x-waffo-signature'));
    if (event) await settleOrder(db, { ...event, provider: 'waffo-test' });
  } else {
    if (!config.adapters.checkout || !config.checkoutWebhookSecret) {
      throw new HttpError(404, 'not_found', 'The payment webhook is disabled.');
    }
    const event = await genericPayment(request, config);
    await settleOrder(db, {
      orderId: event.orderId, amountCents: event.amountCents, currency: event.currency, provider: 'generic',
    });
  }
  return { received: true };
}
