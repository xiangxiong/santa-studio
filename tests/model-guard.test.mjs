import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { handleApi } from '../worker/api.mjs';
import { checkout, checkoutStatus, paymentWebhook, testCheckoutCredits, waffoCheckoutPacks } from '../worker/checkout.mjs';
import {
  balance, decideManualReview, generate, listManualReviews, pollGeneration, readManualReviewImage,
} from '../worker/generation.mjs';
import { HttpError } from '../worker/http.mjs';
import { familyImage } from '../worker/kie-media.mjs';
import { getConfig } from '../worker/providers.mjs';
import { requireUnrestricted, submitSupport } from '../worker/support.mjs';

const sqlite = await import('node:sqlite').catch((error) => {
  if (error.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw error;
  return null;
});
const sqliteRequired = { skip: sqlite ? false : 'Node with built-in SQLite is required.' };
const origin = 'https://studio.example.test';
const modelName = 'Fixture Image Model';
const modelProvider = 'Fixture Media Provider';
const samplePrompt = 'A seasonal portrait';
const fixturePhoto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/9ioAAAAASUVORK5CYII=', 'base64');

function localDatabase(t) {
  const sql = new sqlite.DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort().filter(name => name.endsWith('.sql'))) {
    sql.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

  function statement(query, values = []) {
    const numbered = [];
    const prepared = sql.prepare(query.replace(/\?(\d+)\b/g, (_, index) => {
      numbered.push(values[Number(index) - 1]);
      return '?';
    }));
    const parameters = numbered.length ? numbered : values;
    const select = () => ({ results: prepared.all(...parameters) });
    const run = () => ({ meta: { changes: prepared.run(...parameters).changes } });
    return {
      bind: (...bound) => statement(query, bound),
      first: async () => prepared.get(...parameters),
      all: async () => select(),
      run: async () => run(),
      execute: /^\s*SELECT\b/i.test(query) ? select : run,
    };
  }

  return {
    sql,
    db: {
      prepare: statement,
      async batch(statements) {
        sql.exec('BEGIN');
        try {
          const result = statements.map(operation => operation.execute());
          sql.exec('COMMIT');
          return result;
        } catch (error) {
          sql.exec('ROLLBACK');
          throw error;
        }
      },
    },
  };
}

function fakeProviders(t, { kie = false } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = {
    CONTENT_REVIEW_ENABLED: 'true',
    IMAGE_ENDPOINT: 'https://media-provider.example.test/generate',
    IMAGE_MODEL_NAME: modelName,
    IMAGE_MODEL_PROVIDER: modelProvider,
    MODERATION_ENDPOINT: 'https://moderation.example.test/inspect',
    GOOGLE_CLIENT_ID: 'santa-studio-fixture.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'fixture-google-secret',
    PROMPT_SIFT_MERCHANT_ID: 'MER_' + 'a'.repeat(22),
    PROMPT_SIFT_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }),
  };
  const config = getConfig(env, origin);
  const calls = [];
  const behavior = { siftAction: 'allow', outputAllowed: true, modelMatches: true };
  if (kie) {
    config.adapters.image = null;
    config.models.image = { mode: 'demo' };
    config.kie = {
      key: 'fixture-key', timeoutMs: 1000,
      model: { mode: 'live', name: 'Nano Banana 2', provider: 'Google', gateway: 'Kie.ai' },
    };
  }
  let taskId;
  const kieResultUrl = 'https://tempfile.aiquickdraw.com/generated-family.png';
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (kie && url.hostname === 'kieai.redpandaai.co') {
      calls.push('upload');
      assert.equal(options.body.get('file').type, 'image/png');
      return Response.json({
        success: true, code: 200,
        data: { downloadUrl: 'https://tempfile.redpandaai.co/family-reference.png' },
      });
    }
    if (kie && url.hostname === 'api.kie.ai') {
      if (url.pathname.endsWith('/createTask')) {
        calls.push('create');
        if (behavior.ambiguous) throw new Error('Fixture dropped the response to the create request.');
        taskId = 'kie-fixture-' + randomUUID();
        return Response.json({ code: 200, data: { taskId } });
      }
      calls.push('status');
      assert.equal(url.searchParams.get('taskId'), taskId);
      return Response.json({ code: 200, data: {
        taskId, model: 'nano-banana-2', state: behavior.kieState ?? 'generating',
        resultJson: JSON.stringify({ resultUrls: [kieResultUrl] }),
      } });
    }
    if (kie && url.href === kieResultUrl) {
      calls.push('download');
      if (behavior.downloadUnavailable) return new Response(null, { status: 503 });
      return new Response(fixturePhoto, { headers: { 'Content-Type': 'image/png' } });
    }
    const payload = JSON.parse(options.body);
    if (url.hostname === 'api.waffo.ai') {
      assert.equal(url.pathname, '/v1/actions/verification/scan-prompt');
      assert.equal(options.headers['X-Merchant-Id'], env.PROMPT_SIFT_MERCHANT_ID);
      const timestamp = options.headers['X-Timestamp'];
      const bodyHash = createHash('sha256').update(options.body).digest('base64');
      const canonical = Buffer.from(['POST', url.pathname, timestamp, bodyHash].join('\n'));
      assert.ok(verify('sha256', canonical, publicKey, Buffer.from(options.headers['X-Signature'], 'base64')));
      assert.deepEqual(payload, { prompt: samplePrompt, semantic: 'enforce' });
      calls.push('sift');
      const action = behavior.siftAction;
      const reason = { allow: 'allowed', review: 'review_required', block: 'restricted_content' }[action];
      return Response.json({ data: {
        action, requestId: 'sift-fixture',
        reasonCode: behavior.siftReason ?? reason,
        semanticStatus: behavior.siftStatus ?? 'scored',
        matchedCategories: behavior.siftCategories ?? [],
      } });
    }
    if (url.hostname === 'moderation.example.test') {
      if (payload.stage === 'input') {
        assert.equal(payload.prompt, samplePrompt);
        assert.equal(payload.photos.length, 1);
        assert.deepEqual(Object.keys(payload.photos[0]), ['dataUrl']);
        calls.push('input');
        return Response.json({ allowed: true, requestId: 'input-fixture' });
      }
      assert.equal(payload.stage, 'output');
      assert.equal(payload.resultUrl, kie ? kieResultUrl : 'https://results.example.test/render.png');
      assert.equal(payload.downloadUrl, kie ? undefined : 'https://results.example.test/download.png');
      calls.push('output');
      if (behavior.outputUnavailable) return Response.json({ error: 'fixture unavailable' }, { status: 503 });
      return Response.json({ allowed: behavior.outputAllowed, requestId: 'output-fixture' });
    }
    if (url.hostname === 'media-provider.example.test') {
      assert.equal(payload.modelName, modelName);
      assert.equal(payload.modelProvider, modelProvider);
      assert.equal(payload.safetyEnabled, true);
      assert.equal(payload.photos[0].name, 'photo-1');
      calls.push('generate');
      return Response.json({
        resultUrl: 'https://results.example.test/render.png',
        downloadUrl: 'https://results.example.test/download.png',
        modelName: behavior.modelMatches ? modelName : 'Different Model',
        modelProvider,
      });
    }
    assert.fail('This test only allows mocked provider calls.');
  });
  return { env, config, calls, behavior };
}

