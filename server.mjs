import { createServer } from 'node:http';
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWaffoCheckoutProvider, WaffoError } from './waffo.mjs';
import { createEmailAuth, EmailDeliveryError } from './email-auth.mjs';
import { renderRobotsTxt, renderSitemapXml, renderSsrPage } from './public/seo.js';

const root = fileURLToPath(new URL('./', import.meta.url));
const publicRoot = resolve(root, 'public');
const envFile = resolve(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;
const statePath = resolve(root, env.STUDIO_STATE_FILE || '.data/state.json');
const publicOrigin = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : '';
const studioMode = env.STUDIO_MODE || 'demo';
const emailAuth = createEmailAuth(env);
const day = 24 * 60 * 60 * 1000;
const cookieName = 'santa_studio_session';
const maxPhotoBytes = 10 * 1024 * 1024;
const maxImageRequest = 4 * Math.ceil(maxPhotoBytes / 3) * 4 + 64 * 1024;
const loginCodeLifetime = 10 * 60 * 1000;
const loginResendDelay = 5 * 1000;
const maxLoginAttempts = 5;
const maxPendingLoginCodes = 512;
const idPattern = /^[0-9a-f-]{36}$/i;
const providerTimeout = Number(env.PROVIDER_TIMEOUT_MS || 120_000);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
};

const packs = {
  'photo-1': { id: 'photo-1', priceCents: 199, credits: 1, creditKind: 'image' },
  'photo-3': { id: 'photo-3', priceCents: 499, credits: 3, creditKind: 'image' },
  'photo-12': { id: 'photo-12', priceCents: 990, credits: 12, creditKind: 'image' },
  video: {
    id: 'video',
    priceCents: Number(env.VIDEO_PRICE_CENTS || 499),
    credits: 1,
    creditKind: 'video',
  },
  'video-hd': {
    id: 'video-hd',
    priceCents: Number(env.VIDEO_HD_PRICE_CENTS || 999),
    credits: 1,
    creditKind: 'video-hd',
  },
};

const waffoProductIds = {
  'photo-1': env.WAFFO_PRODUCT_PHOTO_1,
  'photo-3': env.WAFFO_PRODUCT_PHOTO_3,
  'photo-12': env.WAFFO_PRODUCT_PHOTO_12,
  video: env.WAFFO_PRODUCT_VIDEO,
  'video-hd': env.WAFFO_PRODUCT_VIDEO_HD,
};

function adapterFor(prefix) {
  const endpoint = env[prefix + '_ENDPOINT'];
  if (!endpoint) return null;
  const url = new URL(endpoint);
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(isLoopback && url.protocol === 'http:')) {
    throw new Error(prefix + '_ENDPOINT requires HTTPS or loopback HTTP.');
  }
  if (url.username || url.password) throw new Error(prefix + '_ENDPOINT cannot contain credentials.');
  return { url, key: env[prefix + '_API_KEY'] };
}

const adapters = {
  image: adapterFor('IMAGE'),
  video: adapterFor('VIDEO'),
  checkout: adapterFor('CHECKOUT'),
};

if (studioMode !== 'demo' && studioMode !== 'production') {
  throw new Error('STUDIO_MODE must be demo or production.');
}
if (studioMode === 'production' && !publicOrigin.startsWith('https://')) {
  throw new Error('Production requires an HTTPS PUBLIC_ORIGIN.');
}
if ((adapters.image || adapters.video || adapters.checkout) && !emailAuth) {
  throw new Error('Live generation and checkout require an email delivery adapter.');
}
if (adapters.checkout && (!publicOrigin || !env.CHECKOUT_WEBHOOK_SECRET)) {
  throw new Error('Live checkout requires PUBLIC_ORIGIN and CHECKOUT_WEBHOOK_SECRET.');
}
if (!Number.isSafeInteger(providerTimeout) || providerTimeout < 1000 || providerTimeout > 600_000) {
  throw new Error('PROVIDER_TIMEOUT_MS must be an integer between 1000 and 600000.');
}
if ([packs.video, packs['video-hd']].some(({ priceCents }) => {
  return !Number.isSafeInteger(priceCents) || priceCents < 1;
})) {
  throw new Error('Video prices must be positive whole numbers in cents.');
}

