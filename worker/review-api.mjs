import { HttpError, json } from './http.mjs';
import {
  decideManualReview, listManualReviews, pollManualGenerationForReview, readManualReviewImage,
} from './generation.mjs';

const queuePath = '/api/admin/family-review';
const jobPath = /^\/api\/admin\/family-review\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/(decision|advance|media\/(input|output)\/([0-3]))$/i;
const safeImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

async function reviewerSubject(db, session, config) {
  if (!session.verified || !session.walletId || !config.googleAuth) {
    throw new HttpError(401, 'sign_in_required', 'Sign in with Google to access review.');
  }
  const account = await db.prepare('SELECT subject FROM studio_google_accounts WHERE wallet_id = ?')
    .bind(session.walletId).first();
  if (!account || !config.reviewers?.has(account.subject)) {
    throw new HttpError(403, 'review_forbidden', 'This Google account does not have review access.');
  }
  return account.subject;
}

function readDecision(input) {
  const { stage, decision, reason } = input ?? {};
  if (!['input', 'output'].includes(stage) || !['approve', 'reject'].includes(decision)
    || (reason !== undefined && (typeof reason !== 'string' || reason.length > 300))) {
    throw new HttpError(422, 'invalid_review_decision', 'Select a review decision and enter up to 300 characters.');
  }
  return { stage, decision, reason: reason?.trim() ?? '' };
}

async function privateImage(db, config, jobId, stage, index, headers) {
  const image = await readManualReviewImage(db, config, jobId, stage, index);
  const contentType = image.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (image.status !== 200 || !image.body || !safeImageTypes.has(contentType)) {
    await image.body?.cancel().catch(() => {});
    throw new HttpError(502, 'image_unavailable', 'The image could not be loaded. Refresh the review queue and try again.');
  }
  headers.set('Content-Type', contentType);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(image.body, { headers });
}

export async function handleReviewApi(db, session, config, request, url, input, headers) {
  const subject = await reviewerSubject(db, session, config);
  if (!config.kie?.manual || !config.reviewBucket) {
    throw new HttpError(503, 'review_unavailable', 'Photo review is currently unavailable.');
  }
  if (request.method === 'GET' && url.pathname === queuePath) {
    const jobs = await listManualReviews(db, config, { limit: 25 });
    return json({ jobs: jobs.map(({ jobId, stage, photoCount, templateId }) => ({ jobId, stage, photoCount, templateId })) }, { headers });
  }
  const [, jobId, action, stage, index] = jobPath.exec(url.pathname) ?? [];
  if (request.method === 'GET' && stage) {
    return privateImage(db, config, jobId, stage, Number(index), headers);
  }
  if (request.method === 'POST' && action === 'decision') {
    const { status } = await decideManualReview(db, config, { jobId, ...readDecision(input), reviewerSubject: subject });
    return json({ status }, { headers });
  }
  if (request.method === 'POST' && action === 'advance') {
    const { status } = await pollManualGenerationForReview(db, config, jobId);
    return json({ status }, { headers });
  }
  throw new HttpError(404, 'not_found', 'The review request could not be found.');
}