const session = { id: 'session-fixture', email: 'user@example.test', verified: true };
const googleSession = { ...session, walletId: 'g:100000000000000000001' };
const updatedGoogleSession = { ...googleSession, id: 'second-session', email: 'updated@example.test' };
const otherGoogleSession = { ...googleSession, id: 'other-session', walletId: 'g:100000000000000000002' };
function photoRequest() {
  return {
    requestId: randomUUID(), tool: 'photo', template: 'solo-portrait', ratio: '3:4',
    description: samplePrompt, options: {}, confirmedRights: true,
    photos: [{ name: 'private.png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==' }],
  };
}

test('production browser previews continue after an exhausted trial without issuing credits', sqliteRequired, async (t) => {
  const { sql, db } = localDatabase(t);
  const localDemo = getConfig({ STUDIO_MODE: 'demo' }, origin);
  const production = getConfig({}, origin);
  const input = {
    ...photoRequest(), photos: [], description: '', localPreview: true, photoCount: 1, confirmedRights: false,
  };
  const oldTrial = await generate(db, googleSession, input, localDemo);
  assert.equal(oldTrial.demo, true);
  assert.equal((await balance(db, googleSession, production)).freeAvailable, false);
  sql.prepare('INSERT INTO credits VALUES (?, ?, ?, ?, ?, ?)')
    .run('live-fixture-credit', googleSession.walletId, 'live', 'image', 1, Date.now() + 60_000);

  const next = { ...input, requestId: randomUUID() };
  await assert.rejects(generate(db, googleSession, next, localDemo), { code: 'insufficient_credits' });
  await assert.rejects(generate(db, googleSession, next, {
    ...production, waffo: {}, waffoProductIds: { 'photo-3': 'fixture-test-product' },
  }), { code: 'insufficient_credits' });
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('A browser preview must not call providers.'));
  const preview = await generate(db, googleSession, next, production);
  assert.equal(preview.demo, true);
  assert.equal(preview.watermarked, true);
  assert.equal(preview.resultUrl, undefined);
  assert.deepEqual(await generate(db, googleSession, next, production), preview);
  assert.equal(sql.prepare('SELECT reservation FROM generation_jobs WHERE id = ?').get(preview.resultRef).reservation, 'preview');
  assert.equal((await balance(db, googleSession, production)).credits, 0);
  assert.equal(sql.prepare('SELECT remaining FROM credits WHERE id = ?').get('live-fixture-credit').remaining, 1);
  assert.equal(fetch.mock.callCount(), 0);

  await assert.rejects(generate(db, googleSession, { ...next, requestId: randomUUID(), photoCount: 2 }, production),
    { code: 'invalid_photo_count' });
  await assert.rejects(generate(db, googleSession, { ...next, requestId: randomUUID(), localPreview: false }, production),
    { code: 'invalid_photo_count' });
});

test('production browser prompt screening audits Waffo verdicts without sending media or account data', sqliteRequired, async t => {
  const { sql, db } = localDatabase(t);
  const { env, calls, behavior } = fakeProviders(t);
  const config = getConfig({
    CONTENT_REVIEW_ENABLED: 'true',
    PROMPT_SIFT_ENABLED: 'true',
    PROMPT_SIFT_MERCHANT_ID: env.PROMPT_SIFT_MERCHANT_ID,
    PROMPT_SIFT_PRIVATE_KEY: env.PROMPT_SIFT_PRIVATE_KEY,
  }, origin);
  assert.equal(config.moderation, null);
  const preview = { ...photoRequest(), photos: [], localPreview: true, photoCount: 1, confirmedRights: false };

  const stale = { ...preview, requestId: randomUUID() };
  assert.equal((await generate(db, googleSession, stale, getConfig({}, origin))).demo, true);
  await assert.rejects(generate(db, googleSession, stale, config), { code: 'request_id_conflict' });
  const staleBlank = { ...stale, requestId: randomUUID(), description: '' };
  const cachedBlank = await generate(db, googleSession, staleBlank, getConfig({}, origin));
  assert.deepEqual(await generate(db, googleSession, staleBlank, config), cachedBlank);
  assert.deepEqual(calls, []);

  behavior.siftCategories = ['adult_nsfw'];
  behavior.siftStatus = 'skipped_budget';
  const result = await generate(db, googleSession, preview, config);
  assert.equal(result.demo, true);
  assert.deepEqual(await generate(db, googleSession, preview, config), result);
  const audit = sql.prepare('SELECT outcome, request_id, metadata_json FROM generation_moderation_checks WHERE job_id = ? AND stage = ?')
    .get(result.resultRef, 'prompt_sift');
  assert.equal(audit.outcome, 'allow');
  assert.equal(audit.request_id, 'sift-fixture');
  assert.deepEqual(JSON.parse(audit.metadata_json).categories, ['adult_nsfw']);
  assert.ok(!audit.metadata_json.includes(samplePrompt));
  assert.deepEqual(calls, ['sift']);

  behavior.siftAction = 'review';
  await assert.rejects(generate(db, googleSession, { ...preview, requestId: randomUUID() }, config), { code: 'moderation_review' });
  behavior.siftAction = 'block';
  await assert.rejects(generate(db, googleSession, { ...preview, requestId: randomUUID() }, config), { code: 'content_blocked' });
  behavior.siftAction = 'allow';
  behavior.siftStatus = 'provider_timeout';
  await assert.rejects(generate(db, googleSession, { ...preview, requestId: randomUUID() }, config), { code: 'moderation_unavailable' });
  behavior.siftAction = 'review';
  behavior.siftStatus = 'skipped_budget';
  behavior.siftReason = 'service_degraded';
  await assert.rejects(generate(db, googleSession, { ...preview, requestId: randomUUID() }, config), { code: 'moderation_unavailable' });
  assert.deepEqual(calls, ['sift', 'sift', 'sift', 'sift', 'sift']);

  const unavailable = getConfig({ CONTENT_REVIEW_ENABLED: 'true', PROMPT_SIFT_ENABLED: 'true' }, origin);
  await assert.rejects(generate(db, googleSession, { ...preview, requestId: randomUUID() }, unavailable), { code: 'moderation_unavailable' });
  const blank = await generate(db, googleSession, { ...preview, requestId: randomUUID(), description: '' }, unavailable);
  assert.equal(sql.prepare('SELECT outcome FROM generation_moderation_checks WHERE job_id = ? AND stage = ?')
    .get(blank.resultRef, 'prompt_sift').outcome, 'skipped');
  assert.equal(calls.length, 5);
});