if (env.WAFFO_MODE && env.WAFFO_MODE !== 'test') {
  throw new Error('WAFFO_MODE must be test or blank.');
}
if (env.WAFFO_MODE && adapters.checkout) {
  throw new Error('Configure either WAFFO_MODE or CHECKOUT_ENDPOINT.');
}
const loopbackOrigin = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
if (env.WAFFO_MODE && !publicOrigin.startsWith('https://') && !loopbackOrigin.test(publicOrigin)) {
  throw new Error('Waffo Test Mode requires an HTTPS PUBLIC_ORIGIN or loopback HTTP.');
}
const waffo = env.WAFFO_MODE === 'test' ? createWaffoCheckoutProvider({
  merchantId: env.WAFFO_MERCHANT_ID,
  privateKey: env.WAFFO_PRIVATE_KEY,
  storeId: env.WAFFO_STORE_ID,
  webhookPublicKey: env.WAFFO_WEBHOOK_PUBLIC_KEY,
  productIds: waffoProductIds,
}) : null;

const state = loadState();
state.accounts ??= {};
mkdirSync(dirname(statePath), { recursive: true, mode: 0o700 });
accessSync(dirname(statePath), constants.W_OK);
const activeJobs = new Map();
const activeCheckouts = new Map();
const loginCodes = new Map();
const emailCooldowns = new Map();

