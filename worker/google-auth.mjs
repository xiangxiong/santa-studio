import { createRemoteJWKSet, jwtVerify } from 'jose';
import { tools } from '../public/catalog.js';
import { HttpError, parseObject, readText } from './http.mjs';
import { authenticateGoogleSession, sessionTokenHash } from './identities.mjs';

const authorizationEndpoint = 'https://accounts.google.com/o/oauth2/v2/auth';
const tokenEndpoint = 'https://oauth2.googleapis.com/token';
const issuers = ['https://accounts.google.com', 'accounts.google.com'];
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {
  timeoutDuration: 10_000,
  cacheMaxAge: 5 * 60_000,
});
const encoder = new TextEncoder();
const challengeLifetime = 10 * 60_000;
const randomTokenPattern = /^[A-Za-z0-9_-]{43}$/;
const returnPaths = new Set(['/', '/pricing', '/login', '/admin/family-review', ...tools.map(({ slug }) => '/' + slug)]);

export function createGoogleAuth(env, publicOrigin) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  if (!/^[A-Za-z0-9_-]{1,150}\.apps\.googleusercontent\.com$/.test(clientId)
    || !/^[A-Za-z0-9_-]{1,250}$/.test(clientSecret)) return null;
  return {
    clientId,
    clientSecret,
    redirectUri: new URL('/api/auth/google/callback', publicOrigin).href,
  };
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function randomToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256(value) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

function safeReturnTo(value) {
  if (typeof value !== 'string' || value.length > 512 || !/^\/(?!\/)/.test(value)
    || /[\\\x00-\x20\x7f]/.test(value)) return '/login';
  const target = new URL(value, 'https://studio.invalid');
  if (target.origin !== 'https://studio.invalid' || !returnPaths.has(target.pathname)) return '/login';
  const pack = target.searchParams.get('pack');
  if (target.pathname === '/pricing' && /^photo-(?:1|3|12)$/.test(pack ?? '')) return '/pricing?pack=' + pack;
  const template = target.searchParams.get('template');
  return /^[a-z0-9-]{1,80}$/.test(template ?? '') ? target.pathname + '?template=' + template : target.pathname;
}

function invalidGoogleSignIn(returnTo, reason = 'session') {
  return new HttpError(400, 'google_failed', 'Google sign-in could not be completed. Start again.', { returnTo, reason });
}

function unavailableGoogleSignIn(returnTo) {
  return new HttpError(502, 'google_unavailable', 'Google sign-in is temporarily unavailable. Try again shortly.', {
    returnTo, reason: 'unavailable',
  });
}

export async function startGoogleSignIn(db, session, config, input) {
  const currentSession = sessionTokenHash(session);
  if (!config || !currentSession) throw unavailableGoogleSignIn();
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken();
  const [stateHash, codeChallenge] = await Promise.all([sha256(state), sha256(verifier)]);
  const now = Date.now();
  const [, saved] = await db.batch([
    db.prepare(`DELETE FROM studio_google_challenges
      WHERE session_id IN (SELECT session_id FROM studio_google_challenges WHERE expires_at <= ? LIMIT 32)`)
      .bind(now),
    db.prepare(`INSERT INTO studio_google_challenges
      (session_id, session_token_hash, state_hash, nonce, code_verifier, return_to, expires_at)
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM studio_sessions WHERE id = ? AND token_hash = ? AND expires_at > ?)
      ON CONFLICT (session_id) DO UPDATE SET
        session_token_hash = excluded.session_token_hash, state_hash = excluded.state_hash,
        nonce = excluded.nonce, code_verifier = excluded.code_verifier,
        return_to = excluded.return_to, expires_at = excluded.expires_at
      RETURNING session_id`)
      .bind(session.id, currentSession, stateHash, nonce, verifier, safeReturnTo(input?.returnTo), now + challengeLifetime,
        session.id, currentSession, now),
  ]);
  if (!saved.results.length) throw invalidGoogleSignIn();
  const authorize = new URL(authorizationEndpoint);
  authorize.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid email',
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return { authorizationUrl: authorize.href };
}