test('live generation discloses the attested model, records staged checks and respects result removal', sqliteRequired, async (t) => {
  const { sql, db } = localDatabase(t);
  const { env, config, calls } = fakeProviders(t);
  assert.deepEqual(getConfig({}, origin).models, { image: { mode: 'demo' }, video: { mode: 'demo' } });
  assert.throws(() => getConfig({ ...env, IMAGE_MODEL_NAME: '' }, origin), /exact model name/);
  assert.throws(() => getConfig({ ...env, MODERATION_ENDPOINT: '' }, origin), /moderation endpoint/);
  assert.throws(() => getConfig({ ...env, PROMPT_SIFT_PRIVATE_KEY: '' }, origin), /Prompt Sift/);

  const input = photoRequest();
  const result = await generate(db, session, input, config);
  assert.deepEqual(calls, ['sift', 'input', 'generate', 'output']);
  assert.deepEqual(result.model, { mode: 'live', name: modelName, provider: modelProvider });
  assert.deepEqual(await generate(db, session, input, config), result);
  assert.equal(calls.length, 4);

  const checks = sql.prepare('SELECT stage, outcome, request_id, metadata_json FROM generation_moderation_checks WHERE job_id = ?')
    .all(result.resultRef);
  assert.deepEqual(Object.fromEntries(checks.map(({ stage, request_id }) => [stage, request_id])), {
    keyword: null, prompt_sift: 'sift-fixture', input: 'input-fixture', output: 'output-fixture',
  });
  assert.ok(checks.every(({ outcome }) => outcome === 'allow'));
  assert.ok(!JSON.stringify(checks).includes(samplePrompt));
  assert.ok(!JSON.stringify(checks).includes('private.png'));

  sql.prepare('INSERT INTO moderation_removals (job_id, reason, removed_at) VALUES (?, ?, ?)')
    .run(result.resultRef, 'Confirmed report', Date.now());
  await assert.rejects(generate(db, session, input, config), { status: 410, code: 'content_removed' });
  assert.equal(calls.length, 4);
});

test('a review, a blocked output or a model mismatch never delivers a result and restores credit', sqliteRequired, async (t) => {
  const { sql, db } = localDatabase(t);
  const { config, calls, behavior } = fakeProviders(t);
  sql.prepare('INSERT INTO credits VALUES (?, ?, ?, ?, ?, ?)')
    .run('credit-fixture', 'u:' + session.email, 'live', 'image', 1, Date.now() + 60_000);

  behavior.siftAction = 'review';
  await assert.rejects(generate(db, session, photoRequest(), config), { status: 409, code: 'moderation_review' });
  assert.deepEqual(calls.splice(0), ['sift']);
  assert.equal((await balance(db, session, config)).credits, 1);

  behavior.siftAction = 'allow';
  behavior.outputAllowed = false;
  await assert.rejects(generate(db, session, photoRequest(), config), { status: 422, code: 'content_blocked' });
  assert.deepEqual(calls.splice(0), ['sift', 'input', 'generate', 'output']);
  assert.equal((await balance(db, session, config)).credits, 1);

  behavior.outputAllowed = true;
  behavior.modelMatches = false;
  await assert.rejects(generate(db, session, photoRequest(), config), { status: 502, code: 'model_mismatch' });
  assert.deepEqual(calls, ['sift', 'input', 'generate']);
  assert.equal((await balance(db, session, config)).credits, 1);
  assert.equal(sql.prepare("SELECT COUNT(*) AS total FROM generation_jobs WHERE state = 'succeeded'").get().total, 0);
});

function familyRequest() {
  return { ...photoRequest(), tool: 'family', template: 'family-of-3' };
}

function allowKiePoll(sql, requestId) {
  sql.prepare('UPDATE generation_jobs SET provider_poll_after = 0 WHERE request_id = ?').run(requestId);
}

function fakeReviewBucket() {
  const objects = new Map();
  const bucket = {
    async put(key, data, options) {
      const response = new Response(data);
      objects.set(key, { bytes: await response.arrayBuffer(), meta: options?.httpMetadata });
    },
    async get(key) {
      const stored = objects.get(key);
      if (!stored) return null;
      const response = new Response(stored.bytes);
      return {
        body: response.body, httpMetadata: stored.meta,
        json: () => response.json(), arrayBuffer: () => response.arrayBuffer(),
      };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
    },
  };
  return { bucket, objects };
}