function loadState() {
  try {
    return JSON.parse(readFileSync(statePath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { sessions: {}, orders: {} };
  }
}

function saveState() {
  mkdirSync(dirname(statePath), { recursive: true, mode: 0o700 });
  const temporaryPath = statePath + '.tmp';
  writeFileSync(temporaryPath, JSON.stringify(state), { mode: 0o600 });
  renameSync(temporaryPath, statePath);
}

function sessionAccount(session) {
  return session.accountEmail && Object.hasOwn(state.accounts, session.accountEmail)
    ? state.accounts[session.accountEmail]
    : null;
}

function verifiedAccount(session) {
  const account = sessionAccount(session);
  if (!account) throw new RequestError(401, 'sign_in_required', 'Verify your email to continue.');
  return account;
}

function usableBatch(batch, live) {
  return (batch.source === 'live') === live && batch.remaining > 0 && batch.expiresAt > Date.now();
}

function availableCredits(session, kind, live) {
  const wallet = live ? sessionAccount(session) : session;
  return wallet?.batches.reduce((total, batch) => {
    return batch.kind === kind && usableBatch(batch, live) ? total + batch.remaining : total;
  }, 0) ?? 0;
}

function unreserve(session, reservation) {
  const wallet = reservation.accountEmail ? state.accounts[reservation.accountEmail] : session;
  if (reservation.free && !reservation.videoPreview) wallet.freeUsed = false;
  if (reservation.batchId) {
    const batch = wallet.batches.find((item) => item.id === reservation.batchId);
    if (batch) batch.remaining += 1;
  }
}

// A restarted server cannot finish a request it had reserved credits for.
let recovered = false;
for (const session of Object.values(state.sessions)) {
  for (const reservation of Object.values(session.reservations ?? {})) {
    unreserve(session, reservation);
    recovered = true;
  }
  session.reservations = {};
}
if (recovered) saveState();

class RequestError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function json(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(payload));
}

function getSession(request, response) {
  const cookies = request.headers.cookie?.split(';') ?? [];
  const cookie = cookies.find((entry) => entry.trim().startsWith(cookieName + '='));
  const cookieId = cookie?.trim().slice(cookieName.length + 1);
  if (cookieId && idPattern.test(cookieId) && Object.hasOwn(state.sessions, cookieId)) {
    return state.sessions[cookieId];
  }

  const session = {
    id: randomUUID(),
    email: null,
    batches: [],
    freeUsed: false,
    reservations: {},
    completed: {},
  };
  state.sessions[session.id] = session;
  saveState();
  const secure = publicOrigin.startsWith('https:') ? '; Secure' : '';
  response.setHeader('Set-Cookie',
    cookieName + '=' + session.id + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000' + secure);
  return session;
}

function sessionView(session) {
  const account = sessionAccount(session);
  const imageLive = !!adapters.image;
  const videoLive = !!adapters.video;
  const videoHdCredits = availableCredits(session, 'video-hd', videoLive);
  return {
    email: emailAuth ? account?.email ?? null : session.email,
    credits: availableCredits(session, 'image', imageLive),
    videoCredits: availableCredits(session, 'video', videoLive) + videoHdCredits,
    videoHdCredits,
    freeAvailable: imageLive ? !!account && !account.freeUsed : !session.freeUsed,
    modes: {
      image: adapters.image ? 'live' : 'demo',
      video: adapters.video ? 'live' : 'demo',
      checkout: waffo ? 'test' : adapters.checkout ? 'live' : studioMode === 'production' ? 'unavailable' : 'demo',
      auth: emailAuth ? 'live' : studioMode === 'production' ? 'unavailable' : 'demo',
    },
  };
}

async function bodyText(request, limit) {
  if (Number(request.headers['content-length']) > limit) {
    request.resume();
    throw new RequestError(413, 'payload_too_large', 'The upload is too large.');
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw new RequestError(413, 'payload_too_large', 'The upload is too large.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseObject(source) {
  let input;
  try {
    input = JSON.parse(source);
  } catch {
    throw new RequestError(400, 'invalid_json', 'Send a valid JSON object.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new RequestError(400, 'invalid_json', 'Send a valid JSON object.');
  }
  return input;
}

async function inputJson(request, limit = 32 * 1024) {
  if (!(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
    throw new RequestError(415, 'invalid_content_type', 'Send Content-Type application/json.');
  }
  return parseObject(await bodyText(request, limit));
}

function enforceOrigin(request) {
  const origin = request.headers.origin;
  const serverOrigin = publicOrigin || 'http://' + request.headers.host;
  if (origin && origin !== serverOrigin) {
    throw new RequestError(403, 'invalid_origin', 'Requests must come from this website.');
  }
}

function loginEmail(input) {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new RequestError(422, 'invalid_email', 'Enter a valid email address.');
  }
  return email;
}

async function startLogin(session, input) {
  if (!emailAuth && studioMode === 'production') {
    throw new RequestError(503, 'auth_unavailable', 'Email sign-in is not configured.');
  }
  const email = loginEmail(input);
  const now = Date.now();
  const previous = loginCodes.get(session.id);
  if (previous?.resendAt > now) {
    throw new RequestError(429, 'resend_cooldown', 'Wait a moment before requesting another code.', {
      retryAfterSeconds: Math.ceil((previous.resendAt - now) / 1000),
    });
  }

  for (const [id, challenge] of loginCodes) {
    if (challenge.expiresAt <= now) loginCodes.delete(id);
  }
  if (emailAuth) {
    for (const [address, readyAt] of emailCooldowns) {
      if (readyAt <= now) emailCooldowns.delete(address);
    }
    const readyAt = emailCooldowns.get(email);
    if (readyAt) {
      throw new RequestError(429, 'resend_cooldown', 'Wait before requesting another code for this email.', {
        retryAfterSeconds: Math.ceil((readyAt - now) / 1000),
      });
    }
    if (emailCooldowns.size >= maxPendingLoginCodes) {
      throw new RequestError(429, 'auth_busy', 'Sign-in is busy. Please try again shortly.');
    }
  }
  loginCodes.delete(session.id);
  if (loginCodes.size >= maxPendingLoginCodes) {
    loginCodes.delete(loginCodes.keys().next().value);
  }

  let code;
  do {
    code = String(randomInt(1_000_000)).padStart(6, '0');
  } while (code === previous?.code);
  const resendDelay = emailAuth ? 60_000 : loginResendDelay;
  const challenge = {
    email,
    code,
    expiresAt: now + loginCodeLifetime,
    resendAt: now + resendDelay,
    attempts: 0,
    pending: !!emailAuth,
  };
  loginCodes.set(session.id, challenge);
  if (emailAuth) {
    emailCooldowns.set(email, challenge.resendAt);
    try {
      await emailAuth.sendCode(email, code);
      challenge.pending = false;
    } catch (error) {
      if (loginCodes.get(session.id) === challenge) {
        if (previous?.expiresAt > Date.now()) loginCodes.set(session.id, previous);
        else loginCodes.delete(session.id);
      }
      emailCooldowns.delete(email);
      if (error instanceof EmailDeliveryError) {
        throw new RequestError(502, 'email_delivery_failed', 'The code could not be sent. Try again shortly.');
      }
      throw error;
    }
  }
  return {
    demo: !emailAuth,
    email,
    ...(!emailAuth && { code }),
    expiresInSeconds: loginCodeLifetime / 1000,
    resendInSeconds: resendDelay / 1000,
  };
}

function verifyLogin(session, input) {
  const email = loginEmail(input);
  const code = typeof input.code === 'string' ? input.code.trim() : '';
  if (!/^\d{6}$/.test(code)) {
    throw new RequestError(422, 'invalid_code', 'Enter the six-digit verification code.');
  }

  const challenge = loginCodes.get(session.id);
  if (!challenge || challenge.expiresAt <= Date.now()) {
    loginCodes.delete(session.id);
    throw new RequestError(422, 'code_expired', 'Request a new verification code.');
  }
  if (challenge.pending) {
    throw new RequestError(409, 'code_pending', 'Wait for the verification email.');
  }
  if (challenge.attempts >= maxLoginAttempts) {
    throw new RequestError(429, 'code_attempts', 'Too many attempts. Request a new verification code.');
  }
  if (challenge.email !== email || !timingSafeEqual(Buffer.from(code), Buffer.from(challenge.code))) {
    challenge.attempts += 1;
    if (challenge.attempts >= maxLoginAttempts) {
      throw new RequestError(429, 'code_attempts', 'Too many attempts. Request a new verification code.');
    }
    throw new RequestError(422, 'invalid_code', 'This verification code is incorrect.');
  }

  loginCodes.delete(session.id);
  session.email = email;
  if (emailAuth) {
    state.accounts[email] ??= { email, batches: [], freeUsed: false, checkoutRequests: {} };
    session.accountEmail = email;
  }
  saveState();
  return sessionView(session);
}

function sameSignature(actual, expected) {
  if (typeof actual !== 'string' || !/^[0-9a-f]{64}$/i.test(actual)) return false;
  return timingSafeEqual(Buffer.from(actual, 'hex'), expected);
}

async function paymentWebhook(request, response) {
  if (!adapters.checkout) {
    throw new RequestError(404, 'not_found', 'The payment webhook is disabled.');
  }
  const source = await bodyText(request, 32 * 1024);
  const hmac = createHmac('sha256', env.CHECKOUT_WEBHOOK_SECRET).update(source).digest();
  const supplied = request.headers['x-studio-signature']?.replace(/^sha256=/i, '');
  if (!sameSignature(supplied, hmac)) {
    throw new RequestError(401, 'invalid_signature', 'Payment verification failed.');
  }
  const event = parseObject(source);
  const order = idPattern.test(event.orderId || '') && state.orders[event.orderId];
  if (!order || order.provider || event.status !== 'paid' || event.amountCents !== order.pack.priceCents || event.currency !== 'USD') {
    throw new RequestError(400, 'invalid_payment', 'The payment does not match an open order.');
  }

  fulfillOrder(order);
  json(response, 200, { received: true });
}

function fulfillOrder(order, providerOrderId) {
  if (order.paid) return;
  const wallet = order.accountEmail ? state.accounts[order.accountEmail] : state.sessions[order.sessionId];
  const funding = order.provider === 'waffo-test' ? 'test' : 'live';
  addCredits(wallet, order.pack, funding);
  order.paid = true;
  if (providerOrderId) order.providerOrderId = providerOrderId;
  try {
    saveState();
  } catch (error) {
    wallet.batches.pop();
    order.paid = false;
    delete order.providerOrderId;
    throw error;
  }
}

async function waffoWebhook(request, response) {
  if (!waffo) {
    throw new RequestError(404, 'not_found', 'The Waffo webhook is disabled.');
  }
  const source = await bodyText(request, 128 * 1024);
  const event = waffo.verifyWebhook(source, request.headers['x-waffo-signature']);
  if (event) {
    const order = idPattern.test(event.orderId) && state.orders[event.orderId];
    if (order?.provider !== 'waffo-test' || event.productId !== order.productId ||
        event.amountCents !== order.pack.priceCents || event.currency !== order.currency ||
        (order.paid && event.providerOrderId !== order.providerOrderId)) {
      throw new RequestError(400, 'invalid_payment', 'The Waffo payment does not match the order.');
    }
    fulfillOrder(order, event.providerOrderId);
  }
  json(response, 200, { received: true });
}

function textField(input, limit) {
  return typeof input === 'string' ? input.trim().slice(0, limit) : '';
}

function validatePhoto(photo) {
  if (!photo || typeof photo.dataUrl !== 'string') {
    throw new RequestError(422, 'invalid_photo', 'Each photo must be JPG, PNG, or WebP.');
  }
  const match = /^data:image\/(jpeg|png|webp);base64,([a-z0-9+/=]+)$/i.exec(photo.dataUrl);
  if (!match || match[2].length % 4 !== 0 || !/^[a-z0-9+/]*={0,2}$/i.test(match[2])) {
    throw new RequestError(422, 'invalid_photo', 'Each photo must be JPG, PNG, or WebP.');
  }
  if (match[2].length > 4 * Math.ceil(maxPhotoBytes / 3)) {
    throw new RequestError(422, 'photo_too_large', 'Each photo must be 10 MB or less.');
  }
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > maxPhotoBytes) {
    throw new RequestError(422, 'photo_too_large', 'Each photo must be 10 MB or less.');
  }
  const signature = bytes.subarray(0, 8).toString('hex');
  const mime = match[1].toLowerCase();
  const matchesFormat = {
    jpeg: signature.startsWith('ffd8ff'),
    png: signature === '89504e470d0a1a0a',
    webp: bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP',
  };
  if (!matchesFormat[mime]) {
    throw new RequestError(422, 'invalid_photo', 'The file content does not match its photo format.');
  }
  return { name: textField(photo.name, 160), dataUrl: photo.dataUrl };
}

function generationInput(input) {
  const tool = textField(input.tool, 60);
  const template = textField(input.template, 140);
  const ratio = textField(input.ratio, 12);
  if (!tool || !template || !/^[1-9]\d?:[1-9]\d?$/.test(ratio)) {
    throw new RequestError(422, 'invalid_settings', 'Select a tool, template and valid aspect ratio.');
  }

  const kind = tool === 'video' || tool === 'santa-video' ? 'video' : 'image';
  const rawPhotos = input.photos ?? [];
  if (!Array.isArray(rawPhotos) || rawPhotos.length > 4 || (kind === 'image' && rawPhotos.length === 0)) {
    throw new RequestError(422, 'invalid_photo_count', 'Upload one to four photos for this tool.');
  }
  const options = input.options ?? {};
  if (typeof options !== 'object' || Array.isArray(options) || JSON.stringify(options).length > 16_384) {
    throw new RequestError(422, 'invalid_settings', 'Check the tool settings.');
  }
  return {
    kind,
    tool,
    template,
    ratio,
    description: textField(input.description, 300),
    photos: rawPhotos.map(validatePhoto),
    options,
  };
}

function reserveCredit(session, { kind, options }, live) {
  const wallet = live ? verifiedAccount(session) : session;
  const accountEmail = live ? wallet.email : undefined;
  const hd = kind === 'video' && /^(720p?|hd)$/i.test(options.quality || '');
  const creditKind = hd ? 'video-hd' : kind;
  const batch = wallet.batches.find((item) => item.kind === creditKind && usableBatch(item, live))
    ?? (kind === 'video' && !hd
      ? wallet.batches.find((item) => item.kind === 'video-hd' && usableBatch(item, live))
      : undefined);
  if (batch) {
    batch.remaining -= 1;
    return { batchId: batch.id, free: false, accountEmail };
  }
  if (kind === 'image' && !wallet.freeUsed) {
    wallet.freeUsed = true;
    return { free: true, accountEmail };
  }
  if (kind === 'video' && !live) return { free: true, videoPreview: true };
  throw new RequestError(402, 'insufficient_credits', 'Choose a pack to continue generating.');
}

async function callAdapter(adapter, payload) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (adapter.key) headers.Authorization = 'Bearer ' + adapter.key;
  let upstream;
  try {
    upstream = await fetch(adapter.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(providerTimeout),
      redirect: 'error',
    });
  } catch {
    throw new RequestError(502, 'provider_unavailable', 'The service is unavailable. Please try again.');
  }
  if (!upstream.ok || !upstream.body) {
    await upstream.body?.cancel().catch(() => {});
    throw new RequestError(502, 'provider_failed', 'The service returned an error. Please try again.');
  }
  const reader = upstream.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 128 * 1024) {
        await reader.cancel();
        throw new Error('Oversized adapter response');
      }
      chunks.push(chunk.value);
    }
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Invalid adapter response');
    return result;
  } catch {
    throw new RequestError(502, 'invalid_provider_response', 'The service returned an invalid result. Please try again.');
  }
}