async function exchangeCode(config, code, challenge) {
  let response;
  try {
    response = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: challenge.code_verifier,
      }),
    });
  } catch {
    throw unavailableGoogleSignIn(challenge.return_to);
  }
  if (!response.ok) {
    if (response.status >= 500 || response.status === 429) {
      await response.body?.cancel().catch(() => {});
      throw unavailableGoogleSignIn(challenge.return_to);
    }
    const rejection = await readText(response, 4096).then(parseObject).catch(() => ({}));
    const reason = rejection.error === 'invalid_grant' ? 'authorization' : 'configuration';
    throw invalidGoogleSignIn(challenge.return_to, reason);
  }
  try {
    const { id_token: token } = parseObject(await readText(response, 32 * 1024));
    if (typeof token === 'string' && token.length <= 16_384) return token;
  } catch {
    // Provider responses and tokens never become callback error details.
  }
  throw invalidGoogleSignIn(challenge.return_to, 'identity');
}

async function verifyIdentity(idToken, config, challenge) {
  let identity;
  try {
    ({ payload: identity } = await jwtVerify(idToken, googleKeys, {
      issuer: issuers,
      audience: config.clientId,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'iat', 'exp', 'nonce', 'email', 'email_verified'],
      maxTokenAge: 10 * 60,
      clockTolerance: 30,
    }));
  } catch {
    throw invalidGoogleSignIn(challenge.return_to, 'identity');
  }
  if (identity.aud !== config.clientId || (identity.azp !== undefined && identity.azp !== config.clientId)
    || identity.nonce !== challenge.nonce
    || typeof identity.sub !== 'string' || !/^[A-Za-z0-9_-]{1,255}$/.test(identity.sub)
    || typeof identity.email !== 'string' || identity.email.length > 254
    || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(identity.email)) throw invalidGoogleSignIn(challenge.return_to, 'identity');
  // Google's signed claims have used both Boolean and string representations.
  if (identity.email_verified !== true && identity.email_verified !== 'true') {
    throw invalidGoogleSignIn(challenge.return_to, 'email');
  }
  const email = identity.email.toLowerCase();
  const hostedDomain = typeof identity.hd === 'string' && /^[a-z0-9.-]+\.[a-z0-9-]+$/i.test(identity.hd);
  return { subject: identity.sub, email, authoritativeEmail: email.endsWith('@gmail.com') || hostedDomain };
}

export async function completeGoogleSignIn(db, session, config, url) {
  if (!config) throw unavailableGoogleSignIn();
  const currentSession = sessionTokenHash(session);
  const state = url.searchParams.get('state');
  if (!currentSession || url.searchParams.getAll('state').length !== 1 || !randomTokenPattern.test(state ?? '')) {
    throw invalidGoogleSignIn();
  }
  const now = Date.now();
  const challenge = await db.prepare(`DELETE FROM studio_google_challenges
    WHERE session_id = ? AND session_token_hash = ? AND state_hash = ? AND expires_at > ?
      AND EXISTS (SELECT 1 FROM studio_sessions WHERE id = ? AND token_hash = ? AND expires_at > ?)
    RETURNING nonce, code_verifier, return_to`)
    .bind(session.id, currentSession, await sha256(state), now, session.id, currentSession, now).first();
  if (!challenge) throw invalidGoogleSignIn();
  const returnTo = challenge.return_to;
  if (url.searchParams.get('error') === 'access_denied') {
    throw new HttpError(400, 'google_cancelled', 'Google sign-in was cancelled.', { returnTo });
  }
  const issuer = url.searchParams.get('iss');
  const code = url.searchParams.get('code');
  if (url.searchParams.has('error') || (issuer && !issuers.includes(issuer))
    || url.searchParams.getAll('code').length !== 1 || !/^[\x21-\x7e]{1,2048}$/.test(code ?? '')) {
    throw invalidGoogleSignIn(returnTo, 'authorization');
  }
  const idToken = await exchangeCode(config, code, challenge);
  const identity = await verifyIdentity(idToken, config, challenge);
  try {
    await authenticateGoogleSession(db, session, identity);
  } catch (error) {
    console.error('Google sign-in could not save the site session', error.name);
    throw new HttpError(503, 'google_unavailable', 'The site could not save your sign-in session.', { returnTo, reason: 'site' });
  }
  return { returnTo };
}
