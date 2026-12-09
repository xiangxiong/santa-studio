import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { SignJWT } from 'jose';
import { completeGoogleSignIn, createGoogleAuth, startGoogleSignIn } from '../worker/google-auth.mjs';
import { accountWallet, getSession, logout } from '../worker/identities.mjs';

const sqlite = await import('node:sqlite').catch(error => {
  if (error.code === 'ERR_UNKNOWN_BUILTIN_MODULE') return null;
  throw error;
});
const origin = 'https://studio.example.test';
const clientId = 'studio-fixture.apps.googleusercontent.com';
const clientSecret = 'fixture-test-secret';

function database(t) {
  const sql = new sqlite.DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  function prepare(query, values = []) {
    const ordered = [];
    const statement = sql.prepare(query.replace(/\?(\d+)\b/g, (_, index) => {
      ordered.push(values[Number(index) - 1]);
      return '?';
    }));
    const bound = ordered.length ? ordered : values;
    const run = () => ({ meta: statement.run(...bound) });
    return {
      bind: (...arguments_) => prepare(query, arguments_),
      first: async () => statement.get(...bound),
      run: async () => run(),
      execute: () => /^\s*SELECT\b|\bRETURNING\b/i.test(query)
        ? { results: statement.all(...bound) } : run(),
    };
  }
  return { sql, db: { prepare, batch: async statements => {
    sql.exec('BEGIN');
    try {
      const results = statements.map(statement => statement.execute());
      sql.exec('COMMIT');
      return results;
    } catch (error) {
      sql.exec('ROLLBACK');
      throw error;
    }
  } } };
}

async function client(db, cookie) {
  const responseHeaders = new Headers();
  const requestHeaders = new Headers(cookie ? { Cookie: cookie } : undefined);
  const session = await getSession(db, new Request(origin + '/login', { headers: requestHeaders }), responseHeaders);
  return { session, responseHeaders, cookie: () => responseHeaders.get('Set-Cookie')?.split(';')[0] ?? cookie };
}

function callback(authorizationUrl, values) {
  const url = new URL('/api/auth/google/callback', origin);
  url.search = new URLSearchParams({ state: authorizationUrl.searchParams.get('state'), ...values });
  return url;
}