function providerUrl(source) {
  try {
    if (typeof source !== 'string' || source.length > 4096) throw new Error('Invalid URL');
    const url = new URL(source);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol === 'https:' || (loopback && url.protocol === 'http:')) {
      if (!url.username && !url.password) return url.href;
    }
  } catch {
    // Fall through to the uniform adapter error.
  }
  throw new RequestError(502, 'invalid_provider_response', 'The service returned an invalid result URL.');
}

async function runGeneration(session, key, generation, simulateFailure) {
  const adapter = adapters[generation.kind];
  const reservation = reserveCredit(session, generation, !!adapter);
  session.reservations[key] = reservation;
  try {
    saveState();
  } catch (error) {
    unreserve(session, reservation);
    delete session.reservations[key];
    throw error;
  }

  const result = { demo: !adapter, kind: generation.kind, watermarked: reservation.free, accountEmail: reservation.accountEmail };
  try {
    if (!adapter && simulateFailure) {
      throw new RequestError(503, 'demo_failure', 'Demo generation failed. Please try again.');
    }
    if (adapter) {
      const upstream = await callAdapter(adapter, {
        ...generation,
        requestId: session.id + ':' + key,
        watermarked: result.watermarked,
      });
      result.resultUrl = providerUrl(upstream.resultUrl);
      if (upstream.downloadUrl) result.downloadUrl = providerUrl(upstream.downloadUrl);
    }
    session.completed[key] = result;
    const completedKeys = Object.keys(session.completed);
    if (completedKeys.length > 24) delete session.completed[completedKeys[0]];
    return result;
  } catch (error) {
    unreserve(session, reservation);
    throw error;
  } finally {
    delete session.reservations[key];
    saveState();
  }
}

