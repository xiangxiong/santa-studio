import { createServer } from 'node:http';
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./', import.meta.url));
const publicRoot = resolve(root, 'public');
const envFile = resolve(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;
const statePath = resolve(root, env.STUDIO_STATE_FILE || '.data/state.json');
const publicOrigin = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : '';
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

const state = loadState();
const activeJobs = new Map();
const loginCodes = new Map();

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

function availableCredits(session, kind) {
  return session.batches.reduce((total, batch) => {
    return batch.kind === kind && batch.expiresAt > Date.now() ? total + batch.remaining : total;
  }, 0);
}

function unreserve(session, reservation) {
  if (reservation.free && !reservation.videoPreview) session.freeUsed = false;
  if (reservation.batchId) {
    const batch = session.batches.find((item) => item.id === reservation.batchId);
    if (batch) batch.remaining += 1;
  }
}

// A restarted server cannot finish a request it had reserved credits for.
let recovered = false;
for (const session of Object.values(state.sessions)) {
  for (const reservation of Object.values(session.reservations)) {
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
  return {
    email: session.email,
    credits: availableCredits(session, 'image'),
    videoCredits: availableCredits(session, 'video') + availableCredits(session, 'video-hd'),
    videoHdCredits: availableCredits(session, 'video-hd'),
    freeAvailable: !session.freeUsed,
    modes: {
      image: adapters.image ? 'live' : 'demo',
      video: adapters.video ? 'live' : 'demo',
      checkout: adapters.checkout ? 'live' : 'demo',
      auth: 'demo',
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

function startLogin(session, input) {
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
  loginCodes.delete(session.id);
  if (loginCodes.size >= maxPendingLoginCodes) {
    loginCodes.delete(loginCodes.keys().next().value);
  }

  let code;
  do {
    code = String(randomInt(1_000_000)).padStart(6, '0');
  } while (code === previous?.code);
  loginCodes.set(session.id, {
    email,
    code,
    expiresAt: now + loginCodeLifetime,
    resendAt: now + loginResendDelay,
    attempts: 0,
  });
  return {
    demo: true,
    email,
    code,
    expiresInSeconds: loginCodeLifetime / 1000,
    resendInSeconds: loginResendDelay / 1000,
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
  if (!order || event.status !== 'paid' || event.amountCents !== order.pack.priceCents || event.currency !== 'USD') {
    throw new RequestError(400, 'invalid_payment', 'The payment does not match an open order.');
  }

  if (!order.paid) {
    const session = state.sessions[order.sessionId];
    addCredits(session, order.pack);
    order.paid = true;
    saveState();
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

function reserveCredit(session, { kind, options }) {
  const hd = kind === 'video' && /^(720p?|hd)$/i.test(options.quality || '');
  const creditKind = hd ? 'video-hd' : kind;
  const available = (item) => item.remaining > 0 && item.expiresAt > Date.now();
  const batch = session.batches.find((item) => item.kind === creditKind && available(item))
    ?? (kind === 'video' && !hd
      ? session.batches.find((item) => item.kind === 'video-hd' && available(item))
      : undefined);
  if (batch) {
    batch.remaining -= 1;
    return { batchId: batch.id, free: false };
  }
  if (kind === 'image' && !session.freeUsed) {
    session.freeUsed = true;
    return { free: true };
  }
  if (kind === 'video' && !adapters.video) return { free: true, videoPreview: true };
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
  const reservation = reserveCredit(session, generation);
  session.reservations[key] = reservation;
  saveState();

  const adapter = adapters[generation.kind];
  const result = { demo: !adapter, kind: generation.kind, watermarked: reservation.free };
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

function addCredits(session, pack) {
  session.batches.push({
    id: randomUUID(),
    kind: pack.creditKind,
    remaining: pack.credits,
    expiresAt: Date.now() + 365 * day,
  });
}

async function checkout(request, response, session) {
  const input = await inputJson(request);
  const pack = typeof input.pack === 'string' && Object.hasOwn(packs, input.pack)
    ? packs[input.pack]
    : null;
  if (!pack) throw new RequestError(422, 'invalid_pack', 'Select a valid pack.');

  if (!adapters.checkout) {
    if (input.confirm !== true) {
      json(response, 200, { demo: true, requiresConfirmation: true, pack });
      return;
    }
    const requestId = typeof input.requestId === 'string' && idPattern.test(input.requestId)
      ? input.requestId
      : randomUUID();
    const orderKey = session.id + ':' + requestId;
    if (!state.orders[orderKey]) {
      addCredits(session, pack);
      state.orders[orderKey] = { sessionId: session.id, pack, paid: true };
      saveState();
    }
    json(response, 200, { demo: true, session: sessionView(session) });
    return;
  }

  const orderId = randomUUID();
  const order = { sessionId: session.id, pack, paid: false };
  state.orders[orderId] = order;
  saveState();
  const upstream = await callAdapter(adapters.checkout, {
    orderId,
    pack: pack.id,
    amountCents: pack.priceCents,
    currency: 'USD',
    returnUrl: publicOrigin + '/?checkout=returned',
    cancelUrl: publicOrigin + '/pricing?checkout=cancelled',
    webhookUrl: publicOrigin + '/api/payment/webhook',
  });
  json(response, 200, { demo: false, checkoutUrl: providerUrl(upstream.checkoutUrl), orderId });
}

async function api(request, response, pathname) {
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
      json(response, 200, startLogin(session, await inputJson(request)));
      return;
    }

    if (request.method === 'POST' && pathname === '/api/login') {
      json(response, 200, verifyLogin(session, await inputJson(request)));
      return;
    }

    if (request.method === 'POST' && pathname === '/api/logout') {
      loginCodes.delete(session.id);
      session.email = null;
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
      json(response, 200, { ...result, session: sessionView(session) });
      return;
    }

    if (request.method === 'POST' && pathname === '/api/checkout') {
      await checkout(request, response, session);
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

async function serveFile(request, response, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw new RequestError(405, 'method_not_allowed', 'Use GET or HEAD for pages.');
  }

  let file = resolve(publicRoot, '.' + pathname);
  if (file !== publicRoot && !file.startsWith(publicRoot + sep)) {
    throw new RequestError(404, 'not_found', 'The page does not exist.');
  }
  let contents;
  try {
    if (file === publicRoot) file = resolve(publicRoot, 'index.html');
    contents = await readFile(file);
  } catch (error) {
    if (!['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) throw error;
    if (extname(file)) throw new RequestError(404, 'not_found', 'The file does not exist.');
    file = resolve(publicRoot, 'index.html');
    contents = await readFile(file);
  }
  response.writeHead(200, {
    'Content-Type': mimeTypes[extname(file)] || 'application/octet-stream',
    'Content-Length': contents.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  response.end(request.method === 'HEAD' ? undefined : contents);
}

const host = env.HOST || '127.0.0.1';
const port = Number(env.PORT || 4173);
createServer(async (request, response) => {
  try {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    } catch {
      throw new RequestError(400, 'invalid_path', 'The URL path is invalid.');
    }
    if (pathname.startsWith('/api/')) {
      await api(request, response, pathname);
      return;
    }
    await serveFile(request, response, pathname);
  } catch (error) {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    if (error instanceof RequestError) {
      json(response, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('Server request failed:', error.code || error.name);
    json(response, 500, { error: 'The local server could not complete the request.', code: 'server_error' });
  }
}).listen(port, host, () => {
  console.log(`Santa Studio is running on http://${host}:${port}`);
});
