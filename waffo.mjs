import { createPublicKey } from 'node:crypto';
import { WaffoPancake, WebhookEventType, verifyWebhook } from '@waffo/pancake-ts';

const checkoutHosts = new Set(['checkout.waffo.ai', 'pancake.waffo.ai', 'pay.waffo.ai']);
const orderIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const checkoutSessionIdPattern = /^cs_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const productIdPattern = /^PROD_[A-Za-z0-9]{22}$/;

export class WaffoError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function usdCents(value) {
  const price = typeof value === 'string' && /^(\d{1,14})(?:\.(\d{1,2}))?$/.exec(value);
  if (!price) return null;
  const cents = Number(price[1]) * 100 + Number((price[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

function checkoutLink(result, { storeSlug, productId, mode }) {
  const url = new URL(result.checkoutUrl);
  const productIds = url.searchParams.getAll('pid');
  const { sessionId } = result;
  const path = url.pathname;
  const expectedPath = `/${storeSlug}/checkout/${sessionId}`;
  if (url.protocol !== 'https:' || !checkoutHosts.has(url.host) || url.username || url.password
      || url.hash || !checkoutSessionIdPattern.test(sessionId)
      || (storeSlug && path !== expectedPath && path !== '/store' + expectedPath)
      || productIds.some(id => id !== productId)
      || (mode === 'live' && url.searchParams.getAll('test').includes('true'))
      || !(Date.parse(result.expiresAt) > Date.now())) {
    throw new Error('Invalid Waffo checkout response.');
  }
  if (mode === 'test') url.searchParams.set('test', 'true');
  return url.href;
}

export function createWaffoCheckoutProvider({
  merchantId, privateKey, storeId, productIds, webhookPublicKey, mode = 'test', storeSlug, timeoutMs = 15_000,
}) {
  if (mode !== 'test' && mode !== 'live') throw new Error('WAFFO_MODE must be test or live.');
  if (!/^MER_[A-Za-z0-9]{22}$/.test(merchantId) || !/^STO_[A-Za-z0-9]{22}$/.test(storeId)) {
    throw new Error('Waffo checkout requires valid WAFFO_MERCHANT_ID and WAFFO_STORE_ID.');
  }
  if (storeSlug && !/^[a-z0-9][a-z0-9-]*$/.test(storeSlug)) throw new Error('Invalid WAFFO_STORE_SLUG.');
  const environment = mode === 'live' ? 'prod' : 'test';
  const configuredProducts = Object.values(productIds).filter(Boolean);
  if (!configuredProducts.length || configuredProducts.some(id => !productIdPattern.test(id))
      || new Set(configuredProducts).size !== configuredProducts.length) {
    throw new Error('Configure valid, distinct Waffo product IDs for the packs you sell.');
  }

  const publicKey = webhookPublicKey?.replace(/\\n/g, '\n').trim();
  if (publicKey) {
    try {
      if (!/^-----BEGIN (?:RSA )?PUBLIC KEY-----/.test(publicKey)
          || createPublicKey(publicKey).asymmetricKeyType !== 'rsa') throw new Error();
    } catch {
      throw new Error('WAFFO_WEBHOOK_PUBLIC_KEY must contain a valid webhook RSA public key.');
    }
  }

  let client;
  try {
    client = new WaffoPancake({
      merchantId,
      privateKey: privateKey?.replace(/\\n/g, '\n').trim(),
      fetch: async (url, options) => {
        const response = await globalThis.fetch(url, {
          ...options,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) throw new Error('Waffo API request failed.');
        return response;
      },
    });
  } catch {
    throw new Error('WAFFO_PRIVATE_KEY must contain a valid Waffo API key in PEM format.');
  }

  let environmentVerified;
  async function verifyEnvironment(buyerIdentity) {
    // Signatures select the key's environment. A portal read confirms the issued token
    // belongs to the desired environment before creating a customer-facing checkout.
    const { token } = await client.auth.issueSessionToken({ storeId, buyerIdentity, purpose: 'portal' });
    const result = await client.customer(token, { environment }).graphql.query({
      query: 'query VerifyCheckoutEnvironment { __typename }',
    });
    if (result.errors?.length || result.data?.__typename !== 'Query') {
      throw new Error('Waffo environment verification failed.');
    }
  }

  async function productPrice(productId, amountCents) {
    try {
      const result = await client.graphql.query({
        query: `query VerifyStoreProducts($storeId: String!) {
          store(id: $storeId) {
            id
            onetimeProducts {
              id
              status
              prices { currency priceInfo { amount taxCategory } }
            }
          }
        }`,
        variables: { storeId },
      });
      const store = result.data?.store;
      const product = store?.onetimeProducts?.find(item => item.id === productId && item.status === 'active');
      const price = product?.prices?.find(item => item.currency === 'USD')?.priceInfo;
      if (!result.errors?.length && store?.id === storeId && usdCents(price?.amount) === amountCents
          && typeof price.taxCategory === 'string' && price.taxCategory.trim()) return price;
    } catch {
      // Provider errors can contain details that must stay out of customer-facing responses.
    }
    throw new WaffoError(502, 'waffo_product_mismatch', 'Verify the active Waffo product and its USD price.');
  }

  return {
    mode,
    async createCheckout({ orderId, productId, amountCents, currency, buyerIdentity, returnUrl }) {
      if (!orderIdPattern.test(orderId) || !configuredProducts.includes(productId) || currency !== 'USD'
          || !Number.isSafeInteger(amountCents) || amountCents < 1) {
        throw new WaffoError(502, 'waffo_checkout_failed', 'This pack is not configured for Waffo checkout.');
      }

      environmentVerified ??= verifyEnvironment(buyerIdentity).catch(() => {
        environmentVerified = undefined;
        const code = mode === 'test' ? 'waffo_test_key_failed' : 'waffo_live_key_failed';
        throw new WaffoError(502, code, 'Waffo checkout credentials could not be verified.');
      });
      await environmentVerified;
      const price = await productPrice(productId, amountCents);

      try {
        const result = await client.checkout.anonymous.create({
          productId,
          currency,
          successUrl: returnUrl,
          orderMerchantExternalId: orderId,
          metadata: { santaStudioProductId: productId },
          allowPromotionCodes: false,
          priceSnapshot: {
            amount: price.amount,
            taxCategory: price.taxCategory,
          },
        }, { idempotencyKey: orderId });
        return { checkoutUrl: checkoutLink(result, { storeSlug, productId, mode }), expiresAt: result.expiresAt };
      } catch {
        throw new WaffoError(502, 'waffo_checkout_failed', 'Waffo could not create the checkout.');
      }
    },

    verifyWebhook(rawBody, signature) {
      let event;
      try {
        event = verifyWebhook(rawBody, signature, { environment, publicKey });
      } catch {
        throw new WaffoError(401, 'invalid_signature', 'Payment verification failed.');
      }

      if (event?.mode !== environment || event.storeId !== storeId || typeof event.eventType !== 'string') {
        throw new WaffoError(400, 'invalid_payment', 'The Waffo event does not match this store and environment.');
      }
      if (event.eventType !== WebhookEventType.OrderCompleted) return null;

      const payment = event.data;
      const orderId = payment?.orderMerchantExternalId;
      const providerOrderId = payment?.orderId;
      const productId = payment?.orderMetadata?.santaStudioProductId;
      // Purchases via an independent product link have neither site correlation field.
      if (!orderId && !productId) return null;
      const amounts = payment?.listPrice ?? payment;
      const subtotal = usdCents(amounts?.subtotal);
      const tax = usdCents(amounts?.taxAmount);
      const total = usdCents(amounts?.total);
      const completed = payment?.orderStatus === 'completed' && payment?.paymentStatus === 'succeeded';
      // Waffo returns a signed amount fallback when the channel omits the charge amount.
      const charged = usdCents(payment?.chargedAmount === undefined && completed ? payment.amount : payment?.chargedAmount);
      const discount = amounts?.discountAmount === undefined ? 0 : usdCents(amounts.discountAmount);
      if (typeof orderId !== 'string' || !orderIdPattern.test(orderId)
          || typeof providerOrderId !== 'string' || !/^ORD_[A-Za-z0-9]{22}$/.test(providerOrderId)
          || typeof productId !== 'string' || !productIdPattern.test(productId) || payment.currency !== 'USD'
          || (payment.orderStatus !== undefined && payment.orderStatus !== 'completed')
          || (payment.paymentStatus !== undefined && payment.paymentStatus !== 'succeeded')
          || (payment.productId !== undefined && payment.productId !== productId)
          || subtotal === null || subtotal < 1 || tax === null || total === null || discount !== 0
          || (amounts.listTotal !== undefined && usdCents(amounts.listTotal) !== total)
          || subtotal + tax !== total || total !== charged) {
        throw new WaffoError(400, 'invalid_payment', 'The Waffo payment details are invalid.');
      }
      return { orderId, providerOrderId, productId, amountCents: subtotal, currency: payment.currency };
    },
  };
}
