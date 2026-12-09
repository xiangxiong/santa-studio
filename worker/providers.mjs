import { createEmailAuth } from '../email-auth.mjs';
import { createWaffoCheckoutProvider } from '../waffo.mjs';
import { WaffoPancake, ScanSemanticMode } from '@waffo/pancake-ts';
import { HttpError, parseObject, readText } from './http.mjs';
import { KIE_IMAGE_MODEL, KIE_SOLO_TEMPLATE } from './kie.mjs';
import { createKieOutputScreen } from './kie-output-screen.mjs';
import { createGoogleAuth } from './google-auth.mjs';

const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const promptSiftTimeoutMs = 10_000;

function safeUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localHosts.has(url.hostname))) {
    throw new Error('This URL requires HTTPS or loopback HTTP.');
  }
  if (url.username || url.password) throw new Error('Credentials are not permitted in URLs.');
  return url;
}

function numberSetting(value, defaultValue, minimum, maximum) {
  const number = Number(value || defaultValue);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw new Error('A numeric provider setting is invalid.');
  }
  return number;
}

function adapter(env, prefix, timeoutMs) {
  const endpoint = env[prefix + '_ENDPOINT'];
  return endpoint ? { url: safeUrl(endpoint), key: env[prefix + '_API_KEY'], timeoutMs } : null;
}

function modelDisclosure(env, prefix, providerAdapter) {
  if (!providerAdapter) return { mode: 'demo' };
  const name = env[prefix + '_MODEL_NAME']?.trim();
  const provider = env[prefix + '_MODEL_PROVIDER']?.trim();
  if (!name || !provider || [name, provider].some(value => value.length > 120 || /[\p{C}\p{Zl}\p{Zp}]/u.test(value))) {
    throw new Error(prefix + ' generation requires an exact model name and provider.');
  }
  return { mode: 'live', name, provider };
}

function promptSiftAdapter(env) {
  const merchantId = env.PROMPT_SIFT_MERCHANT_ID?.trim();
  const privateKey = env.PROMPT_SIFT_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  if (!/^MER_[A-Za-z0-9]{22}$/.test(merchantId) || !privateKey) {
    throw new Error('Live generation requires Waffo Prompt Sift merchant credentials.');
  }
  const client = new WaffoPancake({
    merchantId,
    privateKey,
    fetch: (url, options) => fetch(url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(promptSiftTimeoutMs),
    }),
  });
  return {
    timeoutMs: promptSiftTimeoutMs,
    scan: (prompt) => client.contentSafety.scanPrompt({ prompt, semantic: ScanSemanticMode.Enforce }),
  };
}

function mediaScreeners(env, mode) {
  const moderation = adapter(env, 'MODERATION', numberSetting(env.MODERATION_TIMEOUT_MS, 10_000, 1000, 30_000));
  if (!moderation || (mode === 'production' && moderation.url.protocol !== 'https:')) {
    throw new Error('Live generation requires an HTTPS moderation endpoint.');
  }
  return { moderation, promptSift: promptSiftAdapter(env) };
}

