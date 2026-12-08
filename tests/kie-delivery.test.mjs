import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { handleApi } from '../worker/api.mjs';
import { KIE_IMAGE_MODEL } from '../worker/kie.mjs';

const origin = 'https://studio.example.test';
const reference = randomUUID();
const token = randomUUID();
const user = { id: randomUUID(), email: 'local-fixture@example.test', verified: 1 };
const body = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIABQABpfZFQAAAAABJRU5ErkJggg==', 'base64');
const sessionHash = createHash('sha256').update(token).digest('hex');

test('Worker discloses a missing family configuration without claiming an active model', async () => {
  const url = new URL(origin + '/api/models');
  const response = await handleApi(new Request(url), {
    KIE_FAMILY_ENABLED: 'true', DB: { withSession: () => ({}) },
  }, url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.deepEqual(await response.json(), {
    models: { image: { mode: 'demo' }, video: { mode: 'demo' }, family: { mode: 'unavailable' } },
  });
});

test('Worker discloses an unavailable Solo Portrait model until manual review is configured', async () => {
  const url = new URL(origin + '/api/models');
  const response = await handleApi(new Request(url), {
    KIE_FAMILY_ENABLED: 'true', KIE_SOLO_PORTRAIT_ENABLED: 'true', CONTENT_REVIEW_ENABLED: 'true',
    KIE_FAMILY_MANUAL_REVIEW: 'true',
    KIE_API_KEY: 'fixture-key', GOOGLE_CLIENT_ID: 'fixture.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'fixture-secret',
    DB: { withSession: () => ({}) },
  }, url);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).models.photo, { mode: 'unavailable', templates: ['solo-portrait'] });
});

test('Worker serves the approved Kie image privately and denies removed results before fetching media', async t => {
  const resultUrl = 'https://tempfile.aiquickdraw.com/fixture/image.png';
  const result = { demo: false, kind: 'image', resultUrl, model: { mode: 'live', ...KIE_IMAGE_MODEL } };
  let removed = false;
  let signedIn = user;
  let owner = 'u:' + user.email;
  const db = {
    prepare(query) {
      return {
        bind(...args) {
          return {
            async first() {
              if (query.includes('FROM studio_sessions')) {
                assert.equal(args[0], sessionHash);
                return signedIn;
              }
              if (query.includes('FROM moderation_restrictions')) {
                assert.deepEqual(args, ['s:' + signedIn.id, signedIn.wallet_id ?? 'u:' + signedIn.email]);
                return null;
              }
              assert.match(query, /id = \? AND wallet_id = \? AND state = 'succeeded'/);
              assert.equal(args[0], reference);
              return args[1] === owner ? { result_json: JSON.stringify(result), removed } : null;
            },
          };
        },
      };
    },
  };
  const mockedFetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, resultUrl);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers, undefined);
    return new Response(body, { headers: { 'Content-Type': 'image/png' } });
  });
  const url = new URL(origin + '/api/generation-media/' + reference + '?download=1');
  const request = () => new Request(url, { headers: { Cookie: 'santa_studio_session=' + token } });
  const env = { DB: { withSession: () => db } };

  const response = await handleApi(request(), env, url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="santa-studio-family.png"');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), body);

  owner = 'g:100000000000000000001';
  signedIn = { ...user, wallet_id: 'g:100000000000000000002' };
  assert.equal((await handleApi(request(), env, url)).status, 404);
  assert.equal(mockedFetch.mock.callCount(), 1);

  signedIn = { ...user, email: 'updated@example.test', wallet_id: owner };
  const googleResponse = await handleApi(request(), env, url);
  assert.equal(googleResponse.status, 200);
  assert.deepEqual(Buffer.from(await googleResponse.arrayBuffer()), body);

  removed = true;
  const blocked = await handleApi(request(), env, url);
  assert.equal(blocked.status, 410);
  assert.equal((await blocked.json()).code, 'content_removed');
  assert.equal(mockedFetch.mock.callCount(), 2);
});