test('Kie manual reviews gate reference submission and delivery of the exact reviewed output', sqliteRequired, async t => {
  const { db, sql } = localDatabase(t);
  const { config, calls, behavior } = fakeProviders(t, { kie: true });
  const { bucket, objects } = fakeReviewBucket();
  config.kie.manual = true;
  config.moderation = null;
  config.reviewBucket = bucket;
  const reviewerSubject = '100000000000000000009';
  config.reviewers = new Set([reviewerSubject]);
  const input = familyRequest();
  const submitted = await generate(db, googleSession, input, config);
  assert.equal(submitted.reviewStage, 'input');
  assert.deepEqual(await generate(db, googleSession, input, config), submitted);
  assert.deepEqual(calls, ['sift']);
  const [review] = await listManualReviews(db, config);
  assert.equal(review.stage, 'input');
  assert.equal(review.photoCount, 1);
  const id = review.jobId;
  const imageUrl = new URL('/api/generation-media/' + id, origin);
  await assert.rejects(familyImage(db, googleSession, id, imageUrl, new Headers(), bucket), { status: 404 });
  const original = await readManualReviewImage(db, config, id, 'input', 0);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), Buffer.from(input.photos[0].dataUrl.split(',')[1], 'base64'));
  await assert.rejects(decideManualReview(db, config, {
    jobId: id, stage: 'input', decision: 'approve', reviewerSubject: 'unlisted',
  }), { status: 403 });
  const response = await Promise.allSettled(Array.from({ length: 2 }, () => decideManualReview(db, config, {
    jobId: id, stage: 'input', decision: 'approve', reviewerSubject,
  })));
  assert.equal(response.filter(item => item.status === 'fulfilled').length, 1);
  assert.deepEqual(calls, ['sift', 'upload', 'create']);
  assert.equal(objects.size, 0);
  behavior.kieState = 'success';
  behavior.downloadUnavailable = true;
  allowKiePoll(sql, input.requestId);
  const staging = await pollGeneration(db, googleSession, input.requestId, config);
  assert.equal(staging.pending, true);
  assert.equal(staging.reviewStage, undefined);
  behavior.downloadUnavailable = false;
  allowKiePoll(sql, input.requestId);
  const waiting = await pollGeneration(db, googleSession, input.requestId, config);
  assert.equal(waiting.reviewStage, 'output');
  assert.equal(waiting.resultUrl, undefined);
  assert.deepEqual(await generate(db, googleSession, input, config), waiting);
  const completedCalls = ['sift', 'upload', 'create', 'status', 'download', 'status', 'download'];
  assert.deepEqual(calls, completedCalls);
  await assert.rejects(familyImage(db, googleSession, id, imageUrl, new Headers(), bucket), { status: 404 });
  const reviewed = await readManualReviewImage(db, config, id, 'output', 0);
  assert.deepEqual(Buffer.from(await reviewed.arrayBuffer()), fixturePhoto);
  assert.deepEqual(await decideManualReview(db, config, {
    jobId: id, stage: 'output', decision: 'approve', reviewerSubject,
  }), { status: 'approved' });
  const completed = await pollGeneration(db, googleSession, input.requestId, config);
  assert.equal(completed.reviewedMedia, true);
  assert.equal(completed.resultRef, id);
  assert.equal(completed.resultUrl, undefined);
  const ownerImage = await familyImage(db, googleSession, id, imageUrl, new Headers(), bucket);
  assert.deepEqual(Buffer.from(await ownerImage.arrayBuffer()), fixturePhoto);
  await assert.rejects(familyImage(db, otherGoogleSession, id, imageUrl, new Headers(), bucket), { status: 404 });
  assert.deepEqual(calls, completedCalls);
  const approvals = sql.prepare("SELECT stage, outcome, metadata_json FROM generation_moderation_checks WHERE job_id = ? AND stage IN ('input', 'output') ORDER BY stage").all(id);
  assert.deepEqual(approvals.map(row => [row.stage, row.outcome, JSON.parse(row.metadata_json).reviewer]), [
    ['input', 'allow', reviewerSubject], ['output', 'allow', reviewerSubject],
  ]);

  sql.prepare('INSERT INTO credits VALUES (?, ?, ?, ?, ?, ?)')
    .run('manual-rejection-credit', googleSession.walletId, 'live', 'image', 1, Date.now() + 60_000);
  const rejected = familyRequest();
  await generate(db, googleSession, rejected, config);
  assert.equal((await balance(db, googleSession, config)).familyBalance.credits, 0);
  const [second] = await listManualReviews(db, config);
  await decideManualReview(db, config, {
    jobId: second.jobId, stage: 'input', decision: 'reject', reviewerSubject,
  });
  assert.equal((await balance(db, googleSession, config)).familyBalance.credits, 1);
  await assert.rejects(generate(db, googleSession, rejected, config), { code: 'content_blocked' });
  assert.deepEqual(calls, [...completedCalls, 'sift']);
  assert.equal(objects.size, 1);
});

test('Worker Solo Portrait keeps legacy browser replay and sends approved photos to Kie once', sqliteRequired, async t => {
  const { db, sql } = localDatabase(t);
  const { env, calls, behavior } = fakeProviders(t, { kie: true });
  const { bucket } = fakeReviewBucket();
  const reviewerSubject = '100000000000000000009';
  const token = randomUUID();
  const now = Date.now();
  sql.prepare('INSERT INTO studio_google_accounts (subject, wallet_id, created_at) VALUES (?, ?, ?)')
    .run(googleSession.walletId.slice(2), googleSession.walletId, now);
  sql.prepare(`INSERT INTO studio_sessions (id, email, verified, wallet_id, token_hash, created_at, expires_at)
    VALUES (?, ?, 1, ?, ?, ?, ?)`)
    .run(googleSession.id, googleSession.email, googleSession.walletId, createHash('sha256').update(token).digest('hex'), now, now + 60_000);
  const workerEnv = {
    ...env, IMAGE_ENDPOINT: undefined, MODERATION_ENDPOINT: undefined, DB: { withSession: () => db },
    KIE_FAMILY_ENABLED: 'true', KIE_FAMILY_MANUAL_REVIEW: 'true', KIE_API_KEY: 'fixture-key',
    KIE_ALL_IMAGES: 'false',
    FAMILY_REVIEW_MEDIA: bucket, MODERATION_ADMIN_GOOGLE_SUBS: reviewerSubject,
  };
  async function request(path, input) {
    const url = new URL(path, origin);
    const headers = { Cookie: 'santa_studio_session=' + token };
    if (input) Object.assign(headers, { 'Content-Type': 'application/json', Origin: origin });
    return handleApi(new Request(url, {
      method: input ? 'POST' : 'GET', headers, body: input ? JSON.stringify(input) : undefined,
    }), workerEnv, url);
  }
  async function submit(input, status) {
    const result = await request('/api/generate', input);
    assert.equal(result.status, status);
    return result.json();
  }

  const legacy = { ...photoRequest(), photos: [], description: '', confirmedRights: false, localPreview: true, photoCount: 1 };
  const original = await submit(legacy, 200);
  assert.equal(original.demo, true);
  assert.equal(original.session.models.photo, undefined);

  workerEnv.KIE_SOLO_PORTRAIT_ENABLED = 'true';
  const replay = await submit(legacy, 200);
  assert.equal(replay.resultRef, original.resultRef);
  assert.equal(replay.renderLocation, 'browser');
  assert.equal(replay.resultUrl, undefined);
  assert.equal(replay.session.capabilities.photoManualReview, true);
  assert.equal(replay.session.familyBalance.freeAvailable, true);
  assert.deepEqual(replay.session.models.photo, { ...replay.session.models.family, templates: ['solo-portrait'] });
  assert.deepEqual(replay.session.models.image, { mode: 'demo' });
  const otherTemplate = await submit({ ...legacy, requestId: randomUUID(), template: 'candy-cane' }, 200);
  assert.equal(otherTemplate.renderLocation, 'browser');
  assert.deepEqual(calls, []);

  const input = photoRequest();
  assert.equal((await submit({ ...input, photos: [] }, 422)).code, 'invalid_photo_count');
  assert.equal((await submit({ ...input, confirmedRights: false }, 422)).code, 'source_consent_required');
  assert.equal((await submit({ ...input, localPreview: true }, 422)).code, 'invalid_settings');
  sql.prepare('INSERT INTO credits VALUES (?, ?, ?, ?, ?, ?)')
    .run('solo-live-credit', googleSession.walletId, 'live', 'image', 1, Date.now() + 60_000);
  const submitted = await submit(input, 202);
  assert.equal(submitted.reviewStage, 'input');
  assert.equal(submitted.resultUrl, undefined);
  assert.deepEqual(await submit(input, 202), submitted);
  const config = getConfig(workerEnv, origin);
  const [job] = await listManualReviews(db, config);
  assert.equal(job.templateId, 'solo-portrait');
  assert.equal(job.photoCount, 1);
  assert.deepEqual(calls, ['sift']);

  const statusUrl = '/api/generate/' + input.requestId;
  const mediaUrl = '/api/generation-media/' + job.jobId;
  assert.equal((await request(mediaUrl)).status, 404);
  await decideManualReview(db, config, { jobId: job.jobId, stage: 'input', decision: 'approve', reviewerSubject });
  assert.deepEqual(calls, ['sift', 'upload', 'create']);
  behavior.kieState = 'success';
  allowKiePoll(sql, input.requestId);
  const waiting = await request(statusUrl);
  assert.equal(waiting.status, 202);
  assert.equal((await waiting.json()).reviewStage, 'output');
  assert.equal((await request(mediaUrl)).status, 404);
  await decideManualReview(db, config, { jobId: job.jobId, stage: 'output', decision: 'approve', reviewerSubject });
  const response = await request(statusUrl);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.demo, false);
  assert.equal(result.templateId, 'solo-portrait');
  assert.deepEqual(result.model, config.kie.model);
  assert.equal(result.resultUrl, mediaUrl);
  assert.equal(result.downloadUrl, mediaUrl + '?download=1');
  assert.equal((await submit(input, 200)).resultRef, job.jobId);
  const image = await request(result.downloadUrl);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-disposition'), 'attachment; filename="santa-studio-solo-portrait.png"');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), fixturePhoto);
  assert.deepEqual(calls, ['sift', 'upload', 'create', 'status', 'download']);
});

