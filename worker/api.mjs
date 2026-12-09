import { WaffoError } from '../waffo.mjs';
import { HttpError, json, readObject } from './http.mjs';
import { getConfig } from './providers.mjs';
import { getSession, logout, startLogin, verifyLogin } from './identities.mjs';
import { balance, generate, pollGeneration, repeatPhotoPreview, resumeGeneration } from './generation.mjs';
import { checkout, checkoutStatus, paymentWebhook, testCheckoutCredits, waffoCheckoutPacks } from './checkout.mjs';
import { requireUnrestricted, submitSupport, ticketStatus } from './support.mjs';
import { familyImage, isFamilyImageResult } from './kie-media.mjs';
import { completeGoogleSignIn, startGoogleSignIn } from './google-auth.mjs';
import { handleReviewApi } from './review-api.mjs';

const maxImageRequestBytes = 24 * 1024 * 1024;
const orderPath = /^\/api\/checkout\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;
const generationPath = /^\/api\/generate\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;
const generationResumePath = /^\/api\/generate\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/resume$/i;
const generationMediaPath = /^\/api\/generation-media\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;

function checkOrigin(request, expected) {
  const origin = request.headers.get('Origin');
  if (origin ? origin !== expected : request.headers.get('Sec-Fetch-Site') === 'cross-site') {
    throw new HttpError(403, 'invalid_origin', 'Requests must come from this website.');
  }
}

async function sessionView(db, session, config) {
  const credits = await balance(db, session, config);
  return {
    ...credits,
    ...(config.waffoMode === 'test' && { testCheckoutCredits: await testCheckoutCredits(db, session) }),
    email: session.verified || (config.mode === 'demo' && !config.googleAuth && !config.auth) ? session.email : null,
    models: config.models,
    modes: {
      image: config.adapters.image || config.allImagesKie ? 'live' : 'demo',
      video: config.adapters.video ? 'live' : 'demo',
      checkout: config.waffoMode ?? (config.adapters.checkout ? 'live' : config.mode === 'demo' ? 'demo' : 'unavailable'),
      auth: config.googleAuth ? 'google' : config.auth ? 'live' : config.mode === 'demo' ? 'demo' : 'unavailable',
    },
    capabilities: {
      localPreview: true,
      maxImageRequestBytes,
      repeatPhotoPreview: repeatPhotoPreview(config),
      kieImages: config.allImagesKie === true,
      demoPromptSift: config.demoPromptSift ? config.promptSift ? 'configured' : 'unavailable' : 'off',
      familyManualReview: config.models.family?.mode === 'live' && config.kie.manual && !config.kie.direct,
      photoManualReview: config.models.photo?.mode === 'live' && config.kie.manual && !config.kie.direct,
      kieAutomaticOutputReview: config.kie?.direct === true,
      ...(config.waffo && { checkoutPacks: waffoCheckoutPacks(config) }),
    },
  };
}

function googleRedirect(headers, publicOrigin, path) {
  const destination = new URL(path, publicOrigin);
  headers.set('Location', destination.origin === publicOrigin ? destination.href : publicOrigin + '/login?google=failed');
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(null, { status: 303, headers });
}

async function googleCallback(db, config, request, url, headers) {
  let target = '/login?google=failed';
  try {
    if (config.googleAuth && url.origin === config.publicOrigin) {
      const session = await getSession(db, request, headers);
      const { returnTo } = await completeGoogleSignIn(db, session, config.googleAuth, url);
      target = returnTo;
    }
  } catch (error) {
    if (error instanceof HttpError) {
      const query = new URLSearchParams({ google: error.code === 'google_cancelled' ? 'cancelled' : 'failed' });
      if (error.details?.returnTo) query.set('returnTo', error.details.returnTo);
      if (error.details?.reason) query.set('reason', error.details.reason);
      target = '/login?' + query;
    } else {
      console.error('Google sign-in callback failed', error.name);
      target = '/login?google=failed&reason=site';
    }
  }
  return googleRedirect(headers, config.publicOrigin, target);
}

async function generationResponse(db, session, config, result, headers) {
  await requireUnrestricted(db, session);
  if (result.pending) return json(result, { status: 202, headers });
  if (isFamilyImageResult(result)) {
    const path = '/api/generation-media/' + result.resultRef;
    result = { ...result, resultUrl: path, downloadUrl: result.watermarked ? undefined : path + '?download=1' };
  }
  if (result.demo) result = { ...result, renderLocation: 'browser' };
  return json({ ...result, session: await sessionView(db, session, config) }, { headers });
}

