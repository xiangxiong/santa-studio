import { Buffer } from 'node:buffer';
import { HttpError } from './http.mjs';
import { isKieResultUrl } from './kie.mjs';

const prefix = 'family-review/';
const maximumResultBytes = 20 * 1024 * 1024;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

function inputSettingsKey(id) {
  return prefix + id + '/settings.json';
}

function inputPhotoKey(id, index) {
  return prefix + id + '/reference-' + index;
}

function notFound() {
  return new HttpError(404, 'review_image_not_found', 'The review image is unavailable or has expired.');
}

function storageUnavailable() {
  return new HttpError(503, 'review_storage_unavailable', 'Private image review storage is temporarily unavailable.');
}

export async function removeManualReferences(bucket, job) {
  if (!bucket || !job.manual_photo_count) return;
  const keys = Array.from({ length: job.manual_photo_count }, (_, index) => inputPhotoKey(job.id, index));
  await bucket.delete([inputSettingsKey(job.id), ...keys]).catch(() => {});
}

export async function stageManualReferences(bucket, job, generation) {
  if (!bucket) throw storageUnavailable();
  const { photos, ...settings } = generation;
  try {
    for (const [index, photo] of photos.entries()) {
      const comma = photo.dataUrl.indexOf(',');
      const contentType = photo.dataUrl.slice(5, comma - ';base64'.length).toLowerCase();
      const data = Buffer.from(photo.dataUrl.slice(comma + 1), 'base64');
      await bucket.put(inputPhotoKey(job.id, index), data, { httpMetadata: { contentType } });
    }
    await bucket.put(inputSettingsKey(job.id), JSON.stringify(settings));
  } catch {
    await removeManualReferences(bucket, { ...job, manual_photo_count: photos.length });
    throw storageUnavailable();
  }
}

export async function loadManualReferences(bucket, job) {
  try {
    const settingsObject = await bucket.get(inputSettingsKey(job.id));
    if (!settingsObject) throw notFound();
    const settings = await settingsObject.json();
    const photos = [];
    for (let index = 0; index < job.manual_photo_count; index += 1) {
      const object = await bucket.get(inputPhotoKey(job.id, index));
      const contentType = object?.httpMetadata?.contentType;
      if (!object?.body || !imageTypes.has(contentType)) throw notFound();
      const data = Buffer.from(await object.arrayBuffer()).toString('base64');
      photos.push({ dataUrl: 'data:' + contentType + ';base64,' + data });
    }
    return { ...settings, photos };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw storageUnavailable();
  }
}

function unavailableResult() {
  return new HttpError(502, 'invalid_provider_response', 'The image provider result could not be prepared for review.');
}

function retryResultDownload() {
  return new HttpError(503, 'kie_task_unavailable', 'The image provider result is temporarily unavailable.');
}

export async function stageManualOutput(bucket, job, resultUrl) {
  if (!bucket) throw storageUnavailable();
  if (!isKieResultUrl(resultUrl)) throw unavailableResult();
  let response;
  try {
    response = await fetch(resultUrl, {
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw retryResultDownload();
  }
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  const advertisedLength = Number(response.headers.get('content-length'));
  if (!response.ok || !response.body || !imageTypes.has(contentType) || advertisedLength > maximumResultBytes) {
    await response.body?.cancel().catch(() => {});
    if (response.status >= 500 || response.status === 429) throw retryResultDownload();
    throw unavailableResult();
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumResultBytes) throw unavailableResult();
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof HttpError) throw error;
    throw retryResultDownload();
  } finally {
    reader.releaseLock();
  }
  if (!size) throw unavailableResult();
  const key = prefix + job.id + '/result-' + job.lease_token;
  try {
    await bucket.put(key, new Blob(chunks, { type: contentType }), { httpMetadata: { contentType } });
  } catch {
    throw storageUnavailable();
  }
  return key;
}

export async function openManualReviewImage(bucket, job, stage, index) {
  if (stage === 'input' && (!Number.isInteger(index) || index < 0 || index >= job.manual_photo_count)) throw notFound();
  if (stage === 'output' && index !== 0) throw notFound();
  const key = stage === 'input' ? inputPhotoKey(job.id, index) : job.manual_output_key;
  return openReviewedMedia(bucket, key);
}

export async function openReviewedMedia(bucket, key) {
  if (!bucket) throw storageUnavailable();
  if (!key?.startsWith(prefix)) throw notFound();
  let object;
  try {
    object = await bucket.get(key);
  } catch {
    throw storageUnavailable();
  }
  const contentType = object?.httpMetadata?.contentType;
  if (!object?.body || !imageTypes.has(contentType)) throw notFound();
  return { body: object.body, contentType };
}