test('Kie persists one paid task across duplicate submissions and screens a result once before delivery', sqliteRequired, async (t) => {
  const { sql, db } = localDatabase(t);
  const { config, calls, behavior } = fakeProviders(t, { kie: true });
  const session = googleSession;
  const input = familyRequest();
  await assert.rejects(generate(db, session, { ...input, confirmedRights: false }, config), { code: 'source_consent_required' });
  const submissions = await Promise.all([generate(db, session, input, config), generate(db, session, input, config)]);
  assert.ok(submissions.every(result => result.pending && result.requestId === input.requestId));
  assert.deepEqual(calls, ['sift', 'input', 'upload', 'create']);
  assert.deepEqual((await balance(db, session, config)).familyBalance, { credits: 0, freeAvailable: false });
  assert.equal((await balance(db, session, config)).freeAvailable, true);
  await assert.rejects(pollGeneration(db, otherGoogleSession, input.requestId, config), { code: 'generation_not_found' });
  await assert.rejects(generate(db, session, { ...input, ratio: '1:1' }, config), { code: 'request_id_conflict' });

  allowKiePoll(sql, input.requestId);
  assert.equal((await pollGeneration(db, session, input.requestId, config)).pending, true);
  assert.deepEqual(calls.splice(0), ['sift', 'input', 'upload', 'create', 'status']);
  allowKiePoll(sql, input.requestId);
  behavior.kieState = 'success';
  const results = await Promise.all([
    pollGeneration(db, session, input.requestId, config), pollGeneration(db, session, input.requestId, config),
  ]);
  const result = results.find(entry => !entry.pending);
  assert.ok(result);
  assert.equal(result.templateId, input.template);
  assert.equal(result.ratio, input.ratio);
  assert.equal(result.demo, false);
  assert.deepEqual(result.model, config.kie.model);
  assert.deepEqual(calls, ['status', 'output']);
  assert.deepEqual(await generate(db, session, input, config), result);
  assert.deepEqual(await pollGeneration(db, updatedGoogleSession, input.requestId, config), result);
  assert.equal((await balance(db, updatedGoogleSession, config)).familyBalance.freeAvailable, false);
  assert.deepEqual(calls, ['status', 'output']);

  const stored = sql.prepare('SELECT wallet_id, provider_settings, provider_task_id FROM generation_jobs WHERE id = ?').get(result.resultRef);
  assert.equal(stored.wallet_id, googleSession.walletId);
  assert.deepEqual(JSON.parse(stored.provider_settings), { templateId: input.template, ratio: input.ratio });
  assert.ok(stored.provider_task_id.startsWith('kie-fixture-'));
  sql.prepare('INSERT INTO moderation_removals (job_id, reason, removed_at) VALUES (?, ?, ?)')
    .run(result.resultRef, 'Fixture removal', Date.now());
  await assert.rejects(pollGeneration(db, session, input.requestId, config), { code: 'content_removed' });
});

