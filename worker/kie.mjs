import { Buffer } from 'node:buffer';
import { categories, tools } from '../public/catalog.js';
import { HttpError, parseObject, readText } from './http.mjs';

export const KIE_SOLO_TEMPLATE = 'solo-portrait';
const allStyles = [...categories.flatMap(({ styles }) => styles), ...tools.flatMap(({ styles = [] }) => styles)];
const modelId = 'nano-banana-2';
export const KIE_IMAGE_MODEL = Object.freeze({ name: 'Nano Banana 2', provider: 'Google', gateway: 'Kie.ai' });

const taskApi = 'https://api.kie.ai/api/v1/jobs/';
const uploadApi = 'https://kieai.redpandaai.co/api/file-stream-upload';
const resultHosts = new Set(['tempfile.aiquickdraw.com', 'tempfileb.aiquickdraw.com']);
const uploadHosts = new Set(['tempfile.redpandaai.co', ...resultHosts]);
const pendingStates = new Set(['waiting', 'queuing', 'generating']);
const rejectedCodes = new Set([400, 401, 402, 403, 404, 405, 413, 415, 422, 429]);
const supportedRatios = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1', 'auto']);
const taskIdFormat = /^[A-Za-z\d_-]{1,128}$/;
const maxPhotoBytes = 10 * 1024 * 1024;
const maxPhotoBase64 = 4 * Math.ceil(maxPhotoBytes / 3);

function validMediaUrl(value, hosts) {
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x20\x7f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && hosts.has(url.hostname) &&
      !url.port && !url.username && !url.password && !url.hash && url.pathname.length > 1;
  } catch {
    return false;
  }
}

export function isKieResultUrl(value) {
  return validMediaUrl(value, resultHosts);
}

async function request(url, config, options = {}) {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  headers.set('Authorization', 'Bearer ' + config.key);
  const response = await fetch(url, {
    ...options,
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(config.timeoutMs ?? 10_000),
  });
  let payload;
  try {
    payload = parseObject(await readText(response, 128 * 1024));
  } catch {
    // HTTP status still distinguishes an explicit rejection from an uncertain submission.
  }
  return { status: response.status, ok: response.ok, payload };
}

function parseReference(photo) {
  const invalid = () => new HttpError(422, 'invalid_photo', 'Each photo must be JPG, PNG, or WebP.');
  const prefix = typeof photo?.dataUrl === 'string' && /^data:image\/(jpeg|png|webp);base64,/i.exec(photo.dataUrl);
  if (!prefix) throw invalid();

  const mime = prefix[1].toLowerCase();
  const base64 = photo.dataUrl.slice(prefix[0].length);
  if (base64.length > maxPhotoBase64) throw new HttpError(422, 'photo_too_large', 'Each photo must be 10 MB or less.');
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw invalid();

  const header = Buffer.from(base64.slice(0, 16), 'base64').toString('latin1');
  const matches = {
    jpeg: header.startsWith('\xff\xd8\xff'),
    png: header.startsWith('\x89PNG\r\n\x1a\n'),
    webp: header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP',
  };
  if (!matches[mime]) throw invalid();
  return { base64, mime };
}

async function uploadReference(config, reference) {
  const { base64, mime } = reference;
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > maxPhotoBytes) throw new HttpError(422, 'photo_too_large', 'Each photo must be 10 MB or less.');
  const extension = mime === 'jpeg' ? 'jpg' : mime;
  const name = 'reference-' + crypto.randomUUID() + '.' + extension;
  const form = new FormData();
  form.set('file', new File([bytes], name, { type: 'image/' + mime }));
  form.set('uploadPath', 'santa-studio/family-references');
  form.set('fileName', name);

  try {
    const { ok, payload } = await request(uploadApi, config, { method: 'POST', body: form });
    const url = payload?.data?.downloadUrl;
    if (ok && payload?.code === 200 && payload.success === true && validMediaUrl(url, uploadHosts)) {
      return url;
    }
  } catch {
    // Uploads do not create a billable generation task.
  }
  throw new HttpError(502, 'kie_upload_failed', 'The photo service could not receive your upload. Please try again.');
}

