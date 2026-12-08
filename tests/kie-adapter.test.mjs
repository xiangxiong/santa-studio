import assert from 'node:assert/strict';
import test from 'node:test';
import { isKieResultUrl, prepareKieImage, readKieImage, startKieImage } from '../worker/kie.mjs';

const config = { key: 'test-only-kie-key', timeoutMs: 500 };
const referenceUrl = 'https://tempfile.redpandaai.co/test/santa-studio/reference.png';
const resultUrl = 'https://tempfile.aiquickdraw.com/p/studio-result.png';
const taskId = 'test-kie-task';
const source = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIABQABpfZFQAAAAABJRU5ErkJggg==';
const photo = {
  kind: 'image',
  tool: 'family',
  template: 'family-pajamas',
  ratio: '3:4',
  description: 'Warm lighting',
  photos: [{ name: 'personal-file-name.png', dataUrl: source }],
};

test('Kie uploads a private-named reference and creates and reads the exact model task', async t => {
  let statusRequests = 0;
  t.mock.method(globalThis, 'fetch', async (uri, options) => {
    const url = new URL(uri);
    assert.equal(options.headers.get('Authorization'), 'Bearer ' + config.key);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    if (url.href === 'https://kieai.redpandaai.co/api/file-stream-upload') {
      assert.equal(options.method, 'POST');
      assert.equal(options.body.get('file').type, 'image/png');
      assert.equal(options.body.get('file').name, options.body.get('fileName'));
      assert.match(options.body.get('fileName'), /^reference-[a-f0-9-]+\.png$/);
      assert.deepEqual(
        Buffer.from(await options.body.get('file').arrayBuffer()),
        Buffer.from(source.split(',')[1], 'base64'),
      );
      return Response.json({ success: true, code: 200, data: { downloadUrl: referenceUrl } });
    }
    if (url.href === 'https://api.kie.ai/api/v1/jobs/createTask') {
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'nano-banana-2');
      const { prompt, ...input } = body.input;
      assert.match(prompt, /Family Pajamas/);
      assert.match(prompt, /Warm lighting/);
      assert.deepEqual(input, {
        image_input: [referenceUrl], aspect_ratio: '3:4', resolution: '2K', output_format: 'png',
      });
      return Response.json({ code: 200, data: { taskId } });
    }
    assert.equal(url.href, 'https://api.kie.ai/api/v1/jobs/recordInfo?taskId=' + taskId);
    assert.equal(options.body, undefined);
    const state = statusRequests++ === 0 ? 'generating' : 'success';
    return Response.json({
      code: 200,
      data: { taskId, state, model: 'nano-banana-2', resultJson: JSON.stringify({ resultUrls: [resultUrl] }) },
    });
  });

  assert.equal(await startKieImage(config, await prepareKieImage(config, photo)), taskId);
  assert.deepEqual(await readKieImage(config, taskId), { state: 'pending' });
  assert.deepEqual(await readKieImage(config, taskId), {
    state: 'success', resultUrl, modelName: 'Nano Banana 2', modelProvider: 'Google',
  });
});

test('Solo Portrait uses the submitted identity and the template’s fireplace and plaid styling', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://kieai.redpandaai.co/api/file-stream-upload');
    assert.deepEqual(Buffer.from(await options.body.get('file').arrayBuffer()), Buffer.from(source.split(',')[1], 'base64'));
    return Response.json({ success: true, code: 200, data: { downloadUrl: referenceUrl } });
  });
  const solo = { ...photo, tool: 'photo', template: 'solo-portrait', description: 'Soft shadows' };
  await assert.rejects(prepareKieImage(config, { ...solo, template: 'missing-template' }), { code: 'invalid_settings' });
  await assert.rejects(prepareKieImage(config, { ...solo, tool: 'family' }), { code: 'invalid_settings' });
  await assert.rejects(prepareKieImage(config, { ...solo, photos: [] }), { code: 'invalid_photo_count' });
  await assert.rejects(prepareKieImage(config, { ...solo, photos: [...solo.photos, ...solo.photos] }), { code: 'invalid_photo_count' });
  assert.equal(fetchMock.mock.callCount(), 0);

  const prepared = await prepareKieImage(config, solo);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(prepared.model, 'nano-banana-2');
  const { prompt, ...input } = prepared.input;
  assert.match(prompt, /sole source for the subject’s identity/);
  assert.match(prompt, /Preserve their facial structure/);
  assert.match(prompt, /red-and-black plaid flannel shirt/);
  assert.match(prompt, /indoor stone fireplace/);
  assert.match(prompt, /head-and-shoulders portrait/);
  assert.match(prompt, /consistent with the same identity, plaid outfit and fireplace scene: Soft shadows/);
  assert.deepEqual(input, {
    image_input: [referenceUrl], aspect_ratio: '3:4', resolution: '2K', output_format: 'png',
  });
});

test('Kie distinguishes explicit rejection, uncertain submission, and transient and terminal status', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Network failure'); });
  await assert.rejects(startKieImage(config, {}), { code: 'kie_submission_unknown' });
  assert.equal(mock.mock.callCount(), 1);
  mock.mock.mockImplementation(async () => Response.json({ code: 200, data: {} }));
  await assert.rejects(startKieImage(config, {}), { code: 'kie_submission_unknown' });
  mock.mock.mockImplementation(async () => Response.json({ code: 429 }));
  await assert.rejects(startKieImage(config, {}), { code: 'kie_submission_rejected' });
  mock.mock.mockImplementation(async () => Response.json({ code: 500 }, { status: 500 }));
  await assert.rejects(readKieImage(config, taskId), { code: 'kie_task_unavailable' });
  mock.mock.mockImplementation(async () => Response.json({
    code: 200, data: { taskId, state: 'fail', failMsg: 'private upstream failure' },
  }));
  await assert.rejects(readKieImage(config, taskId), error =>
    error.code === 'kie_task_failed' && !error.message.includes('private upstream failure'));
  mock.mock.mockImplementation(async () => Response.json({
    code: 200, data: { taskId, state: 'success', model: 'different-model' },
  }));
  await assert.rejects(readKieImage(config, taskId), { code: 'kie_model_mismatch' });
});

test('Kie rejects invalid references and refuses unexpected result hosts or URL credentials', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 200, success: true, data: { downloadUrl: 'https://outside.test/reference.png' },
  }));
  await assert.rejects(prepareKieImage(config, {
    ...photo, photos: [{ dataUrl: source.replace('image/png', 'image/jpeg') }],
  }), { code: 'invalid_photo' });
  assert.equal(mock.mock.callCount(), 0);
  await assert.rejects(prepareKieImage(config, photo), { code: 'kie_upload_failed' });

  for (const url of [
    'https://outside.test/image.png',
    'https://tempfile.aiquickdraw.com.outside.test/image.png',
    'https://alice@tempfile.aiquickdraw.com/image.png',
    'http://tempfile.aiquickdraw.com/image.png',
    'https://tempfile.aiquickdraw.com:8080/image.png',
    'https://tempfile.aiquickdraw.com/',
    null,
  ]) assert.equal(isKieResultUrl(url), false);
  assert.equal(isKieResultUrl(resultUrl), true);
  assert.equal(isKieResultUrl('https://tempfileb.aiquickdraw.com/path/result.png'), true);

  mock.mock.mockImplementation(async () => Response.json({
    code: 200,
    data: { taskId, state: 'success', model: 'nano-banana-2', resultJson: '{"resultUrls":["https://outside.test/image.png"]}' },
  }));
  await assert.rejects(readKieImage(config, taskId), { code: 'kie_result_invalid' });
});
