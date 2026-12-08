import { createPublicKey } from 'node:crypto';
import { WaffoPancake, WebhookEventType, verifyWebhook } from '@waffo/pancake-ts';

const checkoutHosts = new Set(['checkout.waffo.ai', 'pancake.waffo.ai', 'pay.waffo.ai']);
const orderIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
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

function checkoutLink(result) {
  const url = new URL(result.checkoutUrl);
  if (url.protocol !== 'https:' || !checkoutHosts.has(url.host) || url.username || url.password
      || url.hash || !Number.isFinite(Date.parse(result.expiresAt))) {
    throw new Error('Invalid Waffo checkout response.');
  }
  return url.href;
}

export function createWaffoCheckoutProvider({
  merchantId, privateKey, storeId, productIds, webhookPublicKey, timeoutMs = 15_000,
}) {
  if (!/^MER_[A-Za-z0-9]{22}$/.test(merchantId) || !/^STO_[A-Za-z0-9]{22}$/.test(storeId)) {
    throw new Error('Waffo checkout requires valid WAFFO_MERCHANT_ID and WAFFO_STORE_ID.');
  }
  const configuredProducts = Object.values(productIds).filter(Boolean);
  if (!configuredProducts.length || configuredProducts.some(id => !productIdPattern.test(id))
      || new Set(configuredProducts).size !== configuredProducts.length) {
    throw new Error('Configure valid, distinct Waffo test product IDs for the packs you sell.');
  }

  let publicKey;
  try {
    publicKey = webhookPublicKey.replace(/\\n/g, '\n').trim();
    if (!/^-----BEGIN (?:RSA )?PUBLIC KEY-----/.test(publicKey)
        || createPublicKey(publicKey).asymmetricKeyType !== 'rsa') throw new Error();
  } catch {
    throw new Error('WAFFO_WEBHOOK_PUBLIC_KEY must contain a valid test webhook RSA public key.');
  }

  let client;
  try {
    client = new WaffoPancake({
      merchantId,
      privateKey,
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
    throw new Error('WAFFO_PRIVATE_KEY must contain a valid test API key in PEM format.');
  }

  let sandboxVerified;
  async function verifySandbox(buyerIdentity) {
    // API key signatures select their own environment. A portal token is bound to that
    // environment, and a read under X-Environment: test fails with any production key.
    const { token } = await client.auth.issueSessionToken({ storeId, buyerIdentity, purpose: 'portal' });
    const result = await client.customer(token, { environment: 'test' }).graphql.query({
      query: 'query { orders { id } }',
    });
    if (result.errors?.length || !Array.isArray(result.data?.orders)) {
      throw new Error('Waffo test environment verification failed.');
    }
  }

  async function testProductPrice(productId, amountCents) {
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
    throw new WaffoError(502, 'waffo_product_mismatch', 'Verify the active Waffo test product and its USD price.');
  }

  return {
    async createCheckout({ orderId, productId, amountCents, currency, buyerIdentity, returnUrl }) {
      if (typeof productId !== 'string' || !productIdPattern.test(productId) || currency !== 'USD'
          || !Number.isSafeInteger(amountCents) || amountCents < 1) {
        throw new WaffoError(502, 'waffo_checkout_failed', 'This pack is not configured for Waffo test checkout.');
      }

      sandboxVerified ??= verifySandbox(buyerIdentity).catch(() => {
        sandboxVerified = undefined;
        throw new WaffoError(502, 'waffo_test_key_failed', 'Waffo test credentials could not be verified.');
      });
      await sandboxVerified;
      const price = await testProductPrice(productId, amountCents);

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
        return { checkoutUrl: checkoutLink(result), expiresAt: result.expiresAt };
      } catch {
        throw new WaffoError(502, 'waffo_checkout_failed', 'Waffo could not create the test checkout.');
      }
    },

    verifyWebhook(rawBody, signature) {
      let event;
      try {
        event = verifyWebhook(rawBody, signature, { publicKey });
      } catch {
        throw new WaffoError(401, 'invalid_signature', 'Payment verification failed.');
      }

      if (event?.mode !== 'test' || event.storeId !== storeId || typeof event.eventType !== 'string') {
        throw new WaffoError(400, 'invalid_payment', 'The Waffo event does not match this test store.');
      }
      if (event.eventType !== WebhookEventType.OrderCompleted) return null;

      const payment = event.data;
      const orderId = payment?.orderMerchantExternalId;
      const providerOrderId = payment?.orderId;
      const productId = payment?.orderMetadata?.santaStudioProductId;
      const amounts = payment?.listPrice ?? payment;
      const subtotal = usdCents(amounts?.subtotal);
      const tax = usdCents(amounts?.taxAmount);
      const total = usdCents(amounts?.total);
      const charged = usdCents(payment?.chargedAmount);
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
