import { HttpError } from './http.mjs';
import { EmailDeliveryError } from '../email-auth.mjs';

const cookieName = 'santa_studio_session';
const sessionLifetime = 365 * 24 * 60 * 60 * 1000;
const challengeLifetime = 10 * 60 * 1000;
const maximumAttempts = 5;
const tokenPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const sessionContext = new WeakMap();

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function tokenHash(token) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(token)));
}

export function accountWallet(session) {
  if (!session.verified) return null;
  return session.walletId ?? (session.email ? 'u:' + session.email : null);
}

export function sessionTokenHash(session) {
  return sessionContext.get(session)?.hash ?? null;
}

async function codeHash(id, code, secret) {
  const data = encoder.encode(id + ':' + code);
  if (!secret) return hex(await crypto.subtle.digest('SHA-256', data));
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, data));
}

function equalDigest(left, right) {
  if (typeof right !== 'string' || right.length !== left.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) {
    difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return difference === 0;
}

function issueCode() {
  const random = new Uint32Array(1);
  do {
    crypto.getRandomValues(random);
  } while (random[0] >= 4_294_000_000);
  return String(random[0] % 1_000_000).padStart(6, '0');
}

function setCookie(context, token, expiresAt) {
  const age = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  context.headers.set('Set-Cookie',
    cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age +
    (context.secure ? '; Secure' : ''));
}

export async function getSession(db, request, responseHeaders) {
  const context = {
    headers: responseHeaders,
    secure: new URL(request.url).protocol === 'https:',
    hash: null,
  };
  const rawCookie = request.headers.get('Cookie') ?? '';
  const token = rawCookie.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const now = Date.now();
  if (tokenPattern.test(token ?? '')) {
    context.hash = await tokenHash(token);
    const known = await db.prepare(
      'SELECT id, email, verified, wallet_id, expires_at FROM studio_sessions WHERE token_hash = ? AND expires_at > ?',
    ).bind(context.hash, now).first();
    if (known) {
      const session = { id: known.id, email: known.email, verified: known.verified === 1, walletId: known.wallet_id ?? null };
      context.expiresAt = known.expires_at;
      sessionContext.set(session, context);
      return session;
    }
  }

  const newToken = crypto.randomUUID();
  const session = { id: crypto.randomUUID(), email: null, verified: false, walletId: null };
  context.hash = await tokenHash(newToken);
  context.expiresAt = now + sessionLifetime;
  await db.prepare('INSERT INTO studio_sessions (id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(session.id, context.hash, now, context.expiresAt).run();
  sessionContext.set(session, context);
  setCookie(context, newToken, context.expiresAt);
  return session;
}

function configuredAuth(config) {
  if (!config.auth && config.mode === 'production') {
    throw new HttpError(503, 'auth_unavailable', 'Email sign-in is not configured.');
  }
  return config.auth ? 1 : 0;
}

function readEmail(input) {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    throw new HttpError(422, 'invalid_email', 'Enter a valid email address.');
  }
  return email;
}

function expiredCode() {
  return new HttpError(422, 'code_expired', 'Request a new verification code.');
}

function tooManyAttempts() {
  return new HttpError(429, 'code_attempts', 'Too many attempts. Request a new verification code.');
}

export async function startLogin(db, session, input, config) {
  const live = configuredAuth(config);
  const email = readEmail(input);
  const context = sessionContext.get(session);
  const resendDelay = live ? 60_000 : 5_000;
  const id = crypto.randomUUID();
  const code = issueCode();
  const digest = await codeHash(id, code, live ? config.otpSecret : null);
  const now = Date.now();
  const [, issued] = await db.batch([
    db.prepare('DELETE FROM studio_otp_challenges WHERE id IN (SELECT id FROM studio_otp_challenges WHERE expires_at <= ? LIMIT 32)').bind(now),
    db.prepare(
      'INSERT INTO studio_otp_challenges ' +
      '(id, session_id, email, code_hash, live, state, issued_at, expires_at, resend_at) ' +
      'SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? ' +
      'WHERE EXISTS (SELECT 1 FROM studio_sessions WHERE id = ? AND token_hash = ? AND expires_at > ?) ' +
      'AND NOT EXISTS (SELECT 1 FROM studio_otp_challenges WHERE session_id = ? AND state != \'cancelled\' AND resend_at > ?) ' +
      'AND (? = 0 OR NOT EXISTS (SELECT 1 FROM studio_otp_challenges WHERE email = ? AND live = 1 AND state != \'cancelled\' AND resend_at > ?)) ' +
      'RETURNING id',
    ).bind(id, session.id, email, digest, live, live ? 'sending' : 'ready', now, now + challengeLifetime, now + resendDelay,
      session.id, context.hash, now, session.id, now, live, email, now),
  ]);
  if (!issued.results.length) {
    const prior = await db.prepare(
      'SELECT MAX(resend_at) AS ready_at FROM studio_otp_challenges WHERE state != \'cancelled\' ' +
      'AND (session_id = ? OR (? = 1 AND email = ? AND live = 1))',
    ).bind(session.id, live, email).first();
    if (prior?.ready_at > now) {
      throw new HttpError(429, 'resend_cooldown', 'Wait a moment before requesting another code.', {
        retryAfterSeconds: Math.ceil((prior.ready_at - now) / 1000),
      });
    }
    throw new HttpError(409, 'session_changed', 'Reload the page to request another code.');
  }
  if (live) {
    try {
      await config.auth.sendCode(email, code);
    } catch (error) {
      await db.prepare(
        'UPDATE studio_otp_challenges SET state = \'cancelled\', code_hash = NULL WHERE id = ? AND state = \'sending\'',
      ).bind(id).run();
      if (error instanceof EmailDeliveryError) {
        throw new HttpError(502, 'email_delivery_failed', 'The code could not be sent. Try again shortly.');
      }
      throw error;
    }
    const ready = await db.prepare(
      'UPDATE studio_otp_challenges SET state = \'ready\' WHERE id = ? AND state = \'sending\'',
    ).bind(id).run();
    if (!ready.meta.changes) throw expiredCode();
  }
  return {
    demo: !live,
    email,
    ...(!live && { code }),
    expiresInSeconds: challengeLifetime / 1000,
    resendInSeconds: resendDelay / 1000,
  };
}

// Both failed and successful submissions recheck that the cookie and challenge are still current.
const verifiableChallenge = 'id = ? AND session_id = ? AND state = \'ready\' AND expires_at > ? AND attempts < ? ' +
  'AND rowid = (SELECT rowid FROM studio_otp_challenges WHERE session_id = ? AND state != \'cancelled\' ORDER BY issued_at DESC, rowid DESC LIMIT 1) ' +
  'AND EXISTS (SELECT 1 FROM studio_sessions WHERE id = ? AND token_hash = ? AND expires_at > ?)';

export async function verifyLogin(db, session, input, config) {
  const live = configuredAuth(config);
  const email = readEmail(input);
  const code = typeof input.code === 'string' ? input.code.trim() : '';
  if (!/^\d{6}$/.test(code)) {
    throw new HttpError(422, 'invalid_code', 'Enter the six-digit verification code.');
  }
  const context = sessionContext.get(session);
  const current = await db.prepare(
    'SELECT id, email, code_hash, live, state, attempts, expires_at FROM studio_otp_challenges ' +
    'WHERE session_id = ? AND state != \'cancelled\' ORDER BY issued_at DESC, rowid DESC LIMIT 1',
  ).bind(session.id).first();
  if (!current || current.expires_at <= Date.now() || current.live !== live || current.state === 'used') {
    throw expiredCode();
  }
  if (current.state === 'sending') {
    throw new HttpError(409, 'code_pending', 'Wait for the verification email.');
  }
  if (current.attempts >= maximumAttempts) throw tooManyAttempts();
  const digest = await codeHash(current.id, code, live ? config.otpSecret : null);
  const now = Date.now();
  const where = [current.id, session.id, now, maximumAttempts, session.id, session.id, context.hash, now];
  if (current.email !== email || !equalDigest(digest, current.code_hash)) {
    const attempt = await db.prepare(
      'UPDATE studio_otp_challenges SET attempts = attempts + 1 WHERE ' + verifiableChallenge + ' RETURNING attempts',
    ).bind(...where).first();
    if (!attempt) throw expiredCode();
    if (attempt.attempts >= maximumAttempts) throw tooManyAttempts();
    throw new HttpError(422, 'invalid_code', 'This verification code is incorrect.');
  }

  const token = crypto.randomUUID();
  const replacementHash = await tokenHash(token);
  const expiresAt = now + sessionLifetime;
  const [, updated] = await db.batch([
    db.prepare(
      'UPDATE studio_otp_challenges SET state = \'used\', code_hash = NULL, consumed_by = ? WHERE ' + verifiableChallenge,
    ).bind(replacementHash, ...where),
    db.prepare(
      'UPDATE studio_sessions SET email = ?, verified = ?, wallet_id = NULL, token_hash = ?, expires_at = ? ' +
      'WHERE id = ? AND token_hash = ? AND EXISTS (SELECT 1 FROM studio_otp_challenges WHERE id = ? AND consumed_by = ?)',
    ).bind(email, live, replacementHash, expiresAt, session.id, context.hash, current.id, replacementHash),
  ]);
  if (!updated.meta.changes) throw expiredCode();
  session.email = email;
  session.verified = !!live;
  session.walletId = null;
  context.hash = replacementHash;
  context.expiresAt = expiresAt;
  setCookie(context, token, expiresAt);
}

export async function authenticateGoogleSession(db, session, identity) {
  const context = sessionContext.get(session);
  const token = crypto.randomUUID();
  const replacementHash = await tokenHash(token);
  const now = Date.now();
  const expiresAt = now + sessionLifetime;
  const legacyWallet = 'u:' + identity.email;
  const googleWallet = 'g:' + identity.subject;
  const [, , updated] = await db.batch([
    db.prepare(`INSERT INTO studio_google_accounts (subject, wallet_id, created_at)
      SELECT ?1,
        CASE WHEN ?2 = 1
          AND NOT EXISTS (SELECT 1 FROM studio_google_accounts WHERE wallet_id = ?3)
          AND (
            EXISTS (SELECT 1 FROM studio_sessions WHERE email = ?5 AND verified = 1 AND wallet_id IS NULL)
            OR EXISTS (SELECT 1 FROM credits WHERE wallet_id = ?3 AND source = 'live' AND remaining > 0)
            OR EXISTS (SELECT 1 FROM checkout_orders WHERE wallet_id = ?3)
            OR EXISTS (SELECT 1 FROM generation_jobs WHERE wallet_id = ?3)
            OR EXISTS (SELECT 1 FROM moderation_restrictions WHERE wallet_id = ?3)
          ) THEN ?3 ELSE ?4 END,
        ?6
      WHERE EXISTS (SELECT 1 FROM studio_sessions WHERE id = ?7 AND token_hash = ?8 AND expires_at > ?6)
      ON CONFLICT(subject) DO NOTHING`)
      .bind(identity.subject, Number(identity.authoritativeEmail), legacyWallet, googleWallet,
        identity.email, now, session.id, context.hash),
    db.prepare(`UPDATE studio_otp_challenges SET state = 'cancelled', code_hash = NULL
      WHERE session_id = ? AND state IN ('sending', 'ready')
        AND EXISTS (SELECT 1 FROM studio_sessions WHERE id = ? AND token_hash = ? AND expires_at > ?)`)
      .bind(session.id, session.id, context.hash, now),
    db.prepare(`UPDATE studio_sessions SET email = ?, verified = 1,
        wallet_id = (SELECT wallet_id FROM studio_google_accounts WHERE subject = ?),
        token_hash = ?, expires_at = ?
      WHERE id = ? AND token_hash = ? AND expires_at > ?
      RETURNING wallet_id`)
      .bind(identity.email, identity.subject, replacementHash, expiresAt, session.id, context.hash, now),
  ]);
  const wallet = updated.results[0]?.wallet_id;
  if (!wallet) throw new HttpError(409, 'google_failed', 'Start Google sign-in again.');
  session.email = identity.email;
  session.verified = true;
  session.walletId = wallet;
  context.hash = replacementHash;
  context.expiresAt = expiresAt;
  setCookie(context, token, expiresAt);
}

export async function logout(db, session) {
  const context = sessionContext.get(session);
  const token = crypto.randomUUID();
  const replacementHash = await tokenHash(token);
  const results = await db.batch([
    db.prepare(
      'UPDATE studio_otp_challenges SET state = \'cancelled\', code_hash = NULL ' +
      'WHERE session_id = ? AND state IN (\'sending\', \'ready\') ' +
      'AND EXISTS (SELECT 1 FROM studio_sessions WHERE id = ? AND token_hash = ? AND expires_at > ?)',
    ).bind(session.id, session.id, context.hash, Date.now()),
    db.prepare(
      'UPDATE studio_sessions SET email = NULL, verified = 0, wallet_id = NULL, token_hash = ? WHERE id = ? AND token_hash = ? AND expires_at > ?',
    ).bind(replacementHash, session.id, context.hash, Date.now()),
  ]);
  if (!results[1].meta.changes) {
    throw new HttpError(409, 'session_changed', 'Reload the page to sign out.');
  }
  context.hash = replacementHash;
  session.email = null;
  session.verified = false;
  session.walletId = null;
  setCookie(context, token, context.expiresAt);
}