test('Direct Solo generation skips the manual queue, keeps Prompt Sift, and releases only automatically checked bytes', sqliteRequired, async t => {
  const { db, sql } = localDatabase(t);
  const { env, config, calls, behavior } = fakeProviders(t, { kie: true });
  const { bucket, objects } = fakeReviewBucket();
  config.kie.manual = true;
  config.moderation = null;
  config.models.photo = { ...config.kie.model, templates: ['solo-portrait'] };
  config.reviewBucket = bucket;
  config.reviewers = new Set(['100000000000000000009']);
  const legacy = familyRequest();
  assert.equal((await generate(db, otherGoogleSession, legacy, config)).reviewStage, 'input');
  const [queued] = await listManualReviews(db, config);

  const directConfig = {
    ...env, IMAGE_ENDPOINT: undefined, MODERATION_ENDPOINT: undefined, KIE_API_KEY: config.kie.key,
    KIE_FAMILY_ENABLED: 'true', KIE_FAMILY_DIRECT: 'true', KIE_SOLO_PORTRAIT_ENABLED: 'true',
  };
  assert.equal(getConfig(directConfig, origin).models.photo.mode, 'unavailable');
  const provisioned = getConfig({ ...directConfig, FAMILY_REVIEW_MEDIA: bucket }, origin);
  assert.equal(provisioned.models.photo.mode, 'live');
  assert.equal(provisioned.kie.direct, true);
  config.kie.direct = true;
  let verdict;
  let scanId;
  let ambiguousScan = false;
  config.kieOutputScreen = {
    timeoutMs: 1000,
    async start(resultUrl) {
      calls.push('automatic-output-start');
      assert.equal(resultUrl, 'https://tempfile.aiquickdraw.com/generated-family.png');
      if (ambiguousScan) throw new HttpError(503, 'kie_screen_submission_unknown', 'Fixture could not confirm the request.');
      scanId = 'automatic-fixture-' + randomUUID();
      return scanId;
    },
    async poll(id) {
      calls.push('automatic-output-poll');
      assert.equal(id, scanId);
      if (!verdict) throw new HttpError(503, 'moderation_unavailable', 'Fixture unavailable.');
      return verdict;
    },
  };
  const input = photoRequest();
  const submissions = await Promise.all([generate(db, googleSession, input, config), generate(db, googleSession, input, config)]);
  assert.ok(submissions.every(result => result.pending && result.requestId === input.requestId && !result.reviewStage));
  assert.deepEqual(calls, ['sift', 'sift', 'upload', 'create']);
  assert.deepEqual((await listManualReviews(db, config)).map(job => job.jobId), [queued.jobId]);
  assert.equal((await generate(db, otherGoogleSession, legacy, config)).reviewStage, 'input');
  assert.equal((await pollGeneration(db, otherGoogleSession, legacy.requestId, config)).reviewStage, 'input');
  const id = sql.prepare('SELECT id FROM generation_jobs WHERE request_id = ?').get(input.requestId).id;
  const path = new URL('/api/generation-media/' + id, origin);
  await assert.rejects(familyImage(db, googleSession, id, path, new Headers(), bucket), { status: 404 });

  behavior.kieState = 'success';
  allowKiePoll(sql, input.requestId);
  const scanning = await pollGeneration(db, googleSession, input.requestId, config);
  assert.equal(scanning.pending, true);
  assert.equal(scanning.reviewStage, undefined);
  allowKiePoll(sql, input.requestId);
  const held = await pollGeneration(db, googleSession, input.requestId, config);
  assert.equal(held.pending, true);
  assert.equal(held.reviewStage, undefined);
  await assert.rejects(familyImage(db, googleSession, id, path, new Headers(), bucket), { status: 404 });
  assert.equal(objects.size, 2); // Only the pre-existing manual job's settings and reference.
  verdict = { decision: 'allow', requestId: 'fixture-safe-result' };
  behavior.downloadUnavailable = true;
  allowKiePoll(sql, input.requestId);
  assert.equal((await pollGeneration(db, googleSession, input.requestId, config)).pending, true);
  behavior.downloadUnavailable = false;
  allowKiePoll(sql, input.requestId);
  const polled = await Promise.all([
    pollGeneration(db, googleSession, input.requestId, config), pollGeneration(db, googleSession, input.requestId, config),
  ]);
  const completed = polled.find(result => !result.pending);
  assert.equal(completed.resultRef, id);
  assert.equal(completed.templateId, input.template);
  assert.equal(completed.reviewedMedia, true);
  assert.equal(completed.automaticOutput, undefined);
  assert.deepEqual(await generate(db, googleSession, input, config), completed);
  const image = await familyImage(db, googleSession, id, path, new Headers(), bucket);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), fixturePhoto);
  await assert.rejects(familyImage(db, otherGoogleSession, id, path, new Headers(), bucket), { status: 404 });
  assert.deepEqual(calls, [
    'sift', 'sift', 'upload', 'create', 'status', 'automatic-output-start',
    'automatic-output-poll', 'automatic-output-poll', 'download', 'download',
  ]);
  const audits = sql.prepare("SELECT * FROM generation_moderation_checks WHERE job_id = ? AND stage = 'output' ORDER BY checked_at").all(id);
  assert.deepEqual(audits.map(row => [row.outcome, JSON.parse(row.metadata_json).method]), [['allow', 'automatic']]);
  assert.equal(audits[0].request_id, 'fixture-safe-result');

  sql.prepare('INSERT INTO credits VALUES (?, ?, ?, ?, ?, ?)')
    .run('direct-block-credit', googleSession.walletId, 'live', 'image', 1, Date.now() + 60_000);
  const blocked = familyRequest();
  await generate(db, googleSession, blocked, config);
  verdict = { decision: 'block', categories: ['violence'], requestId: 'fixture-blocked-result' };
  allowKiePoll(sql, blocked.requestId);
  assert.equal((await pollGeneration(db, googleSession, blocked.requestId, config)).pending, true);
  allowKiePoll(sql, blocked.requestId);
  await assert.rejects(pollGeneration(db, googleSession, blocked.requestId, config), { code: 'content_blocked' });
  await assert.rejects(generate(db, googleSession, blocked, config), { code: 'content_blocked' });
  assert.equal((await balance(db, googleSession, config)).familyBalance.credits, 1);
  assert.equal(objects.size, 3); // No rejected output was saved.

  const uncertain = familyRequest();
  await generate(db, googleSession, uncertain, config);
  ambiguousScan = true;
  allowKiePoll(sql, uncertain.requestId);
  await assert.rejects(pollGeneration(db, googleSession, uncertain.requestId, config), { code: 'kie_screen_submission_unknown' });
  await assert.rejects(pollGeneration(db, googleSession, uncertain.requestId, config), { code: 'kie_screen_submission_unknown' });
  assert.equal(calls.filter(call => call === 'automatic-output-start').length, 3);
  assert.equal((await balance(db, googleSession, config)).familyBalance.credits, 1);
});

test('checkout and support use the same Google account wallet across email changes', sqliteRequired, async t => {
  const { sql, db } = localDatabase(t);
  const adapterUrl = new URL('https://checkout.example.test/start');
  const checkoutUrl = 'https://checkout.example.test/order';
  const mockedFetch = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.href, adapterUrl.href);
    return Response.json({ checkoutUrl });
  });
  const pack = { id: 'photo-1', priceCents: 199, creditKind: 'image', credits: 1 };
  const config = {
    mode: 'production',
    publicOrigin: origin,
    adapters: { image: {}, checkout: { url: adapterUrl, timeoutMs: 10_000 } },
    packs: { [pack.id]: pack },
  };
  const input = { pack: pack.id, requestId: randomUUID(), returnTo: '/ai-christmas-family-photo?template=family-of-3' };
  const order = await checkout(db, googleSession, input, config);
  assert.equal(order.checkoutUrl, checkoutUrl);
  const genericReturn = JSON.parse(mockedFetch.mock.calls[0].arguments[1].body).returnUrl;
  assert.equal(genericReturn, origin + '/?checkout=returned&order=' + order.orderId);
  assert.deepEqual(await checkout(db, updatedGoogleSession, input, config), order);
  assert.equal(mockedFetch.mock.callCount(), 1);
  assert.deepEqual(await checkoutStatus(db, updatedGoogleSession, order.orderId), { status: 'pending' });
  await assert.rejects(checkoutStatus(db, otherGoogleSession, order.orderId), { code: 'not_found' });
  await assert.rejects(checkoutStatus(db, session, order.orderId), { code: 'not_found' });

  const ticket = await submitSupport(db, updatedGoogleSession, {
    topic: 'billing', message: 'Please review my photo credit order.',
  });
  assert.equal(sql.prepare('SELECT wallet_id FROM support_cases WHERE id = ?').get(ticket.ticket).wallet_id, googleSession.walletId);
  sql.prepare('INSERT INTO moderation_restrictions VALUES (?, ?, ?, ?)')
    .run(googleSession.walletId, 'restricted', 'Fixture restriction', Date.now());
  await assert.rejects(requireUnrestricted(db, updatedGoogleSession), { code: 'account_restricted' });
  await requireUnrestricted(db, otherGoogleSession);
});