function addCredits(wallet, pack, source) {
  wallet.batches.push({
    id: randomUUID(),
    kind: pack.creditKind,
    remaining: pack.credits,
    expiresAt: Date.now() + 365 * day,
    source,
  });
}

async function startWaffoCheckout(session, pack, requestId) {
  session.waffoCheckouts ??= {};
  let orderId = session.waffoCheckouts[requestId];
  if (!orderId) {
    const productId = waffoProductIds[pack.id];
    if (!productId) {
      throw new RequestError(503, 'checkout_product_missing', 'This pack is not configured for Waffo test checkout.');
    }
    orderId = randomUUID();
    session.waffoCheckouts[requestId] = orderId;
    state.orders[orderId] = {
      sessionId: session.id,
      pack,
      provider: 'waffo-test',
      productId,
      currency: 'USD',
      paid: false,
      createdAt: Date.now(),
    };
    try {
      saveState();
    } catch (error) {
      delete state.orders[orderId];
      delete session.waffoCheckouts[requestId];
      throw error;
    }
  }

  const order = state.orders[orderId];
  if (order.pack.id !== pack.id || Date.now() - order.createdAt >= day ||
      (order.checkoutExpiresAt && Date.now() >= order.checkoutExpiresAt)) {
    throw new RequestError(409, 'checkout_request_conflict', 'Start a new checkout for this pack.');
  }
  if (order.checkoutUrl) return { orderId, checkoutUrl: order.checkoutUrl };

  let pending = activeCheckouts.get(orderId);
  if (!pending) {
    pending = waffo.createCheckout({
      orderId,
      productId: order.productId,
      amountCents: order.pack.priceCents,
      currency: order.currency,
      buyerIdentity: session.id,
      returnUrl: publicOrigin + '/?checkout=returned&order=' + orderId,
    }).then(({ checkoutUrl, expiresAt }) => {
      order.checkoutUrl = checkoutUrl;
      order.checkoutExpiresAt = Date.parse(expiresAt);
      try {
        saveState();
      } catch (error) {
        delete order.checkoutUrl;
        delete order.checkoutExpiresAt;
        throw error;
      }
      return { orderId, checkoutUrl };
    }).finally(() => activeCheckouts.delete(orderId));
    activeCheckouts.set(orderId, pending);
  }
  return await pending;
}

