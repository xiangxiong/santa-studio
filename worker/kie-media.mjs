import { HttpError } from './http.mjs';
import { accountWallet } from './identities.mjs';
import { isKieResultUrl, KIE_IMAGE_MODEL, KIE_SOLO_TEMPLATE } from './kie.mjs';
import { openReviewedMedia } from './manual-generation.mjs';

const imageTypes = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export function isFamilyImageResult(result) {
  const { model } = result;
  return result.kind === 'image' && result.demo === false && model?.mode === 'live'
    && model.name === KIE_IMAGE_MODEL.name && model.provider === KIE_IMAGE_MODEL.provider
    && model.gateway === KIE_IMAGE_MODEL.gateway;
}

function resultUnavailable() {
  return new HttpError(502, 'image_unavailable', 'The image could not be loaded. Try opening it again.');
}

async function loadProviderResult(resultUrl) {
  if (!isKieResultUrl(resultUrl)) throw resultUnavailable();
  let upstream;
  try {
    upstream = await fetch(resultUrl, { redirect: 'error', signal: AbortSignal.timeout(25_000) });
  } catch {
    throw resultUnavailable();
  }
  const contentType = upstream.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (!upstream.ok || !upstream.body || !Object.hasOwn(imageTypes, contentType ?? '')) {
    await upstream.body?.cancel().catch(() => {});
    throw resultUnavailable();
  }
  return { body: upstream.body, contentType };
}

export async function familyImage(db, session, reference, url, headers, reviewBucket) {
  const wallet = accountWallet(session);
  if (!wallet) {
    throw new HttpError(401, 'sign_in_required', 'Sign in to open this image.');
  }
  const saved = await db.prepare(`SELECT result_json, manual_stage, manual_output_key,
    EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id) AS removed
    FROM generation_jobs WHERE id = ? AND wallet_id = ? AND state = 'succeeded'`)
    .bind(reference, wallet).first();
  if (!saved?.result_json) throw new HttpError(404, 'not_found', 'The image does not exist.');
  if (saved.removed) throw new HttpError(410, 'content_removed', 'This result is no longer available.');
  const result = JSON.parse(saved.result_json);
  if (!isFamilyImageResult(result)) throw new HttpError(404, 'not_found', 'The image does not exist.');
  if (saved.manual_stage && (saved.manual_stage !== 'approved' || !result.reviewedMedia)) {
    throw resultUnavailable();
  }
  const { body, contentType } = result.reviewedMedia
    ? await openReviewedMedia(reviewBucket, saved.manual_output_key)
    : await loadProviderResult(result.resultUrl);
  headers.set('Content-Type', contentType);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (!result.watermarked && url.searchParams.get('download') === '1') {
    const filename = result.templateId === KIE_SOLO_TEMPLATE ? 'santa-studio-solo-portrait' : 'santa-studio-family';
    headers.set('Content-Disposition', 'attachment; filename="' + filename + '.' + imageTypes[contentType] + '"');
  }
  return new Response(body, { headers });
}
