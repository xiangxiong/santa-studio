import { createHash } from 'node:crypto';
import { categories, tools } from '../public/catalog.js';
import {
  checkGenerationInput, checkGenerationOutput, checkKieGenerationPrompt, recordKieOutput, userPrompt, validateGenerationOutput,
} from './content-guard.mjs';
import { HttpError } from './http.mjs';
import { accountWallet } from './identities.mjs';
import { prepareKieImage, readKieImage, startKieImage } from './kie.mjs';
import {
  loadManualReferences, openManualReviewImage, removeManualReferences, stageManualOutput, stageManualReferences,
} from './manual-generation.mjs';
import { callProvider } from './providers.mjs';

const photoBytes = 10 * 1024 * 1024;
const maxPhotoBase64 = 4 * Math.ceil(photoBytes / 3);
const requestIdFormat = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const landingStyles = categories.flatMap(({ styles }) => styles);
const videoOptions = new Set(['name', 'names', 'message', 'quality']);
const kiePollIntervalMs = 2_500;
const kieJobLifetimeMs = 30 * 60_000;
const manualReviewLifetimeMs = 48 * 60 * 60_000;
const manualReviewPollMs = 5_000;

const claimJob = `
WITH candidate_credit AS (
  SELECT id FROM credits
  WHERE wallet_id = ?1
    AND (source = 'live') = ?2
    AND (kind = ?3 OR (?3 = 'video' AND kind = 'video-hd'))
    AND remaining > 0
    AND expires_at > ?4
  ORDER BY (kind = ?3) DESC, expires_at, id
  LIMIT 1
), candidate_trial AS (
  SELECT NULL AS credit_id, 'trial' AS reservation
    WHERE ?3 = 'image'
      AND NOT EXISTS (SELECT 1 FROM candidate_credit)
      AND NOT EXISTS (
        SELECT 1 FROM generation_jobs
        WHERE wallet_id = ?1 AND reservation = 'trial' AND state IN ('running', 'succeeded')
      )
), available_reservation AS (
  SELECT id AS credit_id, 'credit' AS reservation FROM candidate_credit
  UNION ALL
  SELECT credit_id, reservation FROM candidate_trial
  UNION ALL
  SELECT NULL, 'preview'
    WHERE ?2 = 0 AND (?3 IN ('video', 'video-hd') OR (?3 = 'image' AND ?12 = 1))
      AND NOT EXISTS (SELECT 1 FROM candidate_credit)
      AND NOT EXISTS (SELECT 1 FROM candidate_trial)
)
INSERT INTO generation_jobs
  (id, wallet_id, request_id, fingerprint, state, reservation, credit_id, lease_token, expires_at,
   provider, provider_state, provider_settings, manual_stage, manual_photo_count, manual_created_at)
SELECT ?5, ?1, ?6, ?7, 'running', reservation, credit_id, ?8, ?9,
  ?10, CASE WHEN ?10 = 'kie' THEN 'preparing' END, ?11,
  CASE WHEN ?13 IS NOT NULL THEN 'staging' END, ?13, CASE WHEN ?13 IS NOT NULL THEN ?4 END
FROM available_reservation
WHERE TRUE
ON CONFLICT (wallet_id, request_id) DO UPDATE SET
  state = excluded.state,
  reservation = excluded.reservation,
  credit_id = excluded.credit_id,
  lease_token = excluded.lease_token,
  expires_at = excluded.expires_at
WHERE generation_jobs.state = 'failed' AND generation_jobs.fingerprint = excluded.fingerprint
  AND generation_jobs.provider IS NULL AND excluded.provider IS NULL
`;

function walletId(session, live) {
  return live ? accountWallet(session) : 's:' + session.id;
}

export function repeatPhotoPreview(config) {
  if (config.mode !== 'production' || config.adapters.image) return false;
  // Hosted live checkout credits apply to the verified account's live generation.
  // Only Waffo test photo packs can fund the production demo wallet.
  return !config.waffo || !Object.values(config.packs).some(
    ({ id, creditKind }) => creditKind === 'image' && config.waffoProductIds[id],
  );
}

function expireJobs(db, imageWallet, videoWallet, now) {
  return db.prepare(`UPDATE generation_jobs SET state = 'failed'
    WHERE wallet_id IN (?, ?) AND state = 'running' AND expires_at <= ? AND provider_poll_after <= ?`)
    .bind(imageWallet, videoWallet, now, now);
}