async function startLiveCheckout(session, pack, requestId) {
  const account = verifiedAccount(session);
  const kind = pack.creditKind === 'image' ? 'image' : 'video';
  if (!adapters[kind]) {
    throw new RequestError(503, 'generation_unavailable', 'Live generation is not configured for this pack.');
  }
  let orderId = account.checkoutRequests[requestId];
  if (!orderId) {
    orderId = randomUUID();
    account.checkoutRequests[requestId] = orderId;
    state.orders[orderId] = { sessionId: session.id, accountEmail: account.email, pack, paid: false, createdAt: Date.now() };
    try {
      saveState();
    } catch (error) {
      delete account.checkoutRequests[requestId];
      delete state.orders[orderId];
      throw error;
    }
  }
  const order = state.orders[orderId];
  if (order.pack.id !== pack.id || Date.now() - order.createdAt >= day) {
    throw new RequestError(409, 'checkout_request_conflict', 'Start a new checkout for this pack.');
  }
  if (order.checkoutUrl) return { orderId, checkoutUrl: order.checkoutUrl };

  let pending = activeCheckouts.get(orderId);
  if (!pending) {
    pending = callAdapter(adapters.checkout, {
      orderId,
      pack: pack.id,
      amountCents: pack.priceCents,
      currency: 'USD',
      returnUrl: publicOrigin + '/?checkout=returned&order=' + orderId,
      cancelUrl: publicOrigin + '/pricing?checkout=cancelled',
      webhookUrl: publicOrigin + '/api/payment/webhook',
    }).then((upstream) => {
      order.checkoutUrl = providerUrl(upstream.checkoutUrl);
      try {
        saveState();
      } catch (error) {
        delete order.checkoutUrl;
        throw error;
      }
      return { orderId, checkoutUrl: order.checkoutUrl };
    }).finally(() => activeCheckouts.delete(orderId));
    activeCheckouts.set(orderId, pending);
  }
  return await pending;
}