export function getConfig(env, requestOrigin) {
  const mode = env.STUDIO_MODE || 'production';
  const publicOrigin = safeUrl(env.PUBLIC_ORIGIN || requestOrigin).origin;
  if (mode !== 'demo' && mode !== 'production') throw new Error('Invalid STUDIO_MODE.');
  if (mode === 'production' && !publicOrigin.startsWith('https://')) {
    throw new Error('An HTTPS PUBLIC_ORIGIN is required.');
  }
  const googleAuth = createGoogleAuth(env, publicOrigin);
  const auth = mode === 'demo' && !googleAuth ? createEmailAuth(env) : null;
  const timeout = numberSetting(env.PROVIDER_TIMEOUT_MS, 120_000, 1000, 600_000);
  const adapters = {
    image: adapter(env, 'IMAGE', timeout),
    video: adapter(env, 'VIDEO', timeout),
    checkout: adapter(env, 'CHECKOUT', timeout),
  };
  const models = {
    image: modelDisclosure(env, 'IMAGE', adapters.image),
    video: modelDisclosure(env, 'VIDEO', adapters.video),
  };
  const reviewEnabled = env.CONTENT_REVIEW_ENABLED === 'true';
  const genericMedia = adapters.image || adapters.video;
  let screeners = reviewEnabled && genericMedia ? mediaScreeners(env, mode) : { moderation: null, promptSift: null };
  const demoPromptSift = reviewEnabled && mode === 'production' && env.PROMPT_SIFT_ENABLED === 'true';
  const manualFamilyReview = reviewEnabled && env.KIE_FAMILY_MANUAL_REVIEW === 'true';
  const directKie = env.KIE_FAMILY_DIRECT === 'true';
  const reviewBucket = env.FAMILY_REVIEW_MEDIA ?? null;
  const reviewers = new Set((env.MODERATION_ADMIN_GOOGLE_SUBS ?? '').split(',')
    .map(subject => subject.trim()).filter(subject => /^[A-Za-z0-9_-]{1,255}$/.test(subject)));
  let kie = null;
  let kieOutputScreen = null;
  if (env.KIE_FAMILY_ENABLED === 'true') {
    const key = env.KIE_API_KEY?.trim();
    if (key && googleAuth) {
      try {
        if (manualFamilyReview && (!reviewBucket || !reviewers.size)) {
          throw new Error('Manual photo review needs private storage and a reviewer.');
        }
        if (reviewEnabled && reviewBucket) kieOutputScreen = createKieOutputScreen(env);
        const direct = Boolean(directKie && kieOutputScreen);
        if (manualFamilyReview || direct) {
          screeners.promptSift ??= promptSiftAdapter(env);
        } else if (reviewEnabled && !genericMedia) {
          screeners = mediaScreeners(env, mode);
        }
        const timeoutMs = numberSetting(env.KIE_REQUEST_TIMEOUT_MS, 10_000, 1000, 20_000);
        kie = { key, timeoutMs, manual: manualFamilyReview, direct, model: { mode: 'live', ...KIE_IMAGE_MODEL } };
      } catch {
        // Keep other tools usable if the dedicated family provider has incomplete settings.
      }
    }
    models.family = kie && (!reviewEnabled || !directKie || kie.direct) ? kie.model : { mode: 'unavailable' };
  }
  if (env.KIE_SOLO_PORTRAIT_ENABLED === 'true') {
    const livePhoto = reviewEnabled ? (directKie ? kie?.direct : kie?.manual) : Boolean(kie);
    models.photo = { ...(livePhoto ? kie.model : { mode: 'unavailable' }), templates: [KIE_SOLO_TEMPLATE] };
  }
  const allImagesKie = Boolean(kie && !adapters.image && env.KIE_ALL_IMAGES !== 'false');
  if (allImagesKie) {
    models.image = { ...kie.model };
    models.photo = { ...kie.model, templates: ['*'] };
  }
  if (demoPromptSift && !screeners.promptSift) {
    try {
      screeners.promptSift = promptSiftAdapter(env);
    } catch {
      // The generation guard rejects unscreened text while other routes stay available.
    }
  }
  if ((adapters.image || adapters.video || adapters.checkout) && !(googleAuth || auth)) {
    throw new Error('Live providers require account verification.');
  }
  const checkoutWebhookSecret = env.CHECKOUT_WEBHOOK_SECRET;
  if (adapters.checkout && !checkoutWebhookSecret) throw new Error('A checkout webhook secret is required.');
  const waffoMode = env.WAFFO_MODE || null;
  if (waffoMode && (!['test', 'live'].includes(waffoMode) || adapters.checkout || !googleAuth)) {
    throw new Error('Waffo checkout requires Test or Live Mode, Google sign-in, and no generic checkout adapter.');
  }

  const waffoProductIds = {
    'photo-1': env.WAFFO_PRODUCT_PHOTO_1,
    'photo-3': env.WAFFO_PRODUCT_PHOTO_3,
    'photo-12': env.WAFFO_PRODUCT_PHOTO_12,
    video: env.WAFFO_PRODUCT_VIDEO,
    'video-hd': env.WAFFO_PRODUCT_VIDEO_HD,
  };
  const waffoStoreId = env.WAFFO_STORE_ID?.trim();
  const waffo = waffoMode ? createWaffoCheckoutProvider({
    merchantId: env.WAFFO_MERCHANT_ID,
    privateKey: env.WAFFO_PRIVATE_KEY,
    storeId: waffoStoreId,
    storeSlug: env.WAFFO_STORE_SLUG?.trim(),
    productIds: waffoProductIds,
    webhookPublicKey: env.WAFFO_WEBHOOK_PUBLIC_KEY,
    mode: waffoMode,
  }) : null;
  const packs = {
    'photo-1': { id: 'photo-1', priceCents: 199, credits: 1, creditKind: 'image' },
    'photo-3': { id: 'photo-3', priceCents: 499, credits: 3, creditKind: 'image' },
    'photo-12': { id: 'photo-12', priceCents: 990, credits: 12, creditKind: 'image' },
    video: {
      id: 'video', credits: 1, creditKind: 'video',
      priceCents: numberSetting(env.VIDEO_PRICE_CENTS, 499, 1, Number.MAX_SAFE_INTEGER),
    },
    'video-hd': {
      id: 'video-hd', credits: 1, creditKind: 'video-hd',
      priceCents: numberSetting(env.VIDEO_HD_PRICE_CENTS, 999, 1, Number.MAX_SAFE_INTEGER),
    },
  };
  return {
    mode, reviewEnabled, publicOrigin, auth, googleAuth, adapters, checkoutWebhookSecret,
    waffo, waffoMode, waffoStoreId, waffoProductIds, packs,
    models, kie, allImagesKie, kieOutputScreen, demoPromptSift, reviewBucket, reviewers, ...screeners,
    otpSecret: env.AUTH_OTP_SECRET || env.AUTH_EMAIL_API_KEY,
  };
}

export async function callProvider(provider, payload) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (provider.key) headers.Authorization = 'Bearer ' + provider.key;
  let response;
  try {
    response = await fetch(provider.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(provider.timeoutMs),
    });
  } catch {
    throw new HttpError(502, 'provider_unavailable', 'The service is unavailable. Please try again.');
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new HttpError(502, 'provider_failed', 'The service returned an error. Please try again.');
  }
  try {
    return parseObject(await readText(response, 128 * 1024));
  } catch {
    throw new HttpError(502, 'invalid_provider_response', 'The service returned an invalid result. Please try again.');
  }
}

export function providerUrl(value) {
  try {
    if (typeof value !== 'string' || value.length > 4096) throw new Error('Invalid URL.');
    return safeUrl(value).href;
  } catch {
    throw new HttpError(502, 'invalid_provider_response', 'The service returned an invalid result URL.');
  }
}