export async function balance(db, session, config) {
  const imageLive = Number(Boolean(config.adapters.image || config.allImagesKie));
  const videoLive = Number(Boolean(config.adapters.video));
  const imageWallet = walletId(session, imageLive);
  const videoWallet = walletId(session, videoLive);
  const now = Date.now();
  const readBalance = db.prepare(`
    SELECT
      COALESCE((SELECT SUM(remaining) FROM credits WHERE wallet_id = ?1 AND kind = 'image'
        AND (source = 'live') = ?3 AND remaining > 0 AND expires_at > ?5), 0) AS image,
      COALESCE((SELECT SUM(remaining) FROM credits WHERE wallet_id = ?2 AND kind = 'video'
        AND (source = 'live') = ?4 AND remaining > 0 AND expires_at > ?5), 0) AS video,
      COALESCE((SELECT SUM(remaining) FROM credits WHERE wallet_id = ?2 AND kind = 'video-hd'
        AND (source = 'live') = ?4 AND remaining > 0 AND expires_at > ?5), 0) AS video_hd,
      (?1 IS NOT NULL AND NOT EXISTS (SELECT 1 FROM generation_jobs
        WHERE wallet_id = ?1 AND reservation = 'trial' AND state IN ('running', 'succeeded'))) AS free_available
  `).bind(imageWallet, videoWallet, imageLive, videoLive, now);
  const statements = [expireJobs(db, imageWallet, videoWallet, now), readBalance];
  if (config.kie && !imageLive) {
    const familyWallet = walletId(session, true);
    statements.push(expireJobs(db, familyWallet, null, now), db.prepare(`
      SELECT
        COALESCE((SELECT SUM(remaining) FROM credits WHERE wallet_id = ?1 AND kind = 'image'
          AND source = 'live' AND remaining > 0 AND expires_at > ?2), 0) AS credits,
        (?1 IS NOT NULL AND NOT EXISTS (SELECT 1 FROM generation_jobs
          WHERE wallet_id = ?1 AND reservation = 'trial' AND state IN ('running', 'succeeded'))) AS free_available
    `).bind(familyWallet, now));
  }
  const [, report, , familyReport] = await db.batch(statements);
  const totals = report.results[0];
  const family = familyReport?.results[0] ?? { credits: totals.image, free_available: totals.free_available };
  return {
    credits: totals.image,
    videoCredits: totals.video + totals.video_hd,
    videoHdCredits: totals.video_hd,
    freeAvailable: Boolean(totals.free_available),
    ...(config.kie && { familyBalance: { credits: family.credits, freeAvailable: Boolean(family.free_available) } }),
  };
}

function textField(input, limit) {
  return typeof input === 'string' ? input.trim().slice(0, limit) : '';
}

function invalidPhoto() {
  return new HttpError(422, 'invalid_photo', 'Each photo must be JPG, PNG, or WebP.');
}

function validatePhoto(photo) {
  if (!photo || typeof photo.dataUrl !== 'string') throw invalidPhoto();
  const prefix = /^data:image\/(jpeg|png|webp);base64,/i.exec(photo.dataUrl);
  if (!prefix) throw invalidPhoto();
  const base64 = photo.dataUrl.slice(prefix[0].length);
  if (base64.length > maxPhotoBase64) {
    throw new HttpError(422, 'photo_too_large', 'Each photo must be 10 MB or less.');
  }
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw invalidPhoto();
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  if ((base64.length / 4) * 3 - padding > photoBytes) {
    throw new HttpError(422, 'photo_too_large', 'Each photo must be 10 MB or less.');
  }
  const bytes = atob(base64.slice(0, 16));
  const mime = prefix[1].toLowerCase();
  const matches = {
    jpeg: bytes.startsWith('\xff\xd8\xff'),
    png: bytes.startsWith('\x89PNG\r\n\x1a\n'),
    webp: bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP',
  };
  if (!matches[mime]) {
    throw new HttpError(422, 'invalid_photo', 'The file content does not match its photo format.');
  }
  return { name: textField(photo.name, 160), dataUrl: photo.dataUrl };
}

function localPhotoLimit(tool, template) {
  const page = tools.find(({ kind }) => kind === tool);
  return page?.styles?.find(({ id }) => id === template)?.limit
    ?? landingStyles.find(({ id, kind }) => id === template && kind === tool)?.limit
    ?? page?.max ?? 4;
}

function liveOptions(tool, template, kind, options) {
  const validTemplate = kind === 'video'
    ? template === 'santa-video'
    : tools.find(page => page.kind === tool)?.styles?.some(style => style.id === template) ||
      landingStyles.some(style => style.kind === tool && style.id === template);
  const invalid = () => new HttpError(422, 'invalid_settings', 'Check the tool settings.');
  if (!validTemplate) throw invalid();
  if (kind === 'image') {
    if (Object.keys(options).length) throw invalid();
    return options;
  }
  if (Object.keys(options).some(key => !videoOptions.has(key))) throw invalid();
  const { name, names, message, quality } = options;
  if ((name !== undefined && (typeof name !== 'string' || name.length > 43)) ||
      (names !== undefined && (!Array.isArray(names) || names.length > 2 ||
        names.some(value => typeof value !== 'string' || value.length > 20))) ||
      (message !== undefined && (typeof message !== 'string' || message.length > 300)) ||
      (quality !== undefined && (typeof quality !== 'string' || !/^(480p?|720p?|sd|hd)$/i.test(quality)))) {
    throw invalid();
  }
  return options;
}