function imagePrompt(style, generation) {
  if (style.id === KIE_SOLO_TEMPLATE) {
    return [
      'Edit the supplied photo into one photorealistic Christmas portrait in the "Solo Portrait" style. The uploaded photo is the sole source for the subject’s identity.',
      'Keep the same person immediately recognizable. Preserve their facial structure, eye shape and color, nose, mouth, skin tone, apparent age, hair color and texture, and any distinctive facial features. Do not replace, blend, reshape, or heavily retouch their face.',
      'Replace the original outfit with a red-and-black plaid flannel shirt over a simple gray crew-neck layer. Replace the original background with a cozy indoor stone fireplace, visible flames, evergreen branches, and subtle red berries.',
      'Compose a close head-and-shoulders portrait with the subject looking toward the camera with a relaxed expression, warm amber firelight and soft depth of field. Keep the face sharp and natural. Show one person only, with no text or graphics.',
      generation.description && 'Optional styling preference, only if consistent with the same identity, plaid outfit and fireplace scene: ' + generation.description,
    ].filter(Boolean).join('\n');
  }
  if (generation.tool === 'family') {
    return [
      'Create one staged Christmas family portrait using the supplied photos as references.',
      'Keep each photographed subject recognizable and preserve their apparent age, skin tone, and defining features.',
      'Use each distinct person once, retain pets when shown in the references, and avoid adding people or replacing faces.',
      'Use the "' + style.name + '" holiday portrait theme, with a cohesive setting, natural posing, and warm, polished lighting.',
      generation.description && 'Optional styling preference: ' + generation.description,
    ].filter(Boolean).join('\n');
  }
  const subject = {
    avatar: 'Create one photorealistic square profile-picture portrait from the supplied photo.',
    anime: 'Create an anime-style square holiday profile-picture illustration from the supplied photo.',
    santa: 'Edit the supplied photo by placing Santa Claus naturally into the scene.',
    couple: 'Create one staged Christmas portrait of the two people in the supplied photos.',
    card: 'Create one festive Christmas card portrait from the supplied photos.',
    pet: 'Create one festive Christmas portrait of the pet in the supplied photo.',
    sweater: 'Edit only the visible top in the supplied photo into a Christmas sweater. Keep the face, pose, hair, body and background unchanged.',
    doorbell: 'Create a realistic doorbell or security-camera still that adds Santa Claus to the existing scene. Keep the camera viewpoint, porch, people and lighting.',
    photo: 'Create one photorealistic Christmas portrait from the supplied photo.',
  }[generation.tool] ?? 'Create one photorealistic Christmas image from the supplied photo.';
  return [
    subject,
    'The supplied photo is the only source for identity: keep every person and pet immediately recognizable, and preserve facial structure, skin tone, apparent age, hair, markings and distinctive features. Do not replace or blend faces, and do not add or remove people.',
    'Use the "' + style.name + '" holiday style for the setting, outfit and lighting, with natural posing and a polished result.',
    generation.description && 'Optional styling preference: ' + generation.description,
    'Output one image only, with no text, logos or watermarks.',
  ].filter(Boolean).join('\n');
}

function templateBelongsToTool(tool, templateId) {
  const page = tools.find(({ kind }) => kind === tool);
  if (page?.styles) return page.styles.some(({ id }) => id === templateId);
  return allStyles.some(({ id, kind }) => id === templateId && kind === tool);
}

export async function prepareKieImage(config, generation) {
  const style = allStyles.find(({ id }) => id === generation.template);
  if (generation.kind !== 'image' || !style || !templateBelongsToTool(generation.tool, generation.template)
    || !supportedRatios.has(generation.ratio)) {
    throw new HttpError(422, 'invalid_settings', 'Choose a supported portrait template and aspect ratio.');
  }
  if (!Array.isArray(generation.photos) || generation.photos.length < 1 || generation.photos.length > style.limit) {
    const message = style.limit === 1 ? 'Upload one reference photo for this template.'
      : 'Upload one group photo or up to ' + style.limit + ' reference photos for this template.';
    throw new HttpError(422, 'invalid_photo_count', message);
  }
  const references = generation.photos.map(parseReference);
  const urls = [];
  for (const reference of references) urls.push(await uploadReference(config, reference));

  return {
    model: modelId,
    input: {
      prompt: imagePrompt(style, generation),
      image_input: urls,
      aspect_ratio: generation.ratio,
      resolution: '2K',
      output_format: 'png',
    },
  };
}

export async function startKieImage(config, prepared) {
  const unknown = () => new HttpError(503, 'kie_submission_unknown', 'The photo service did not confirm whether it accepted this request. Check this request before starting another.');
  let response;
  try {
    response = await request(taskApi + 'createTask', config, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prepared),
    });
  } catch {
    throw unknown();
  }
  const { status, ok, payload } = response;
  const taskId = payload?.data?.taskId;
  if (ok && payload?.code === 200 && typeof taskId === 'string' && taskIdFormat.test(taskId)) return taskId;
  if (rejectedCodes.has(status) || (ok && rejectedCodes.has(payload?.code))) {
    throw new HttpError(502, 'kie_submission_rejected', 'The photo service declined this request. Please try again later.');
  }
  throw unknown();
}

export async function readKieTask(config, taskId) {
  const unavailable = () => new HttpError(503, 'kie_task_unavailable', 'The photo service could not check this request yet.');
  if (typeof taskId !== 'string' || !taskIdFormat.test(taskId)) throw unavailable();

  const url = new URL(taskApi + 'recordInfo');
  url.searchParams.set('taskId', taskId);
  let response;
  try {
    response = await request(url, config);
  } catch {
    throw unavailable();
  }
  const data = response.payload?.data;
  if (!response.ok || response.payload?.code !== 200 || data?.taskId !== taskId) throw unavailable();
  return { ...data, state: pendingStates.has(data.state) ? 'pending' : data.state };
}

export async function readKieImage(config, taskId) {
  const data = await readKieTask(config, taskId);
  if (data.state === 'pending') return { state: 'pending' };
  if (data.state === 'fail') {
    throw new HttpError(502, 'kie_task_failed', 'The photo service could not generate this image. Please try again.');
  }
  if (data.state !== 'success') {
    throw new HttpError(503, 'kie_task_unavailable', 'The photo service could not check this request yet.');
  }
  if (data.model !== modelId) {
    throw new HttpError(502, 'kie_model_mismatch', 'The photo service could not verify which model generated this result.');
  }
  let resultUrl;
  try {
    const urls = parseObject(data.resultJson).resultUrls;
    if (Array.isArray(urls)) [resultUrl] = urls;
  } catch {
    // A malformed result cannot be passed to the media screening service.
  }
  if (!isKieResultUrl(resultUrl)) {
    throw new HttpError(502, 'kie_result_invalid', 'The photo service returned an invalid result.');
  }
  return { state: 'success', resultUrl, modelName: KIE_IMAGE_MODEL.name, modelProvider: KIE_IMAGE_MODEL.provider };
}
