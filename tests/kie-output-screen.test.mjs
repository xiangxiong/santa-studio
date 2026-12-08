import assert from 'node:assert/strict';
import test from 'node:test';
import { createKieOutputScreen } from '../worker/kie-output-screen.mjs';

const model = 'kie/nsfw-moderation';
const resultUrl = 'https://tempfile.aiquickdraw.com/generated.png';
const taskId = 'scan-task-1';

test('Kie output screening validates the URL and fails closed on uncertain or unsafe results', async t => {
  const checker = createKieOutputScreen({ KIE_API_KEY: 'test-key' });
  let task;
  const fetch = t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    assert.equal(options.headers.get('Authorization'), 'Bearer test-key');
    assert.equal(url.origin, 'https://api.kie.ai');
    if (options.method === 'POST') {
      assert.equal(url.pathname, '/api/v1/jobs/createTask');
      assert.deepEqual(JSON.parse(options.body), { model, input: { image_url: resultUrl, scene: 'strict' } });
      return Response.json({ code: 200, data: { taskId } });
    }
    assert.equal(url.pathname, '/api/v1/jobs/recordInfo');
    assert.equal(url.searchParams.get('taskId'), taskId);
    return Response.json({ code: 200, data: { taskId, model, ...task } });
  });
  await assert.rejects(checker.start('https://other.example/file.png'), { code: 'kie_screen_failed' });
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(await checker.start(resultUrl), taskId);

  task = { state: 'waiting' };
  assert.deepEqual(await checker.poll(taskId), { decision: 'pending' });

  const approved = { code: 200, status: 'succeeded', suggestion: 'pass', nsfw_level: 'none',
    other_categories: [], details: { image: { nsfw_level: 'none' } } };
  task = { state: 'success', resultJson: JSON.stringify({ resultObject: approved }) };
  assert.deepEqual(await checker.poll(taskId), { decision: 'allow', categories: [], requestId: taskId });

  task.resultJson = JSON.stringify({ resultObject: { ...approved, other_categories: ['violence'] } });
  assert.deepEqual(await checker.poll(taskId), { decision: 'block', categories: ['other'], requestId: taskId });

  task.resultJson = JSON.stringify({ resultObject: { ...approved, suggestion: 'block' } });
  assert.deepEqual(await checker.poll(taskId), { decision: 'block', categories: ['sexual'], requestId: taskId });

  task.resultJson = JSON.stringify({ resultObject: { ...approved, details: {} } });
  await assert.rejects(checker.poll(taskId), { code: 'moderation_unavailable' });

  task = { state: 'fail' };
  await assert.rejects(checker.poll(taskId), { code: 'kie_screen_failed' });
});