function generationInput(input, config) {
  const tool = textField(input.tool, 60);
  const template = textField(input.template, 140);
  const ratio = textField(input.ratio, 12);
  if (!tool || !template || !/^[1-9]\d?:[1-9]\d?$/.test(ratio)) {
    throw new HttpError(422, 'invalid_settings', 'Select a tool, template and valid aspect ratio.');
  }
  const kind = tool === 'video' || tool === 'santa-video' ? 'video' : 'image';
  const photoInput = input.photos ?? [];
  if (!Array.isArray(photoInput) || photoInput.length > 4) {
    throw new HttpError(422, 'invalid_photo_count', 'Upload one to four photos for this tool.');
  }
  const allImagesKie = config.allImagesKie === true && kind === 'image';
  const browserPreview = input.localPreview === true && photoInput.length === 0 && !allImagesKie;
  const soloPortrait = tool === 'photo' && config.models.photo?.templates?.some(id => id === '*' || id === template);
  if (!allImagesKie && soloPortrait && input.localPreview === true && !browserPreview) {
    throw new HttpError(422, 'invalid_settings', 'For a browser preview, keep the photo on your device. For live generation, submit the photo for review.');
  }
  if (soloPortrait && !browserPreview && config.models.photo.mode === 'unavailable') {
    throw new HttpError(503, 'photo_model_unavailable', 'Live solo portrait generation is temporarily unavailable.');
  }
  const kie = tool === 'family' || allImagesKie || (soloPortrait && !browserPreview) ? config.kie : null;
  const live = Boolean(kie || config.adapters[kind]);
  const metadataOnly = browserPreview && !live;
  const photoCount = metadataOnly ? input.photoCount : photoInput.length;
  if (kind === 'image') {
    const maximum = metadataOnly || kie ? localPhotoLimit(tool, template) : 4;
    if (!Number.isInteger(photoCount) || photoCount < 1 || photoCount > maximum) {
      const count = maximum === 1 ? 'one photo' : `one to ${maximum} photos`;
      throw new HttpError(422, 'invalid_photo_count', `Upload ${count} for this tool.`);
    }
  } else if (metadataOnly && photoCount !== 0) {
    throw new HttpError(422, 'invalid_photo_count', 'The video preview does not use photos.');
  }
  const options = input.options ?? {};
  if (typeof options !== 'object' || Array.isArray(options) || JSON.stringify(options).length > 16_384) {
    throw new HttpError(422, 'invalid_settings', 'Check the tool settings.');
  }
  return {
    generation: {
      kind, tool, template, ratio,
      description: textField(input.description, 300),
      photos: photoInput.map(validatePhoto),
      options: live ? liveOptions(tool, template, kind, options) : options,
    },
    photoCount,
    live,
    kie,
    metadataOnly,
  };
}

function describeRequest(generation, photoCount, liveModel, screenDemoPrompt) {
  const { photos, ...settings } = generation;
  const hash = createHash('sha256');
  hash.update(JSON.stringify([settings, photoCount]));
  if (liveModel) hash.update(JSON.stringify(liveModel));
  if (screenDemoPrompt) hash.update('prompt_sift');
  for (const photo of photos) hash.update(JSON.stringify(photo.name)).update(photo.dataUrl);
  return hash.digest('hex');
}

const jobWithState = `SELECT id, wallet_id, request_id, fingerprint, state, reservation, lease_token, result_json,
      provider, provider_state, provider_task_id, provider_poll_after, provider_settings, provider_error, expires_at,
      manual_stage, manual_photo_count, manual_created_at, manual_output_key, manual_pending_result,
      EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id) AS removed
    FROM generation_jobs`;

function getJob(db, wallet, requestId) {
  return db.prepare(jobWithState + ' WHERE wallet_id = ? AND request_id = ?').bind(wallet, requestId);
}

function getManualJob(db, id) {
  return db.prepare(jobWithState + ' WHERE id = ? AND manual_stage IS NOT NULL').bind(id).first();
}

function contentRemoved() {
  return new HttpError(410, 'content_removed', 'This result is no longer available.');
}

function jobState(job, fingerprint, requestId) {
  if (job && job.fingerprint !== fingerprint) {
    throw new HttpError(409, 'request_id_conflict', 'This request ID belongs to a different generation.');
  }
  if (job?.removed) throw contentRemoved();
  if (job?.provider === 'kie' && job.state !== 'succeeded') return kieJobState(job, requestId);
  if (!job || job.state === 'failed') {
    throw new HttpError(402, 'insufficient_credits', 'Choose a pack to continue generating.');
  }
  if (job.state === 'succeeded') {
    const result = JSON.parse(job.result_json);
    if (!result.demo && !result.model) throw contentRemoved();
    return { ...result, resultRef: job.id };
  }
  throw new HttpError(409, 'generation_in_progress', 'This generation is already running. Please try again shortly.');
}

async function failJob(db, job, leaseToken) {
  await db.prepare(`UPDATE generation_jobs SET state = 'failed'
    WHERE id = ? AND lease_token = ? AND state = 'running'`)
    .bind(job.id, leaseToken).run();
}

function submissionUnknown() {
  return new HttpError(409, 'kie_submission_unknown', 'The image provider may have accepted this request. Contact support with the request ID before submitting it again.');
}

function kiePending(requestId, stage) {
  const reviewStage = stage === 'input' || stage === 'output' ? stage : null;
  return {
    pending: true, requestId, retryAfterMs: reviewStage ? manualReviewPollMs : kiePollIntervalMs,
    ...(reviewStage && { reviewStage }),
  };
}

function kieJobState(job, requestId) {
  if (job.state === 'running') return kiePending(requestId, job.manual_stage);
  if (job.provider_error) {
    const { status, code, message } = JSON.parse(job.provider_error);
    throw new HttpError(status, code, message, { requestId });
  }
  if (job.provider_state === 'submitting') {
    const error = submissionUnknown();
    throw new HttpError(error.status, error.code, error.message, { requestId });
  }
  throw new HttpError(503, 'kie_generation_expired', 'This generation timed out. Start a new request to try again.', { requestId });
}