async function checkout(request, response, session) {
  const input = await inputJson(request);
  const pack = typeof input.pack === 'string' && Object.hasOwn(packs, input.pack)
    ? packs[input.pack]
    : null;
  if (!pack) throw new RequestError(422, 'invalid_pack', 'Select a valid pack.');
  const requestId = typeof input.requestId === 'string' && idPattern.test(input.requestId)
    ? input.requestId : randomUUID();

  if (waffo) {
    json(response, 200, { demo: false, ...await startWaffoCheckout(session, pack, requestId) });
    return;
  }
  if (adapters.checkout) {
    json(response, 200, { demo: false, ...await startLiveCheckout(session, pack, requestId) });
    return;
  }
  if (studioMode === 'production') {
    throw new RequestError(503, 'checkout_unavailable', 'Checkout is not configured.');
  }
  if (input.confirm !== true) {
    json(response, 200, { demo: true, requiresConfirmation: true, pack });
    return;
  }
  const orderKey = session.id + ':' + requestId;
  if (!state.orders[orderKey]) {
    addCredits(session, pack, 'demo');
    state.orders[orderKey] = { sessionId: session.id, pack, paid: true };
    try {
      saveState();
    } catch (error) {
      session.batches.pop();
      delete state.orders[orderKey];
      throw error;
    }
  }
  json(response, 200, { demo: true, session: sessionView(session) });
}

async function api(request, response, pathname) {
  if (request.method === 'GET' && pathname === '/api/health') {
    json(response, 200, { status: 'ok' });
    return;
  }
  if (request.method === 'POST' && pathname === '/api/payment/waffo/webhook') {
    await waffoWebhook(request, response);
    return;
  }
  if (request.method === 'POST' && pathname === '/api/payment/webhook') {
    await paymentWebhook(request, response);
    return;
  }
  if (request.method === 'POST') enforceOrigin(request);
  const session = getSession(request, response);

  try {
    if (request.method === 'GET' && pathname === '/api/session') {
      json(response, 200, sessionView(session));
      return;
    }

    if (request.method === 'POST' && pathname === '/api/login/start') {
      json(response, 200, await startLogin(session, await inputJson(request)));
      return;
    }

    if (request.method === 'POST' && pathname === '/api/login') {
      json(response, 200, verifyLogin(session, await inputJson(request)));
      return;
    }

    if (request.method === 'POST' && pathname === '/api/logout') {
      loginCodes.delete(session.id);
      session.email = null;
      delete session.accountEmail;
      saveState();
      json(response, 200, sessionView(session));
      return;
    }

    if (request.method === 'POST' && pathname === '/api/generate') {
      const input = await inputJson(request, maxImageRequest);
      const key = typeof input.requestId === 'string' && idPattern.test(input.requestId)
        ? input.requestId
        : randomUUID();
      const jobKey = session.id + ':' + key;
      let result = session.completed[key];
      if (!result) {
        let job = activeJobs.get(jobKey);
        if (!job) {
          job = runGeneration(session, key, generationInput(input), input.simulateFailure === true);
          activeJobs.set(jobKey, job);
        }
        try {
          result = await job;
        } finally {
          activeJobs.delete(jobKey);
        }
      }
      const { accountEmail, ...output } = result;
      if (!result.demo && (!accountEmail || accountEmail !== sessionAccount(session)?.email)) {
        throw new RequestError(404, 'not_found', 'This generation could not be found.');
      }
      json(response, 200, { ...output, session: sessionView(session) });
      return;
    }

    if (request.method === 'POST' && pathname === '/api/checkout') {
      await checkout(request, response, session);
      return;
    }

    const checkoutOrder = /^\/api\/checkout\/([0-9a-f-]{36})$/i.exec(pathname);
    if (request.method === 'GET' && checkoutOrder) {
      const order = state.orders[checkoutOrder[1]];
      const authorized = order?.accountEmail
        ? order.accountEmail === sessionAccount(session)?.email
        : order?.sessionId === session.id;
      if (!authorized) {
        throw new RequestError(404, 'not_found', 'This checkout order could not be found.');
      }
      json(response, 200, { status: order.paid ? 'paid' : 'pending', session: sessionView(session) });
      return;
    }

    throw new RequestError(404, 'not_found', 'The endpoint does not exist.');
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    json(response, error.status, {
      error: error.message,
      code: error.code,
      session: sessionView(session),
      ...error.details,
    });
  }
}