test('Google OAuth verifies the browser, token claims, and ownership of legacy wallets', {
  skip: sqlite ? false : 'Node with built-in SQLite is required.',
}, async t => {
  const { sql, db } = database(t);
  const config = createGoogleAuth({ GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret }, origin);
  assert.equal(config.redirectUri, origin + '/api/auth/google/callback');
  assert.equal(createGoogleAuth({ GOOGLE_CLIENT_ID: clientId }, origin), null);
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture-key', use: 'sig', alg: 'RS256' };
  const exchanges = new Map();
  let exchangeCount = 0;
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.href === 'https://www.googleapis.com/oauth2/v3/certs') {
      assert.equal(options.method, 'GET');
      return Response.json({ keys: [jwk] });
    }
    assert.equal(url.href, 'https://oauth2.googleapis.com/token');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    const form = options.body;
    const fixture = exchanges.get(form.get('code'));
    assert.ok(fixture);
    const { authorization, claims } = fixture;
    assert.equal(form.get('client_id'), clientId);
    assert.equal(form.get('client_secret'), clientSecret);
    assert.equal(form.get('grant_type'), 'authorization_code');
    assert.equal(form.get('redirect_uri'), config.redirectUri);
    assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'),
      authorization.searchParams.get('code_challenge'));
    exchangeCount++;
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      sub: 'google-person-1', email: 'Member@Gmail.com', email_verified: true,
      nonce: authorization.searchParams.get('nonce'), aud: clientId, iss: 'https://accounts.google.com',
      iat: now, exp: now + 300, ...claims,
    }).setProtectedHeader({ alg: 'RS256', kid: 'fixture-key' }).sign(privateKey);
    return Response.json({ id_token: token, access_token: 'provider-token-should-not-be-stored' });
  });

  async function start(browser, returnTo, code, claims) {
    const authorization = new URL((await startGoogleSignIn(db, browser.session, config, { returnTo })).authorizationUrl);
    assert.equal(authorization.origin, 'https://accounts.google.com');
    assert.equal(authorization.searchParams.get('redirect_uri'), config.redirectUri);
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authorization.searchParams.get('scope'), 'openid email');
    exchanges.set(code, { authorization, claims });
    return authorization;
  }

  sql.exec(`INSERT INTO credits (id, wallet_id, source, kind, remaining, expires_at)
    VALUES ('legacy-gmail', 'u:member@gmail.com', 'live', 'image', 2, ${Date.now() + 60_000}),
           ('legacy-external', 'u:member@example.org', 'live', 'image', 1, ${Date.now() + 60_000})`);
  const first = await client(db);
  const unrelated = await client(db);
  const pendingCookie = first.cookie();
  const authorization = await start(first, '/ai-christmas-family-photo?template=family&arbitrary=param#hash', 'auth-code');
  const registered = sql.prepare('SELECT state_hash FROM studio_google_challenges').get();
  assert.notEqual(registered.state_hash, authorization.searchParams.get('state'));
  const returnUrl = callback(authorization, { code: 'auth-code' });
  await assert.rejects(completeGoogleSignIn(db, unrelated.session, config, returnUrl),
    { code: 'google_failed', details: { returnTo: undefined, reason: 'session' } });
  assert.equal(exchangeCount, 0);
  assert.deepEqual(await completeGoogleSignIn(db, first.session, config, returnUrl),
    { returnTo: '/ai-christmas-family-photo?template=family' });
  assert.equal(accountWallet(first.session), 'u:member@gmail.com');
  assert.equal(first.session.email, 'member@gmail.com');
  assert.notEqual(first.cookie(), pendingCookie);
  assert.match(first.responseHeaders.get('Set-Cookie'), /HttpOnly; SameSite=Lax.*; Secure/);
  assert.equal((await client(db, pendingCookie)).session.verified, false);
  const reloaded = await client(db, first.cookie());
  assert.equal(accountWallet(reloaded.session), 'u:member@gmail.com');
  await assert.rejects(completeGoogleSignIn(db, reloaded.session, config, returnUrl), { code: 'google_failed' });
  assert.equal(exchangeCount, 1);

  const legacyEncoding = await client(db);
  const legacyAuthorization = await start(legacyEncoding, '/login', 'string-verified-email', {
    sub: 'google-person-legacy', email: 'verified@example.org', email_verified: 'true',
  });
  await completeGoogleSignIn(db, legacyEncoding.session, config, callback(legacyAuthorization, { code: 'string-verified-email' }));
  assert.equal(accountWallet(legacyEncoding.session), 'g:google-person-legacy');

  const returning = await client(db);
  const changed = await start(returning, '//outside.example', 'email-change', { email: 'new@example.org' });
  assert.deepEqual(await completeGoogleSignIn(db, returning.session, config, callback(changed, { code: 'email-change' })),
    { returnTo: '/login' });
  assert.equal(accountWallet(returning.session), 'u:member@gmail.com');
  assert.equal(returning.session.email, 'new@example.org');

  const external = await client(db);
  const secondary = await start(external, '/pricing?pack=photo-12&untrusted=value', 'secondary-email', {
    sub: 'google-person-2', email: 'member@example.org',
  });
  assert.deepEqual(await completeGoogleSignIn(db, external.session, config, callback(secondary, { code: 'secondary-email' })),
    { returnTo: '/pricing?pack=photo-12' });
  assert.equal(accountWallet(external.session), 'g:google-person-2');
  await logout(db, external.session);
  assert.equal(accountWallet((await client(db, external.cookie())).session), null);

  const overlapping = await client(db);
  const duplicateEmail = await start(overlapping, '/', 'overlap', { sub: 'google-person-3' });
  await completeGoogleSignIn(db, overlapping.session, config, callback(duplicateEmail, { code: 'overlap' }));
  assert.equal(accountWallet(overlapping.session), 'g:google-person-3');

  const invalid = await client(db);
  for (const [key, claims, reason] of [
    ['wrong-nonce', { nonce: 'other-login' }, 'identity'],
    ['wrong-audience', { aud: 'other-audience.apps.googleusercontent.com' }, 'identity'],
    ['unverified-email', { email_verified: false }, 'email'],
    ['string-unverified-email', { email_verified: 'false' }, 'email'],
  ]) {
    const rejected = await start(invalid, '/pricing', key, claims);
    await assert.rejects(completeGoogleSignIn(db, invalid.session, config, callback(rejected, { code: key })),
      { code: 'google_failed', details: { returnTo: '/pricing', reason } });
    assert.equal(accountWallet(invalid.session), null);
  }
  const cancelled = await start(invalid, '/', 'cancelled');
  await assert.rejects(completeGoogleSignIn(db, invalid.session, config, callback(cancelled, { error: 'access_denied' })),
    { code: 'google_cancelled', details: { returnTo: '/' } });
  const expired = await start(invalid, '/', 'expired');
  sql.exec('UPDATE studio_google_challenges SET expires_at = 0');
  const exchangesBeforeExpiry = exchangeCount;
  await assert.rejects(completeGoogleSignIn(db, invalid.session, config, callback(expired, { code: 'expired' })),
    { code: 'google_failed' });
  assert.equal(exchangeCount, exchangesBeforeExpiry);
});