async function failKieJob(db, job, requestId, error) {
  const { status, code, message } = error instanceof HttpError
    ? error : new HttpError(503, 'kie_task_failed', 'The generation could not complete. Try again.');
  await db.prepare(`UPDATE generation_jobs SET state = 'failed', provider_error = ?
    WHERE id = ? AND state = 'running' AND lease_token = ?`)
    .bind(JSON.stringify({ status, code, message }), job.id, job.lease_token).run();
  throw new HttpError(status, code, message, { requestId });
}

async function queueKieJob(db, job, requestId, generation, config) {
  let submitted = false;
  try {
    if (job.removed) throw contentRemoved();
    if (!job.manual_stage) {
      const { automaticOutput, resumedInput } = JSON.parse(job.provider_settings);
      // References in the old input-review queue already passed the prompt check.
      if (!resumedInput) {
        if (automaticOutput) await checkKieGenerationPrompt(db, job, generation, config);
        else await checkGenerationInput(db, job, generation, config, true);
      }
    }
    const prepared = await prepareKieImage(config.kie, generation);
    // Kie does not accept a client idempotency key. Record the submission before calling it.
    const claim = await db.prepare(`UPDATE generation_jobs SET provider_state = 'submitting'
      WHERE id = ? AND state = 'running' AND lease_token = ? AND provider_state = 'preparing'
        AND (manual_stage IS NULL OR manual_stage = 'input_approved')
        AND NOT EXISTS (SELECT 1 FROM moderation_restrictions WHERE wallet_id = generation_jobs.wallet_id)
        AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
      .bind(job.id, job.lease_token).run();
    if (claim.meta.changes !== 1) {
      const current = await db.prepare(`SELECT 1 FROM moderation_removals WHERE job_id = ?`).bind(job.id).first();
      if (current) throw contentRemoved();
      const restriction = await db.prepare('SELECT 1 FROM moderation_restrictions WHERE wallet_id = ?')
        .bind(job.wallet_id).first();
      if (restriction) throw new HttpError(403, 'account_restricted', 'Studio access is restricted. Contact support or submit an appeal.');
      return kiePending(requestId);
    }
    const taskId = await startKieImage(config.kie, prepared);
    submitted = true;
    const now = Date.now();
    const stored = await db.prepare(`UPDATE generation_jobs
      SET provider_state = 'processing', provider_task_id = ?, provider_poll_after = ?, expires_at = ?
      WHERE id = ? AND state = 'running' AND lease_token = ? AND provider_state = 'submitting'`)
      .bind(taskId, now + kiePollIntervalMs, now + kieJobLifetimeMs, job.id, job.lease_token).run();
    if (stored.meta.changes !== 1) throw submissionUnknown();
    await removeManualReferences(config.reviewBucket, job);
    return kiePending(requestId);
  } catch (error) {
    await removeManualReferences(config.reviewBucket, job);
    return failKieJob(db, job, requestId, submitted ? submissionUnknown() : error);
  }
}

async function queueManualReview(db, job, requestId, generation, config) {
  try {
    if (job.removed) throw contentRemoved();
    await checkKieGenerationPrompt(db, job, generation, config);
    await stageManualReferences(config.reviewBucket, job, generation);
    const stored = await db.prepare(`UPDATE generation_jobs SET manual_stage = 'input', expires_at = ?
      WHERE id = ? AND lease_token = ? AND state = 'running' AND manual_stage = 'staging'
        AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
      .bind(Date.now() + manualReviewLifetimeMs, job.id, job.lease_token).run();
    if (stored.meta.changes !== 1) throw contentRemoved();
    return kiePending(requestId, 'input');
  } catch (error) {
    await removeManualReferences(config.reviewBucket, job);
    return failKieJob(db, job, requestId, error);
  }
}

async function startStoredKieJob(db, job, config) {
  const now = Date.now();
  const leaseToken = crypto.randomUUID();
  const safetyWindow = (config.kie.timeoutMs ?? 20_000) * (job.manual_photo_count + 1) + 30_000;
  const claimed = await db.prepare(`UPDATE generation_jobs SET lease_token = ?, provider_poll_after = ?
    WHERE id = ? AND state = 'running' AND manual_stage IS ? AND provider_state = 'preparing'
      AND provider_poll_after <= ? AND expires_at > ?
      AND NOT EXISTS (SELECT 1 FROM moderation_restrictions WHERE wallet_id = generation_jobs.wallet_id)
      AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
    .bind(leaseToken, now + safetyWindow, job.id, job.manual_stage, now, now).run();
  if (claimed.meta.changes !== 1) return kiePending(job.request_id);
  job.lease_token = leaseToken;
  let generation;
  try {
    generation = await loadManualReferences(config.reviewBucket, job);
  } catch (error) {
    if (error.code === 'review_storage_unavailable') {
      await db.prepare(`UPDATE generation_jobs SET provider_poll_after = ? WHERE id = ? AND lease_token = ?`)
        .bind(Date.now() + kiePollIntervalMs, job.id, leaseToken).run();
      return kiePending(job.request_id);
    }
    await removeManualReferences(config.reviewBucket, job);
    return failKieJob(db, job, job.request_id, error);
  }
  return queueKieJob(db, job, job.request_id, generation, config);
}

async function finishJob(db, job, wallet, requestId, fingerprint, result) {
  const finished = await db.prepare(`UPDATE generation_jobs SET state = 'succeeded', result_json = ?
    WHERE id = ? AND lease_token = ? AND state = 'running'
      AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
    .bind(JSON.stringify(result), job.id, job.lease_token).run();
  if (finished.meta.changes === 1) return result;
  const current = await getJob(db, wallet, requestId).first();
  if (current?.removed) {
    await failJob(db, job, job.lease_token);
    throw contentRemoved();
  }
  if (current?.state === 'succeeded' || current?.provider === 'kie') {
    return jobState(current, fingerprint, requestId);
  }
  throw new HttpError(409, 'generation_in_progress', 'This generation lease has changed. Please retry the same request.');
}

async function findAccountKieJob(db, session, rawRequestId) {
  const wallet = walletId(session, true);
  if (!wallet) throw new HttpError(401, 'sign_in_required', 'Sign in to view your generation.');
  const requestId = requestIdFormat.test(rawRequestId) ? rawRequestId.toLowerCase() : null;
  const job = requestId && await getJob(db, wallet, requestId).first();
  if (job?.provider !== 'kie') throw new HttpError(404, 'generation_not_found', 'This generation could not be found.');
  return job;
}

export async function pollGeneration(db, session, rawRequestId, config) {
  return advanceKieJob(db, await findAccountKieJob(db, session, rawRequestId), config);
}

export async function resumeGeneration(db, session, rawRequestId, input, config) {
  const job = await findAccountKieJob(db, session, rawRequestId);
  if (input.confirmedRights !== true) {
    throw new HttpError(422, 'source_consent_required', 'Confirm you have permission to use the submitted photos and personal details.');
  }
  if (!config.kie?.direct || !config.kieOutputScreen || !config.reviewBucket) {
    throw new HttpError(503, 'generation_resume_unavailable', 'Direct generation is temporarily unavailable.');
  }
  const { wallet_id: wallet, request_id: requestId } = job;
  if (job.state !== 'running' || job.removed || job.expires_at <= Date.now()) return advanceKieJob(db, job, config);
  const settings = JSON.parse(job.provider_settings);
  if (settings.resumedInput) return advanceKieJob(db, job, config);
  if (job.manual_stage !== 'input') return jobState(job, job.fingerprint, requestId);

  const now = Date.now();
  const claimed = await db.prepare(`UPDATE generation_jobs SET manual_stage = NULL, provider_settings = ?,
      provider_poll_after = 0, expires_at = ?
    WHERE id = ? AND wallet_id = ? AND state = 'running' AND manual_stage = 'input'
      AND provider_state = 'preparing' AND provider_task_id IS NULL AND expires_at > ?
      AND manual_photo_count BETWEEN 1 AND 4
      AND NOT EXISTS (SELECT 1 FROM moderation_restrictions WHERE wallet_id = generation_jobs.wallet_id)
      AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
    .bind(JSON.stringify({ ...settings, automaticOutput: true, resumedInput: true }),
      now + kieJobLifetimeMs, job.id, wallet, now).run();
  const current = await getJob(db, wallet, requestId).first();
  return claimed.meta.changes === 1 || JSON.parse(current.provider_settings).resumedInput
    ? advanceKieJob(db, current, config) : jobState(current, current.fingerprint, requestId);
}

async function stageKieForOutputReview(db, job, config, upstream) {
  const guardConfig = { ...config, models: { ...config.models, image: config.kie.model } };
  const { resultUrl } = validateGenerationOutput({ kind: 'image' }, guardConfig, upstream);
  const key = await stageManualOutput(config.reviewBucket, job, resultUrl);
  try {
    const result = {
      demo: false, kind: 'image', watermarked: job.reservation !== 'credit', resultRef: job.id,
      model: config.kie.model, ...JSON.parse(job.provider_settings), reviewedMedia: true,
    };
    const saved = await db.prepare(`UPDATE generation_jobs SET manual_stage = 'output', manual_output_key = ?,
        manual_pending_result = ?, provider_poll_after = 0, expires_at = ?
      WHERE id = ? AND lease_token = ? AND state = 'running' AND manual_stage = 'input_approved'
        AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
      .bind(key, JSON.stringify(result), Date.now() + manualReviewLifetimeMs, job.id, job.lease_token).run();
    if (saved.meta.changes === 1) return kiePending(job.request_id, 'output');
  } catch (error) {
    await config.reviewBucket.delete(key).catch(() => {});
    throw error;
  }
  await config.reviewBucket.delete(key).catch(() => {});
  const current = await getManualJob(db, job.id);
  return jobState(current, job.fingerprint, job.request_id);
}

async function storeOutputScan(db, job, settings, outputScan) {
  const stored = await db.prepare(`UPDATE generation_jobs SET provider_settings = ?
    WHERE id = ? AND lease_token = ? AND state = 'running' AND manual_stage IS NULL AND expires_at > ?
      AND NOT EXISTS (SELECT 1 FROM moderation_restrictions WHERE wallet_id = generation_jobs.wallet_id)
      AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
    .bind(JSON.stringify({ ...settings, outputScan }), job.id, job.lease_token, Date.now()).run();
  return stored.meta.changes === 1;
}

async function advanceAutomaticOutput(db, job, config, settings) {
  let scan = settings.outputScan;
  if (!scan) {
    const upstream = await readKieImage(config.kie, job.provider_task_id);
    if (upstream.state !== 'success') return null;
    const guardConfig = { ...config, models: { ...config.models, image: config.kie.model } };
    const { resultUrl } = validateGenerationOutput({ kind: 'image' }, guardConfig, upstream);
    if (!await storeOutputScan(db, job, settings, { state: 'submitting', resultUrl })) return null;
    const taskId = await config.kieOutputScreen.start(resultUrl);
    await storeOutputScan(db, job, settings, { state: 'processing', resultUrl, taskId });
    return null;
  }
  if (scan.state === 'submitting') {
    throw new HttpError(503, 'kie_screen_submission_unknown', 'The automatic result check could not be confirmed. Start a new request to try again.');
  }
  if (scan.state === 'processing') {
    const verdict = await config.kieOutputScreen.poll(scan.taskId);
    if (verdict.decision === 'pending') return null;
    scan = { ...scan, state: verdict.decision };
    if (!await recordKieOutput(db, job, verdict, { ...settings, outputScan: scan })) return null;
  }
  if (scan.state === 'block') {
    throw new HttpError(422, 'content_blocked', 'This result could not be displayed under our content policy.');
  }
  if (scan.state !== 'allow') throw new HttpError(503, 'moderation_unavailable', 'The automatic result check is temporarily unavailable.');
  return publishScreenedKieOutput(db, job, config, scan.resultUrl, settings);
}

async function publishScreenedKieOutput(db, job, config, resultUrl, { templateId, ratio }) {
  const key = await stageManualOutput(config.reviewBucket, job, resultUrl);
  try {
    const result = {
      demo: false, kind: 'image', watermarked: job.reservation !== 'credit', resultRef: job.id,
      model: config.kie.model, templateId, ratio, reviewedMedia: true,
    };
    const stored = await db.prepare(`UPDATE generation_jobs SET state = 'succeeded', result_json = ?, manual_output_key = ?
      WHERE id = ? AND lease_token = ? AND state = 'running' AND manual_stage IS NULL AND expires_at > ?
        AND NOT EXISTS (SELECT 1 FROM moderation_restrictions WHERE wallet_id = generation_jobs.wallet_id)
        AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
      .bind(JSON.stringify(result), key, job.id, job.lease_token, Date.now()).run();
    if (stored.meta.changes === 1) return result;
  } catch (error) {
    await config.reviewBucket.delete(key).catch(() => {});
    throw error;
  }
  await config.reviewBucket.delete(key).catch(() => {});
  const current = await getJob(db, job.wallet_id, job.request_id).first();
  return jobState(current, job.fingerprint, job.request_id);
}

async function advanceKieJob(db, job, config) {
  const { wallet_id: wallet, request_id: requestId } = job;
  if (job.removed || job.state !== 'running') return jobState(job, job.fingerprint, requestId);
  const now = Date.now();
  if (job.expires_at <= now) {
    await expireJobs(db, wallet, null, now).run();
    const current = await getJob(db, wallet, requestId).first();
    if (current?.state === 'failed') await removeManualReferences(config.reviewBucket, job);
    return jobState(current, job.fingerprint, requestId);
  }
  if (job.manual_stage) {
    if (job.manual_stage !== 'input_approved' || !config.kie?.manual || !config.reviewBucket) {
      return kiePending(requestId, job.manual_stage);
    }
    if (job.provider_state === 'preparing') return startStoredKieJob(db, job, config);
  }
  const settings = JSON.parse(job.provider_settings);
  if (settings.resumedInput && job.provider_state === 'preparing' && job.provider_poll_after <= now &&
      config.kie?.direct && config.kieOutputScreen && config.reviewBucket) {
    return startStoredKieJob(db, job, config);
  }
  if (!config.kie || job.provider_state !== 'processing' || job.provider_poll_after > now) {
    return kiePending(requestId);
  }
  const { automaticOutput } = settings;
  if (automaticOutput && (!config.kieOutputScreen || !config.reviewBucket)) return kiePending(requestId);
  if (!automaticOutput && !job.manual_stage && config.reviewEnabled && !config.moderation) return kiePending(requestId);

  const leaseToken = crypto.randomUUID();
  const outputTimeout = automaticOutput ? 25_000 + config.kieOutputScreen.timeoutMs
    : job.manual_stage ? 25_000 : (config.moderation?.timeoutMs ?? 15_000);
  const leaseMs = (config.kie.timeoutMs ?? 20_000) + outputTimeout + 10_000;
  const claimed = await db.prepare(`UPDATE generation_jobs SET lease_token = ?, provider_poll_after = ?
    WHERE id = ? AND state = 'running' AND provider_state = 'processing'
      AND provider_poll_after <= ? AND expires_at > ? AND (manual_stage IS NULL OR manual_stage = 'input_approved')
      AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
    .bind(leaseToken, now + leaseMs, job.id, now, now).run();
  if (claimed.meta.changes !== 1) return kiePending(requestId);
  job.lease_token = leaseToken;
  let media;
  try {
    if (automaticOutput) {
      const result = await advanceAutomaticOutput(db, job, config, settings);
      if (result) return result;
    } else {
      const upstream = await readKieImage(config.kie, job.provider_task_id);
      if (upstream.state === 'success') {
        if (job.manual_stage) return await stageKieForOutputReview(db, job, config, upstream);
        const guardConfig = { ...config, models: { ...config.models, image: config.kie.model } };
        media = config.reviewEnabled
          ? await checkGenerationOutput(db, job, { kind: 'image', tool: 'family' }, guardConfig, upstream)
          : validateGenerationOutput({ kind: 'image' }, guardConfig, upstream);
      }
    }
  } catch (error) {
    if (!['kie_task_unavailable', 'moderation_unavailable', 'review_storage_unavailable'].includes(error.code)) {
      return failKieJob(db, job, requestId, error);
    }
  }
  if (!media) {
    await db.prepare(`UPDATE generation_jobs SET provider_poll_after = ?
      WHERE id = ? AND state = 'running' AND lease_token = ?`)
      .bind(Date.now() + kiePollIntervalMs, job.id, leaseToken).run();
    return kiePending(requestId);
  }
  const result = {
    demo: false, kind: 'image', watermarked: job.reservation !== 'credit', resultRef: job.id, model: config.kie.model,
    ...settings, ...media,
  };
  return finishJob(db, job, wallet, requestId, job.fingerprint, result);
}

function manualReviewStatus(job) {
  if (job.state === 'failed') return 'rejected';
  if (job.state === 'succeeded') return 'approved';
  return job.manual_stage === 'input' || job.manual_stage === 'output' ? job.manual_stage : 'processing';
}

async function requireManualJob(db, id) {
  const job = typeof id === 'string' && requestIdFormat.test(id)
    ? await getManualJob(db, id.toLowerCase()) : null;
  if (!job) throw new HttpError(404, 'review_not_found', 'The family photo review could not be found.');
  if (job.removed) throw contentRemoved();
  return job;
}

function reviewConflict() {
  return new HttpError(409, 'review_changed', 'This review has changed or expired. Refresh the queue.');
}

export async function listManualReviews(db, _config, { limit = 40 } = {}) {
  const maximum = Number.isInteger(limit) ? Math.max(1, Math.min(100, limit)) : 40;
  const { results } = await db.prepare(`SELECT id, manual_stage, provider_settings, manual_photo_count,
      manual_created_at, expires_at
    FROM generation_jobs WHERE state = 'running' AND manual_stage IN ('input', 'input_approved', 'output')
      AND expires_at > ?
      AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)
    ORDER BY manual_created_at, id LIMIT ?`).bind(Date.now(), maximum).all();
  return results.map(row => ({
    jobId: row.id, stage: manualReviewStatus({ ...row, state: 'running' }),
    createdAt: row.manual_created_at, expiresAt: row.expires_at, photoCount: row.manual_photo_count,
    templateId: JSON.parse(row.provider_settings).templateId,
  }));
}

export async function readManualReviewImage(db, config, id, stage, index) {
  const job = await requireManualJob(db, id);
  if (!['input', 'output'].includes(stage) || job.manual_stage !== stage
    || job.state !== 'running' || job.expires_at <= Date.now()) throw reviewConflict();
  const { body, contentType } = await openManualReviewImage(config.reviewBucket, job, stage, index);
  return new Response(body, { headers: {
    'Content-Type': contentType, 'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
  } });
}

export async function decideManualReview(db, config, { jobId, stage, decision, reason, reviewerSubject }) {
  if (!config.reviewers?.has(reviewerSubject)) {
    throw new HttpError(403, 'review_access_denied', 'This account cannot review family photos.');
  }
  if (!['input', 'output'].includes(stage) || !['approve', 'reject'].includes(decision)) {
    throw new HttpError(422, 'invalid_review_decision', 'Choose an available stage and review decision.');
  }
  const job = await requireManualJob(db, jobId);
  if (job.manual_stage !== stage || job.state !== 'running' || job.expires_at <= Date.now()) throw reviewConflict();
  const approval = decision === 'approve';
  const note = textField(reason, 300);
  if (approval && stage === 'output' && (!job.manual_output_key || !job.manual_pending_result)) throw reviewConflict();
  if (approval && (!config.kie?.manual || !config.reviewBucket)) {
    throw new HttpError(503, 'review_unavailable', 'Family photo generation is temporarily unavailable.');
  }
  const nextStage = approval ? (stage === 'input' ? 'input_approved' : 'approved') : 'rejected';
  const nextState = approval ? (stage === 'input' ? 'running' : 'succeeded') : 'failed';
  const providerError = approval ? null : JSON.stringify({
    status: 422, code: 'content_blocked',
    message: stage === 'output' ? 'This result could not be displayed under our content policy.' :
      'The reference photos did not meet our content policy.',
  });
  const token = crypto.randomUUID();
  const now = Date.now();
  const [updated] = await db.batch([
    db.prepare(`UPDATE generation_jobs SET manual_stage = ?, state = ?, lease_token = ?, provider_error = ?,
        provider_poll_after = 0, expires_at = ?, result_json = CASE WHEN ? = 'approved' THEN manual_pending_result END,
        manual_pending_result = NULL, manual_output_key = CASE WHEN ? = 'approved' THEN manual_output_key END
      WHERE id = ? AND manual_stage = ? AND state = 'running' AND expires_at > ?
        AND (? = 0 OR NOT EXISTS (SELECT 1 FROM moderation_restrictions WHERE wallet_id = generation_jobs.wallet_id))
        AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
      .bind(nextStage, nextState, token, providerError, now + kieJobLifetimeMs, nextStage, nextStage,
        job.id, stage, now, Number(approval)),
    db.prepare(`INSERT INTO generation_moderation_checks
      (job_id, attempt_id, stage, outcome, request_id, metadata_json, checked_at)
      SELECT id, ?, ?, ?, ?, ?, ? FROM generation_jobs WHERE id = ? AND lease_token = ?`)
      .bind(token, stage, approval ? 'allow' : 'block', token,
        JSON.stringify({ method: 'manual', reviewer: reviewerSubject, ...(note && { reason: note }) }), now, job.id, token),
  ]);
  if (updated.meta.changes !== 1) throw reviewConflict();
  if (!approval) {
    await removeManualReferences(config.reviewBucket, job);
    if (job.manual_output_key) await config.reviewBucket?.delete(job.manual_output_key).catch(() => {});
    return { status: 'rejected' };
  }
  if (stage === 'output') return { status: 'approved' };
  return pollManualGenerationForReview(db, config, job.id);
}

