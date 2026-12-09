import { categories, tools } from '../public/catalog.js';
import { HttpError, readText } from './http.mjs';
import { accountWallet } from './identities.mjs';
import { callProvider, providerUrl } from './providers.mjs';

const orderIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const day = 86_400_000;
const duplicateWaits = [0, 50, 125, 250, 500, 750, 1000, 1500, 2000];
const waffoProviders = { test: 'waffo-test', live: 'waffo-live' };
const homeStyles = categories.flatMap(category => category.styles);
const imageEditorStyles = new Map([
  ['/', homeStyles],
  ...tools.filter(tool => tool.kind !== 'video').map(tool => [
    '/' + tool.slug, tool.styles ?? homeStyles.filter(style => style.kind === tool.kind),
  ]),
]);

function editorReturnPath(value) {
  const base = 'https://studio.invalid';
  if (typeof value !== 'string' || value.length > 512 || !/^\/(?!\/)/.test(value) || /[\\\x00-\x20\x7f]/.test(value)) {
    return '/pricing';
  }
  const path = value.split(/[?#]/, 1)[0];
  const styles = imageEditorStyles.get(path);
  const target = new URL(value, base);
  if (target.origin !== base || !styles) return '/pricing';

  const templates = target.searchParams.getAll('template');
  const [template] = templates;
  const validTemplate = templates.length === 1 && styles.some(style => style.id === template);
  return path + (validTemplate ? '?template=' + encodeURIComponent(template) : '');
}

async function orderForRequest(db, { walletId, requestId, pack, provider, productId = null, storeId = null }) {
  const order = await db.prepare(`
    INSERT INTO checkout_orders (
      id, wallet_id, request_id, pack_id, provider, product_id, currency,
      amount_cents, credit_kind, credit_count, created_at, store_id
    )
    VALUES (?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?)
    ON CONFLICT(wallet_id, provider, request_id) DO NOTHING
    RETURNING *
  `).bind(
    crypto.randomUUID(), walletId, requestId, pack.id, provider, productId,
    pack.priceCents, pack.creditKind, pack.credits, Date.now(), storeId,
  ).first();

  return order ?? await db.prepare(`
    SELECT * FROM checkout_orders WHERE wallet_id = ? AND provider = ? AND request_id = ?
  `).bind(walletId, provider, requestId).first();
}

function validateCheckoutRetry(order, pack) {
  const now = Date.now();
  if (!order || order.pack_id !== pack.id || (order.checkout_expires_at === null && now - order.created_at >= day) ||
      (order.checkout_expires_at !== null && now >= order.checkout_expires_at)) {
    throw new HttpError(409, 'checkout_request_conflict', 'Start a new checkout for this pack.');
  }
}

async function hostedCheckout(db, order, pack, config, returnTo = '/pricing') {
  const token = crypto.randomUUID();
  // The upstream client reuses the order ID as its idempotency key. The database lease
  // also prevents separate Worker isolates from calling it for the same order at once.
  const isWaffo = order.provider === waffoProviders[config.waffoMode];
  const allowance = isWaffo ? 70_000 : (config.adapters.checkout.timeoutMs ?? 120_000) + 10_000;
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
    const callback = new URL(isWaffo ? returnTo : '/', config.publicOrigin);
    callback.searchParams.set('checkout', 'returned');
    callback.searchParams.set('order', order.id);
    const returnUrl = callback.href;
    let upstream;
    if (isWaffo) {
      upstream = await config.waffo.createCheckout({
        orderId: order.id,
        productId: order.product_id,
        amountCents: order.amount_cents,
        currency: order.currency,
        buyerIdentity: order.id,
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
    const expiry = isWaffo ? Date.parse(upstream.expiresAt) : null;
    if (expiry !== null && (!Number.isFinite(expiry) || expiry <= Date.now())) {
      throw new HttpError(502, 'waffo_checkout_failed', 'Waffo returned an expired checkout.');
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
  const source = { generic: 'live', 'waffo-test': 'test', 'waffo-live': 'live', demo: 'demo' }[event.provider];
  const match = `id = ? AND provider = ? AND currency = ? AND amount_cents = ? AND product_id IS ?
    AND (store_id IS ? OR (store_id IS NULL AND provider = 'waffo-test'))`;
  const args = [event.orderId, event.provider, event.currency, event.amountCents, event.productId ?? null, event.storeId ?? null];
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

function livePackAvailable(pack, config) {
  if (pack.creditKind !== 'image') return Boolean(config.adapters.video);
  return Boolean(config.adapters.image || (config.kie && (
    config.allImagesKie || config.models.family?.mode === 'live' || config.models.photo?.mode === 'live'
  )));
}

export function waffoCheckoutPacks(config) {
  return Object.values(config.packs).filter(pack => config.waffoProductIds[pack.id] &&
    (config.waffoMode === 'test' || livePackAvailable(pack, config))).map(pack => pack.id);
}

export async function testCheckoutCredits(db, session) {
  if (!session.verified || !session.walletId) return 0;
  const total = await db.prepare(`SELECT COALESCE(SUM(remaining), 0) AS credits
    FROM credits WHERE wallet_id = ? AND source = 'test' AND kind = 'image' AND expires_at > ?`)
    .bind(session.walletId, Date.now()).first();
  return total.credits;
}

export async function checkout(db, session, input, config) {
  const pack = typeof input.pack === 'string' && Object.hasOwn(config.packs, input.pack)
    ? config.packs[input.pack]
    : null;
  if (!pack) throw new HttpError(422, 'invalid_pack', 'Select a valid pack.');

  const requestId = typeof input.requestId === 'string' && orderIdPattern.test(input.requestId)
    ? input.requestId : crypto.randomUUID();
  if (config.waffo) {
    if (!session.verified || !session.walletId) {
      throw new HttpError(401, 'sign_in_required', 'Sign in with Google to continue.');
    }
    const productId = config.waffoProductIds[pack.id];
    if (!productId) {
      throw new HttpError(503, 'checkout_product_missing', 'This pack is not configured for Waffo checkout.');
    }
    if (config.waffoMode === 'live' && !livePackAvailable(pack, config)) {
      throw new HttpError(503, 'generation_unavailable', 'Live generation is not configured for this pack.');
    }
    const order = await orderForRequest(db, {
      walletId: session.walletId, pack, provider: waffoProviders[config.waffoMode],
      requestId, productId, storeId: config.waffoStoreId,
    });
    if (order.product_id !== productId || order.store_id !== config.waffoStoreId) {
      throw new HttpError(409, 'checkout_request_conflict', 'Start a new checkout for this pack.');
    }
    const returnTo = pack.creditKind === 'image' ? editorReturnPath(input.returnTo) : '/pricing';
    return { demo: false, ...await hostedCheckout(db, order, pack, config, returnTo) };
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
    return { demo: false, ...await hostedCheckout(db, order, pack, config) };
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
    SELECT wallet_id, paid_at, checkout_expires_at FROM checkout_orders WHERE id = ?
  `).bind(orderId).first();
  if (!order || (order.wallet_id !== 's:' + session.id && order.wallet_id !== accountWallet(session))) {
    throw new HttpError(404, 'not_found', 'This checkout order could not be found.');
  }
  if (order.paid_at !== null) return { status: 'paid' };
  if (order.checkout_expires_at !== null && order.checkout_expires_at <= Date.now()) return { status: 'expired' };
  return { status: 'pending' };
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
    if (event) {
      await settleOrder(db, { ...event, provider: waffoProviders[config.waffoMode], storeId: config.waffoStoreId });
    }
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