test('Waffo checkout binds three hosted photo packs to Google and settles each mode once', sqliteRequired, async t => {
  const { sql, db } = localDatabase(t);
  const studio = getConfig({
    GOOGLE_CLIENT_ID: 'santa-studio-fixture.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'fixture-google-secret',
    KIE_FAMILY_ENABLED: 'true', KIE_API_KEY: 'fixture-kie-key', KIE_ALL_IMAGES: 'false',
  }, origin);
  const storeId = 'STO_' + 'S'.repeat(22);
  const products = {
    'photo-1': 'PROD_' + 'A'.repeat(22),
    'photo-3': 'PROD_' + 'B'.repeat(22),
    'photo-12': 'PROD_' + 'C'.repeat(22),
  };
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const checkoutEnv = {
    DB: { withSession: () => db },
    GOOGLE_CLIENT_ID: 'santa-studio-fixture.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'fixture-google-secret',
    KIE_FAMILY_ENABLED: 'true', KIE_API_KEY: 'fixture-kie-key', KIE_ALL_IMAGES: 'false',
    WAFFO_STORE_ID: storeId, WAFFO_STORE_SLUG: 'studio', WAFFO_MERCHANT_ID: 'MER_' + 'A'.repeat(22),
    WAFFO_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }),
    WAFFO_PRODUCT_PHOTO_1: products['photo-1'], WAFFO_PRODUCT_PHOTO_3: products['photo-3'],
    WAFFO_PRODUCT_PHOTO_12: products['photo-12'],
  };
  for (const mode of ['test', 'live']) {
    const url = new URL('/api/session', origin);
    const response = await handleApi(new Request(url), { ...checkoutEnv, WAFFO_MODE: mode }, url);
    assert.equal(response.status, 200);
    const session = await response.json();
    assert.equal(session.modes.checkout, mode);
    assert.deepEqual(session.capabilities.checkoutPacks, Object.keys(products));
    assert.equal(session.testCheckoutCredits, mode === 'test' ? 0 : undefined);
  }
  const hostedOrigins = [];
  function checkoutConfig(mode) {
    return {
      ...studio, waffoMode: mode, waffoStoreId: storeId, waffoProductIds: products,
      waffo: {
        async createCheckout(details) {
          hostedOrigins.push([mode, details]);
          await new Promise(resolve => setTimeout(resolve, 20));
          return {
            checkoutUrl: 'https://pancake.waffo.ai/store/studio/checkout/cs_' + details.orderId,
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
          };
        },
        verifyWebhook(raw, signature) {
          assert.equal(signature, 'verified-by-provider-fixture');
          const event = JSON.parse(raw);
          if (event.type === 'expired') return null;
          const { type, ...delivery } = event;
          return delivery;
        },
      },
    };
  }
  function deliver(config, event) {
    const path = origin + '/api/payment/waffo/webhook';
    return paymentWebhook(db, new Request(path, {
      method: 'POST', headers: { 'x-waffo-signature': 'verified-by-provider-fixture' }, body: JSON.stringify(event),
    }), config, 'waffo');
  }

  const testConfig = checkoutConfig('test');
  const production = checkoutConfig('live');
  assert.deepEqual(waffoCheckoutPacks(production), Object.keys(products));
  assert.deepEqual(waffoCheckoutPacks({ ...production, kie: null }), []);
  const input = { pack: 'photo-3', requestId: randomUUID() };
  await assert.rejects(checkout(db, session, input, testConfig), { code: 'sign_in_required' });
  await assert.rejects(checkout(db, session, input, production), { code: 'sign_in_required' });
  assert.equal(hostedOrigins.length, 0);

  const [testOrder, repeat] = await Promise.all([
    checkout(db, googleSession, input, testConfig), checkout(db, updatedGoogleSession, input, testConfig),
  ]);
  assert.deepEqual(repeat, testOrder);
  assert.equal(hostedOrigins.length, 1);
  assert.deepEqual(hostedOrigins[0], ['test', {
    orderId: testOrder.orderId, productId: products['photo-3'], amountCents: 499, currency: 'USD',
    buyerIdentity: testOrder.orderId, returnUrl: origin + '/pricing?checkout=returned&order=' + testOrder.orderId,
  }]);
  const paid = {
    orderId: testOrder.orderId, providerOrderId: 'ORD_' + 'A'.repeat(22),
    productId: products['photo-3'], amountCents: 499, currency: 'USD',
  };
  await assert.rejects(checkoutStatus(db, otherGoogleSession, testOrder.orderId), { code: 'not_found' });
  await assert.rejects(deliver(production, paid), { code: 'invalid_payment' });
  await assert.rejects(deliver({ ...testConfig, waffoStoreId: 'wrong-store' }, paid), { code: 'invalid_payment' });
  await assert.rejects(deliver(testConfig, { ...paid, amountCents: 990 }), { code: 'invalid_payment' });
  await assert.rejects(deliver(testConfig, { ...paid, productId: products['photo-12'] }), { code: 'invalid_payment' });
  await assert.rejects(deliver(testConfig, { ...paid, currency: 'EUR' }), { code: 'invalid_payment' });
  await deliver(testConfig, { ...paid, type: 'expired' });
  assert.deepEqual(await checkoutStatus(db, updatedGoogleSession, testOrder.orderId), { status: 'pending' });
  assert.equal(await testCheckoutCredits(db, updatedGoogleSession), 0);
  await Promise.all([deliver(testConfig, paid), deliver(testConfig, paid)]);
  assert.deepEqual(await checkoutStatus(db, updatedGoogleSession, testOrder.orderId), { status: 'paid' });
  assert.equal(await testCheckoutCredits(db, updatedGoogleSession), 3);
  assert.equal((await balance(db, updatedGoogleSession, production)).familyBalance.credits, 0);

  const liveOrder = await checkout(db, googleSession, {
    ...input, returnTo: '/ai-christmas-family-photo?template=family-of-3&checkout=cancelled&order=spoofed#studio',
  }, production);
  assert.notEqual(liveOrder.orderId, testOrder.orderId);
  assert.equal(hostedOrigins.at(-1)[1].returnUrl,
    origin + '/ai-christmas-family-photo?template=family-of-3&checkout=returned&order=' + liveOrder.orderId);
  const createdCount = hostedOrigins.length;
  assert.deepEqual(await checkout(db, updatedGoogleSession, {
    ...input, returnTo: '/?template=solo-portrait',
  }, production), liveOrder);
  assert.equal(hostedOrigins.length, createdCount);
  const livePayment = { ...paid, orderId: liveOrder.orderId };
  await assert.rejects(deliver(testConfig, livePayment), { code: 'invalid_payment' });
  await Promise.all([deliver(production, livePayment), deliver(production, livePayment)]);
  assert.equal((await balance(db, updatedGoogleSession, production)).familyBalance.credits, 3);
  assert.equal(await testCheckoutCredits(db, updatedGoogleSession), 3);
  assert.equal(await testCheckoutCredits(db, otherGoogleSession), 0);
  assert.equal(sql.prepare('SELECT COUNT(*) AS total FROM credits').get().total, 2);

  const editorReturns = {
    'photo-1': '/?template=solo-portrait',
    'photo-12': '/christmas-anime-pfp?template=pfp-snowy-anime-girl',
  };
  for (const [pack, editor] of Object.entries(editorReturns)) {
    const order = await checkout(db, googleSession, { pack, requestId: randomUUID(), returnTo: editor }, production);
    const { orderId, productId, amountCents, returnUrl } = hostedOrigins.at(-1)[1];
    assert.equal(orderId, order.orderId);
    assert.equal(productId, products[pack]);
    assert.equal(amountCents, pack === 'photo-1' ? 199 : 990);
    assert.equal(returnUrl, origin + editor + '&checkout=returned&order=' + orderId);
    await assert.rejects(deliver(production, { ...livePayment, orderId, productId, amountCents }), { code: 'invalid_payment' });
    const providerOrderId = 'ORD_' + (pack === 'photo-1' ? 'B' : 'C').repeat(22);
    const otherPackPayment = { ...livePayment, orderId, productId, amountCents, providerOrderId };
    await deliver(production, otherPackPayment);
    await deliver(production, otherPackPayment);
    assert.deepEqual(await checkoutStatus(db, googleSession, orderId), { status: 'paid' });
  }
  const unpaidOrder = await checkout(db, googleSession, { pack: 'photo-3', requestId: randomUUID() }, production);
  sql.prepare('UPDATE checkout_orders SET checkout_expires_at = 0 WHERE id = ?').run(unpaidOrder.orderId);
  assert.deepEqual(await checkoutStatus(db, googleSession, unpaidOrder.orderId), { status: 'expired' });
  assert.equal((await balance(db, googleSession, production)).familyBalance.credits, 16);

  for (const returnTo of [
    'https://other.example/ai-christmas-family-photo', '//other.example', '/\\other.example',
    '/admin/family-review', '/santa-video-maker', '/unknown/../ai-christmas-family-photo',
  ]) {
    const order = await checkout(db, googleSession, { pack: 'photo-3', requestId: randomUUID(), returnTo }, production);
    assert.equal(hostedOrigins.at(-1)[1].returnUrl, origin + '/pricing?checkout=returned&order=' + order.orderId);
  }
  const invalidTemplate = await checkout(db, googleSession, {
    pack: 'photo-3', requestId: randomUUID(), returnTo: '/christmas-anime-pfp?template=family-of-3',
  }, production);
  assert.equal(hostedOrigins.at(-1)[1].returnUrl,
    origin + '/christmas-anime-pfp?checkout=returned&order=' + invalidTemplate.orderId);
});

