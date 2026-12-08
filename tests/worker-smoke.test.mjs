import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const wrangler = ['--offline', '--yes', 'wrangler@4.171.0'];
const enabled = process.env.STUDIO_WORKER_SMOKE === '1';
const tinyPhoto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/9ioAAAAASUVORK5CYII=';
const exec = promisify(execFile);

async function allocatePort() {
  const probe = createServer();
  await new Promise((done, fail) => {
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', done);
  });
  const { port } = probe.address();
  await new Promise((done, fail) => probe.close((error) => error ? fail(error) : done()));
  return port;
}

async function localConfiguration(directory) {
  const app = JSON.parse(await readFile(resolve(root, 'wrangler.jsonc'), 'utf8'));
  const config = resolve(directory, 'wrangler.json');
  const envFile = resolve(directory, '.env.smoke');
  const persistence = resolve(directory, 'state');
  const binding = app.d1_databases.find((database) => database.binding === 'DB');
  const options = {
    name: 'santa-studio-smoke',
    main: resolve(root, app.main),
    compatibility_date: app.compatibility_date,
    compatibility_flags: app.compatibility_flags,
    assets: { ...app.assets, directory: resolve(root, app.assets.directory) },
    vars: { STUDIO_MODE: 'demo' },
    d1_databases: [{
      binding: 'DB',
      database_name: 'santa-studio-smoke-db',
      database_id: randomUUID(),
      migrations_dir: resolve(root, binding.migrations_dir ?? 'migrations'),
    }],
  };
  await Promise.all([
    writeFile(config, JSON.stringify(options)),
    writeFile(envFile, ''),
  ]);
  return ['--config', config, '--local', '--persist-to', persistence, '--env-file', envFile];
}

async function startWorker(args, options) {
  const port = await allocatePort();
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn('npx', [
    ...wrangler, 'dev', ...args, '--ip', '127.0.0.1', '--port', String(port),
    '--show-interactive-dev-session=false',
  ], { ...options, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  function hasExited() {
    return child.exitCode !== null || child.signalCode !== null;
  }
  const exited = new Promise((done) => child.once('exit', done));
  const capture = (data) => { output = (output + data).slice(-12_000); };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  child.on('error', (error) => capture(error.message));

  function signal(type) {
    if (hasExited() || !child.pid) return;
    try {
      if (process.platform === 'win32') child.kill(type);
      else process.kill(-child.pid, type);
    } catch (error) {
      if (error.code === 'EPERM') child.kill(type);
      else if (error.code !== 'ESRCH') throw error;
    }
  }

  async function stop() {
    signal('SIGTERM');
    await Promise.race([exited, delay(2500, undefined, { ref: false })]);
    if (!hasExited()) {
      signal('SIGKILL');
      await Promise.race([exited, delay(2500, undefined, { ref: false })]);
      if (!hasExited()) throw new Error('Local Worker did not exit.\n' + output);
    }
  }

  try {
    const deadline = Date.now() + 25_000;
    while (!hasExited() && Date.now() < deadline) {
      try {
        const health = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(1000) });
        if (health.ok) {
          assert.deepEqual(await health.json(), { status: 'ok', storage: 'd1' });
          assert.equal(health.headers.get('set-cookie'), null);
          return { origin, stop };
        }
        await health.body?.cancel();
      } catch (error) {
        if (error instanceof assert.AssertionError) throw error;
      }
      await delay(125);
    }
    throw new Error('Local Worker did not become healthy.\n' + output);
  } catch (error) {
    await stop();
    throw error;
  }
}