export async function pollManualGenerationForReview(db, config, id) {
  const job = await requireManualJob(db, id);
  if (job.manual_stage === 'input_approved' && job.state === 'running') await advanceKieJob(db, job, config);
  const current = await requireManualJob(db, id);
  return { status: manualReviewStatus(current) };
}

export async function generate(db, session, input, config) {
  const { generation, photoCount, live, kie, metadataOnly } = generationInput(input, config);
  const wallet = walletId(session, live);
  if (!wallet) throw new HttpError(401, 'sign_in_required', 'Sign in before generating.');
  if (live && input.confirmedRights !== true) {
    throw new HttpError(422, 'source_consent_required', 'Confirm you have permission to use the submitted photos and personal details.');
  }
  const requestId = typeof input.requestId === 'string' && requestIdFormat.test(input.requestId)
    ? input.requestId.toLowerCase()
    : crypto.randomUUID();
  const model = kie ? kie.model : live ? config.models[generation.kind] : { mode: 'demo' };
  const screenDemoPrompt = !live && config.demoPromptSift && Boolean(userPrompt(generation));
  const fingerprint = describeRequest(generation, photoCount, live ? model : null, screenDemoPrompt);
  const adapter = config.adapters[generation.kind];
  const hd = generation.kind === 'video' && /^(720p?|hd)$/i.test(generation.options.quality ?? '');
  const creditKind = hd ? 'video-hd' : generation.kind;
  const now = Date.now();
  const leaseToken = crypto.randomUUID();
  const direct = kie?.direct === true;
  const manual = kie?.manual === true && !direct;
  const providerTime = kie ? (kie.timeoutMs ?? 20_000) * (photoCount + 1) : adapter?.timeoutMs;
  const promptSiftTime = config.promptSift?.timeoutMs ?? 0;
  const moderationTime = config.moderation?.timeoutMs ?? 0;
  const expiresAt = now + (manual ? promptSiftTime + 90_000 : providerTime
    ? providerTime + promptSiftTime + (direct ? 0 : 2 * moderationTime) + 60_000
    : 30_000);
  const [, , report] = await db.batch([
    expireJobs(db, wallet, null, now),
    db.prepare(claimJob).bind(
      wallet, Number(live), creditKind, now, crypto.randomUUID(), requestId, fingerprint, leaseToken, expiresAt,
      kie ? 'kie' : null, kie ? JSON.stringify({
        templateId: generation.template, ratio: generation.ratio, ...(direct && { automaticOutput: true }),
      }) : null,
      Number(generation.kind === 'image' && metadataOnly && repeatPhotoPreview(config)),
      manual ? photoCount : null,
    ),
    getJob(db, wallet, requestId),
  ]);
  const job = report.results[0];
  if (job?.state !== 'running' || job.lease_token !== leaseToken) return jobState(job, fingerprint, requestId);
  if (manual) return queueManualReview(db, job, requestId, generation, config);
  if (kie) return queueKieJob(db, job, requestId, generation, config);

  const result = { demo: !live, kind: generation.kind, watermarked: job.reservation !== 'credit', resultRef: job.id, model };
  try {
    if (job.removed) throw contentRemoved();
    await checkGenerationInput(db, job, generation, config, live);
    if (!live && input.simulateFailure === true) {
      throw new HttpError(503, 'demo_failure', 'Demo generation failed. Please try again.');
    }
    if (live) {
      const upstream = await callProvider(adapter, {
        ...generation,
        photos: generation.photos.map(({ dataUrl }, index) => ({ name: 'photo-' + (index + 1), dataUrl })),
        requestId: job.id,
        watermarked: result.watermarked,
        modelName: model.name,
        modelProvider: model.provider,
        safetyEnabled: true,
      });
      Object.assign(result, await checkGenerationOutput(db, job, generation, config, upstream));
    }
  } catch (error) {
    await failJob(db, job, leaseToken);
    throw error;
  }

  return finishJob(db, job, wallet, requestId, fingerprint, result);
}
