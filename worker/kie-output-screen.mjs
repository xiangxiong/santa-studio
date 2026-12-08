import { HttpError, parseObject } from './http.mjs';
import { isKieResultUrl, readKieTask, startKieImage } from './kie.mjs';

const model = 'kie/nsfw-moderation';
const timeoutMs = 10_000;

function unavailable() {
  return new HttpError(503, 'moderation_unavailable', 'The photo safety check is temporarily unavailable.');
}

function checkFailed() {
  return new HttpError(502, 'kie_screen_failed', 'The generated photo could not be checked. Please try again.');
}

export function createKieOutputScreen(env) {
  const key = env.KIE_API_KEY?.trim();
  if (!key) return null;
  const config = { key, timeoutMs };
  return {
    timeoutMs,
    async start(resultUrl) {
      if (!isKieResultUrl(resultUrl)) throw checkFailed();
      try {
        return await startKieImage(config, { model, input: { image_url: resultUrl, scene: 'strict' } });
      } catch (error) {
        if (error.code === 'kie_submission_rejected') throw checkFailed();
        throw new HttpError(503, 'kie_screen_submission_unknown', 'The photo safety check could not be confirmed.');
      }
    },
    async poll(taskId) {
      let task;
      try {
        task = await readKieTask(config, taskId);
      } catch {
        throw unavailable();
      }
      if (task.state === 'pending') return { decision: 'pending' };
      if (task.state === 'fail') throw checkFailed();
      if (task.state !== 'success' || task.model !== model) throw unavailable();
      let result;
      try {
        result = parseObject(task.resultJson).resultObject;
      } catch {
        throw unavailable();
      }
      if (result?.code !== 200 || result.status !== 'succeeded' || !result.details?.image ||
          !Array.isArray(result.other_categories) || !['pass', 'block'].includes(result.suggestion)) {
        throw unavailable();
      }
      const categories = [];
      if (result.suggestion === 'block' || result.nsfw_level !== 'none' || result.details.image.nsfw_level !== 'none') {
        categories.push('sexual');
      }
      if (result.other_categories.length) categories.push('other');
      return { decision: categories.length ? 'block' : 'allow', categories, requestId: taskId };
    },
  };
}