function browser() {
  let cookie;
  return async function request(origin, path, { input, status = 200 } = {}) {
    const headers = new Headers();
    if (cookie) headers.set('Cookie', cookie);
    if (input !== undefined) {
      headers.set('Content-Type', 'application/json');
      headers.set('Origin', origin);
    }
    const response = await fetch(origin + path, {
      method: input === undefined ? 'GET' : 'POST',
      headers,
      body: input === undefined ? undefined : JSON.stringify(input),
      signal: AbortSignal.timeout(8000),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    const body = await response.text();
    assert.equal(response.status, status, path + ' responded with ' + body);
    return { body: JSON.parse(body), setCookie, cookie };
  };
}

test('local Worker discloses demo models and persists studio and support state in D1', { skip: !enabled, timeout: 120_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'santa-studio-worker-smoke-'));
  let running;
  try {
    const args = await localConfiguration(directory);
    const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' };
    delete env.CLOUDFLARE_INCLUDE_PROCESS_ENV;
    const options = { cwd: root, env };
    await exec('npx', [...wrangler, 'd1', 'migrations', 'apply', 'DB', ...args], { ...options, timeout: 40_000 });

    running = await startWorker(args, options);
    const { origin } = running;
    const request = browser();
    const modelDisclosure = await request(origin, '/api/models');
    assert.deepEqual(modelDisclosure.body, { models: { image: { mode: 'demo' }, video: { mode: 'demo' } } });
    assert.equal(modelDisclosure.setCookie, null);
    const guest = await request(origin, '/api/session');
    assert.match(guest.setCookie, /^santa_studio_session=[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
    assert.equal(guest.body.freeAvailable, true);
    assert.equal(guest.body.credits, 0);
    assert.equal(guest.body.modes.auth, 'demo');
    assert.deepEqual(guest.body.models, modelDisclosure.body.models);

    const report = {
      topic: 'report',
      category: 'violence',
      email: 'worker-smoke-report@example.test',
      message: 'A synthetic case for testing the private support inbox.',
    };
    const created = (await request(origin, '/api/support', { input: report, status: 201 })).body;
    assert.match(created.ticket, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
    assert.match(created.token, /^[\w-]{43}$/);
    assert.equal(created.status, 'received');

    // The case page can be opened in a new browser by using its private code.
    const independentBrowser = browser();
    const tracking = { ticket: created.ticket, token: created.token };
    const denied = await independentBrowser(origin, '/api/support/status', {
      input: { ...tracking, token: 'x'.repeat(43) }, status: 404,
    });
    assert.equal(denied.body.code, 'ticket_not_found');
    const tracked = await independentBrowser(origin, '/api/support/status', { input: tracking });
    assert.equal(tracked.setCookie, null);
    assert.deepEqual(tracked.body, {
      ticket: created.ticket, status: 'received', reply: null, updatedAt: tracked.body.updatedAt,
    });
    assert.ok(Number.isSafeInteger(tracked.body.updatedAt));

    const email = 'worker-smoke@example.test';
    const challenge = (await request(origin, '/api/login/start', { input: { email } })).body;
    assert.equal(challenge.demo, true);
    assert.match(challenge.code, /^\d{6}$/);
    const verified = await request(origin, '/api/login', { input: { email, code: challenge.code } });
    assert.equal(verified.body.email, email);
    assert.notEqual(verified.cookie, guest.cookie);

    const photo = {
      tool: 'photo',
      template: 'christmas-gift-glam',
      ratio: '1:1',
      photos: [{ name: 'synthetic.png', dataUrl: tinyPhoto }],
      requestId: randomUUID(),
    };
    const failedTrial = await request(origin, '/api/generate', { input: { ...photo, simulateFailure: true }, status: 503 });
    assert.equal(failedTrial.body.code, 'demo_failure');
    assert.equal(failedTrial.body.session.freeAvailable, true);
    const trial = (await request(origin, '/api/generate', { input: photo })).body;
    assert.equal(trial.demo, true);
    assert.equal(trial.watermarked, true);
    assert.equal(trial.session.freeAvailable, false);
    assert.deepEqual((await request(origin, '/api/generate', { input: photo })).body, trial);

    const purchase = { pack: 'photo-3', requestId: randomUUID(), confirm: true };
    const settled = (await request(origin, '/api/checkout', { input: purchase })).body;
    assert.equal(settled.demo, true);
    assert.equal(settled.session.credits, 3);
    assert.equal((await request(origin, '/api/checkout', { input: purchase })).body.session.credits, 3);

    const paidPhoto = { ...photo, requestId: randomUUID() };
    const failedPaid = await request(origin, '/api/generate', { input: { ...paidPhoto, simulateFailure: true }, status: 503 });
    assert.equal(failedPaid.body.code, 'demo_failure');
    assert.equal(failedPaid.body.session.credits, 3);
    const paid = (await request(origin, '/api/generate', { input: paidPhoto })).body;
    assert.equal(paid.watermarked, false);
    assert.equal(paid.session.credits, 2);

    await running.stop();
    running = await startWorker(args, options);
    const restored = await request(running.origin, '/api/session');
    assert.equal(restored.body.email, email);
    assert.equal(restored.body.credits, 2);
    assert.equal(restored.body.freeAvailable, false);
    assert.deepEqual((await request(running.origin, '/api/generate', { input: paidPhoto })).body, paid);
    assert.equal((await request(running.origin, '/api/checkout', { input: purchase })).body.session.credits, 2);
    const restoredTicket = await independentBrowser(running.origin, '/api/support/status', { input: tracking });
    assert.deepEqual(restoredTicket.body, tracked.body);

    await running.stop();
    await writeFile(args.at(-1), [
      'GOOGLE_CLIENT_ID=santa-studio-smoke.apps.googleusercontent.com',
      'GOOGLE_CLIENT_SECRET=local-smoke-client-secret',
    ].join('\n'));
    running = await startWorker(args, options);
    const signInOrigin = running.origin;
    const googleGuest = browser();
    assert.equal((await googleGuest(signInOrigin, '/api/session')).body.modes.auth, 'google');
    const emailDisabled = await googleGuest(signInOrigin, '/api/login/start', { input: { email }, status: 410 });
    assert.equal(emailDisabled.body.code, 'google_sign_in_required');
    const signIn = await googleGuest(signInOrigin, '/api/auth/google/start', {
      input: { returnTo: '/ai-christmas-family-photo?template=family-pajamas' },
    });
    const authorization = new URL(signIn.body.authorizationUrl);
    assert.equal(authorization.origin + authorization.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authorization.searchParams.get('redirect_uri'), signInOrigin + '/api/auth/google/callback');
    const callback = new URL(signInOrigin + '/api/auth/google/callback');
    callback.search = new URLSearchParams({ state: authorization.searchParams.get('state'), error: 'access_denied' });
    const cancel = await fetch(callback, { redirect: 'manual', headers: { Cookie: signIn.cookie } });
    assert.equal(cancel.status, 303);
    assert.equal(new URL(cancel.headers.get('location')).searchParams.get('google'), 'cancelled');
    assert.equal(cancel.headers.get('referrer-policy'), 'no-referrer');
    const replay = await fetch(callback, { redirect: 'manual', headers: { Cookie: signIn.cookie } });
    assert.equal(replay.status, 303);
    assert.equal(new URL(replay.headers.get('location')).searchParams.get('google'), 'failed');
  } finally {
    await running?.stop();
    await rm(directory, { force: true, recursive: true });
  }
});