export async function handleApi(request, env, url) {
  const { pathname: path } = url;
  const { method } = request;
  const headers = new Headers();
  let db;
  let config;
  let session;
  try {
    if (!env.DB) throw new HttpError(503, 'database_unavailable', 'The production database is unavailable.');
    // Use the primary for the first read, then retain that bookmark for the
    // remainder of the request, including balances immediately after a write.
    db = env.DB.withSession('first-primary');
    if (path === '/api/health' && method === 'GET') {
      await db.batch([
        db.prepare('SELECT id FROM studio_sessions LIMIT 1'),
        db.prepare('SELECT id FROM support_cases LIMIT 1'),
      ]);
      return json({ status: 'ok', storage: 'd1' }, { headers });
    }

    if (method === 'POST' && (path === '/api/support' || path === '/api/support/status')) {
      checkOrigin(request, env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : url.origin);
      const input = await readObject(request, 16 * 1024);
      if (path === '/api/support/status') return json(await ticketStatus(db, input), { headers });
      const supportSession = await getSession(db, request, headers);
      const result = await submitSupport(db, supportSession, input, {
        clientIp: request.headers.get('CF-Connecting-IP'),
        rateLimitSecret: env.SUPPORT_RATE_LIMIT_SECRET,
      });
      return json(result, { headers, status: 201 });
    }

    config = getConfig(env, url.origin);
    if (path === '/api/auth/google/callback' && method === 'GET') {
      return await googleCallback(db, config, request, url, headers);
    }
    if (path === '/api/models' && method === 'GET') {
      return json({ models: config.models }, { headers });
    }
    if (method === 'POST' && (path === '/api/payment/webhook' || path === '/api/payment/waffo/webhook')) {
      const provider = path === '/api/payment/webhook' ? 'generic' : 'waffo';
      return json(await paymentWebhook(db, request, config, provider), { headers });
    }

    const order = method === 'GET' ? orderPath.exec(path) : null;
    const generation = method === 'GET' && generationPath.exec(path);
    const resume = method === 'POST' && generationResumePath.exec(path);
    const media = method === 'GET' && generationMediaPath.exec(path);
    const review = path === '/api/admin/family-review' || path.startsWith('/api/admin/family-review/');
    const valid = (method === 'GET' && (path === '/api/session' || order || generation || media || review)) ||
      (method === 'POST' && (review || resume)) ||
      (method === 'POST' && ['/api/auth/google/start', '/api/login/start', '/api/login', '/api/logout', '/api/generate', '/api/checkout'].includes(path));
    if (!valid) throw new HttpError(404, 'not_found', 'The endpoint does not exist.');
    if (method === 'POST') checkOrigin(request, config.publicOrigin);

    const input = method === 'POST'
      ? await readObject(request, path === '/api/generate' ? maxImageRequestBytes : undefined)
      : null;
    session = await getSession(db, request, headers);
    if (review) return await handleReviewApi(db, session, config, request, url, input, headers);
    if (generation || media || resume) {
      await requireUnrestricted(db, session);
      if (media) return await familyImage(db, session, media[1].toLowerCase(), url, headers, config.reviewBucket);
      const result = resume ? await resumeGeneration(db, session, resume[1], input, config)
        : await pollGeneration(db, session, generation[1].toLowerCase(), config);
      return await generationResponse(db, session, config, result, headers);
    }
    switch (path) {
      case '/api/session':
        return json(await sessionView(db, session, config), { headers });
      case '/api/auth/google/start':
        if (!config.googleAuth || url.origin !== config.publicOrigin) {
          throw new HttpError(503, 'google_sign_in_unavailable', 'Google sign-in is temporarily unavailable.');
        }
        return json(await startGoogleSignIn(db, session, config.googleAuth, input), { headers });
      case '/api/login/start':
        if (config.googleAuth) throw new HttpError(410, 'google_sign_in_required', 'Continue with Google to sign in.');
        return json(await startLogin(db, session, input, config), { headers });
      case '/api/login':
        if (config.googleAuth) throw new HttpError(410, 'google_sign_in_required', 'Continue with Google to sign in.');
        await verifyLogin(db, session, input, config);
        return json(await sessionView(db, session, config), { headers });
      case '/api/logout':
        await logout(db, session);
        return json(await sessionView(db, session, config), { headers });
      case '/api/generate': {
        if (input.tool === 'family' && config.models.family?.mode === 'unavailable') {
          throw new HttpError(503, 'family_model_unavailable', 'Live family photo generation is temporarily unavailable.');
        }
        await requireUnrestricted(db, session);
        const result = await generate(db, session, input, config);
        return await generationResponse(db, session, config, result, headers);
      }
      case '/api/checkout': {
        await requireUnrestricted(db, session);
        const result = await checkout(db, session, input, config);
        return json({ ...result, session: await sessionView(db, session, config) }, { headers });
      }
      default: {
        const result = await checkoutStatus(db, session, order[1]);
        return json({ ...result, session: await sessionView(db, session, config) }, { headers });
      }
    }
  } catch (error) {
    if (error instanceof HttpError || error instanceof WaffoError) {
      const errorSession = session && await sessionView(db, session, config).catch(() => null);
      return json({
        ...error.details,
        error: error.message,
        code: error.code,
        ...(errorSession && { session: errorSession }),
      }, { headers, status: error.status });
    }
    console.error('Santa Studio Worker request failed', path, error.name);
    return json(
      { error: 'The service is temporarily unavailable. Please try again.', code: 'server_error' },
      { headers, status: 503 },
    );
  }
}