test('Kie failures release the reservation and repeated requests never recreate an ambiguous or failed task', sqliteRequired, async (t) => {
  const { sql, db } = localDatabase(t);
  const { config, calls, behavior } = fakeProviders(t, { kie: true });
  sql.prepare('INSERT INTO credits VALUES (?, ?, ?, ?, ?, ?)')
    .run('kie-credit-fixture', 'u:' + session.email, 'live', 'image', 1, Date.now() + 60_000);
  const initial = familyRequest();
  await generate(db, session, initial, config);
  assert.equal((await balance(db, session, config)).familyBalance.credits, 0);
  allowKiePoll(sql, initial.requestId);
  behavior.kieState = 'fail';
  await assert.rejects(pollGeneration(db, session, initial.requestId, config), { code: 'kie_task_failed' });
  assert.equal((await balance(db, session, config)).familyBalance.credits, 1);
  await assert.rejects(generate(db, session, initial, config), { code: 'kie_task_failed' });
  assert.deepEqual(calls.splice(0), ['sift', 'input', 'upload', 'create', 'status']);

  const retry = familyRequest();
  behavior.ambiguous = true;
  await assert.rejects(generate(db, session, retry, config), { code: 'kie_submission_unknown' });
  await assert.rejects(generate(db, session, retry, config), { code: 'kie_submission_unknown' });
  await assert.rejects(pollGeneration(db, session, retry.requestId, config), { code: 'kie_submission_unknown' });
  assert.equal((await balance(db, session, config)).familyBalance.credits, 1);
  assert.deepEqual(calls, ['sift', 'input', 'upload', 'create']);
});

test('Kie holds images during a moderation outage and restores the trial after a confirmed block', sqliteRequired, async (t) => {
  const { sql, db } = localDatabase(t);
  const { config, behavior, calls } = fakeProviders(t, { kie: true });
  const input = familyRequest();
  await generate(db, session, input, config);
  behavior.kieState = 'success';
  behavior.outputUnavailable = true;
  allowKiePoll(sql, input.requestId);
  const pending = await pollGeneration(db, session, input.requestId, config);
  assert.deepEqual(Object.keys(pending), ['pending', 'requestId', 'retryAfterMs']);
  assert.equal((await balance(db, session, config)).familyBalance.freeAvailable, false);
  assert.equal(sql.prepare('SELECT result_json FROM generation_jobs WHERE request_id = ?').get(input.requestId).result_json, null);

  behavior.outputUnavailable = false;
  behavior.outputAllowed = false;
  allowKiePoll(sql, input.requestId);
  await assert.rejects(pollGeneration(db, session, input.requestId, config), { code: 'content_blocked' });
  await assert.rejects(generate(db, session, input, config), { code: 'content_blocked' });
  assert.equal((await balance(db, session, config)).familyBalance.freeAvailable, true);
  assert.deepEqual(calls, ['sift', 'input', 'upload', 'create', 'status', 'output', 'status', 'output']);
});