function requestOrigin(request) {
  if (publicOrigin) return publicOrigin;
  const rawHost = request.headers.host;
  if (rawHost) {
    const proto = request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    return `${proto}://${rawHost}`;
  }
  const boundPort = server.address()?.port || port;
  return `http://${host}:${boundPort}`;
}

function staticCacheControl(pathname) {
  if (pathname.startsWith('/assets/')) return 'public, max-age=604800';
  if (studioMode === 'production' && (pathname.endsWith('.css') || pathname.endsWith('.js'))) {
    return 'public, max-age=3600';
  }
  return 'no-cache';
}

async function serveFile(request, response, pathname, search) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw new RequestError(405, 'method_not_allowed', 'Use GET or HEAD for pages.');
  }

  const origin = requestOrigin(request);
  if (pathname === '/robots.txt') {
    const body = Buffer.from(renderRobotsTxt(origin));
    response.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
    return;
  }

  if (pathname === '/sitemap.xml') {
    const body = Buffer.from(renderSitemapXml(origin));
    response.writeHead(200, {
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
    return;
  }

  if (pathname === '/index.html') {
    response.writeHead(301, {
      Location: '/' + search,
      'Cache-Control': 'no-cache',
    });
    response.end();
    return;
  }

  const file = resolve(publicRoot, '.' + pathname);
  if (file !== publicRoot && !file.startsWith(publicRoot + sep)) {
    throw new RequestError(404, 'not_found', 'The page does not exist.');
  }

  const hasExtension = file !== publicRoot && Boolean(extname(file));
  if (hasExtension) {
    let contents;
    try {
      contents = await readFile(file);
    } catch (error) {
      if (!['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) throw error;
      throw new RequestError(404, 'not_found', 'The file does not exist.');
    }
    response.writeHead(200, {
      'Content-Type': mimeTypes[extname(file)] || 'application/octet-stream',
      'Content-Length': contents.length,
      'Cache-Control': staticCacheControl(pathname),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    response.end(request.method === 'HEAD' ? undefined : contents);
    return;
  }

  const { status, html } = renderSsrPage({ pathname, search, origin });
  const body = Buffer.from(html);
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

const host = env.HOST || '127.0.0.1';
const port = Number(env.PORT || 4173);
const server = createServer(async (request, response) => {
  try {
    let parsed;
    let pathname;
    try {
      parsed = new URL(request.url, 'http://localhost');
      pathname = decodeURIComponent(parsed.pathname);
    } catch {
      throw new RequestError(400, 'invalid_path', 'The URL path is invalid.');
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      await api(request, response, pathname);
      return;
    }
    await serveFile(request, response, pathname, parsed.search);
  } catch (error) {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    if (error instanceof RequestError || error instanceof WaffoError) {
      json(response, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('Server request failed:', error.code || error.name);
    json(response, 500, { error: 'The local server could not complete the request.', code: 'server_error' });
  }
});
server.listen(port, host, () => {
  console.log(`Santa Studio is running on http://${host}:${server.address().port}`);
});
