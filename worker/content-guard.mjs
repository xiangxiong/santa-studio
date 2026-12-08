import { ScanAction, ScanPolicyCategory, ScanReasonCode, ScanSemanticStatus } from '@waffo/pancake-ts';
import { HttpError } from './http.mjs';
import { callProvider, providerUrl } from './providers.mjs';

const categories = new Set([
  'sexual', 'violence', 'hate', 'child-safety', 'impersonation', 'intellectual-property', 'other',
]);
const siftCategories = new Set(Object.values(ScanPolicyCategory));
const siftActions = new Set(Object.values(ScanAction));
const siftReasons = new Set(Object.values(ScanReasonCode));
const siftSemanticStatuses = new Set(Object.values(ScanSemanticStatus));

function requestId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value) ? value : null;
}

function categoryList(value, allowed) {
  if (!Array.isArray(value) || value.length > allowed.size || value.some(item => !allowed.has(item))) {
    throw new Error('Invalid safety categories.');
  }
  return [...new Set(value)];
}

async function record(db, job, stage, outcome, scanId = null, metadata = {}) {
  await db.prepare(`INSERT INTO generation_moderation_checks
    (job_id, attempt_id, stage, outcome, request_id, metadata_json, checked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(job.id, job.lease_token, stage, outcome, scanId, JSON.stringify(metadata), Date.now()).run();
}

function contentBlocked(stage) {
  return new HttpError(
    422, 'content_blocked',
    stage === 'output' ? 'This result could not be displayed under our content policy.' : 'This request does not meet our content policy.',
  );
}

function screeningUnavailable() {
  return new HttpError(503, 'moderation_unavailable', 'Content screening is temporarily unavailable. Please try again.');
}

function normalize(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();
}

export function userPrompt(generation) {
  const { description, options } = generation;
  const names = Array.isArray(options.names) ? options.names : [];
  return [...new Set([description, options.message, options.name, ...names]
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim()))].join('\n');
}

async function keywordCheck(db, job, prompt) {
  if (!prompt) {
    await record(db, job, 'keyword', 'skipped');
    return;
  }
  const list = await db.prepare('SELECT term, category FROM moderation_blocklist WHERE active = 1').all();
  const normalizedPrompt = normalize(prompt);
  const matches = [...new Set(list.results.filter(({ term }) => {
    const keyword = normalize(term);
    return keyword.length >= 2 && normalizedPrompt.includes(keyword);
  }).map(({ category }) => category))];
  await record(db, job, 'keyword', matches.length ? 'block' : 'allow', null, { categories: matches });
  if (matches.length) throw contentBlocked('input');
}

async function siftPrompt(db, job, prompt, adapter) {
  if (!prompt) {
    await record(db, job, 'prompt_sift', 'skipped');
    return;
  }
  let verdict;
  let id;
  let metadata;
  try {
    verdict = await adapter?.scan(prompt);
    id = requestId(verdict?.requestId);
    if (!id || !siftActions.has(verdict.action) || !siftReasons.has(verdict.reasonCode) ||
        !siftSemanticStatuses.has(verdict.semanticStatus)) {
      throw new Error('Invalid Prompt Sift verdict.');
    }
    metadata = {
      categories: categoryList(verdict.matchedCategories, siftCategories),
      reasonCode: verdict.reasonCode,
      semanticStatus: verdict.semanticStatus,
    };
  } catch {
    await record(db, job, 'prompt_sift', 'unavailable', id ?? null);
    throw screeningUnavailable();
  }
  const degraded = verdict.reasonCode === ScanReasonCode.ServiceDegraded ||
    verdict.semanticStatus === ScanSemanticStatus.ProviderTimeout ||
    verdict.semanticStatus === ScanSemanticStatus.ProviderError;
  const unverifiedAllow = verdict.action === ScanAction.Allow && verdict.reasonCode !== ScanReasonCode.Allowed;
  const action = degraded || unverifiedAllow ? 'unavailable' : verdict.action;
  await record(db, job, 'prompt_sift', action, id, metadata);
  if (action === ScanAction.Block) throw contentBlocked('input');
  if (action === ScanAction.Review) {
    throw new HttpError(409, 'moderation_review', 'This request could not proceed because the prompt requires review.');
  }
  if (action !== ScanAction.Allow) throw screeningUnavailable();
}

async function screen(db, job, stage, adapter, payload) {
  let verdict;
  let matched;
  try {
    verdict = await callProvider(adapter, { stage, resultRef: job.id, ...payload });
    if (typeof verdict.allowed !== 'boolean') throw new Error('Invalid safety verdict.');
    matched = verdict.categories === undefined ? [] : categoryList(verdict.categories, categories);
    if (verdict.allowed && matched.length) throw new Error('Inconsistent safety verdict.');
  } catch {
    await record(db, job, stage, 'unavailable');
    throw screeningUnavailable();
  }
  await record(db, job, stage, verdict.allowed ? 'allow' : 'block', requestId(verdict.requestId), { categories: matched });
  if (!verdict.allowed) throw contentBlocked(stage);
}

async function checkPrompt(db, job, generation, config, live) {
  const prompt = userPrompt(generation);
  if (!config.reviewEnabled) return prompt;
  await keywordCheck(db, job, prompt);
  if (live || config.demoPromptSift) await siftPrompt(db, job, prompt, config.promptSift);
  return prompt;
}

export async function checkKieGenerationPrompt(db, job, generation, config) {
  await checkPrompt(db, job, generation, config, true);
}

export async function recordKieOutput(db, job, verdict, settings) {
  let matched;
  try {
    if (!['allow', 'block'].includes(verdict?.decision)) throw new Error('Invalid image safety decision.');
    matched = verdict.categories === undefined ? [] : categoryList(verdict.categories, categories);
    if (verdict.decision === 'allow' && matched.length) throw new Error('Inconsistent image safety decision.');
  } catch {
    throw screeningUnavailable();
  }
  const receipt = requestId(verdict.requestId) ?? settings.outputScan.taskId;
  const stored = JSON.stringify(settings);
  const now = Date.now();
  const [updated] = await db.batch([
    db.prepare(`UPDATE generation_jobs SET provider_settings = ?
      WHERE id = ? AND lease_token = ? AND state = 'running' AND expires_at > ?
        AND NOT EXISTS (SELECT 1 FROM moderation_removals WHERE job_id = generation_jobs.id)`)
      .bind(stored, job.id, job.lease_token, now),
    db.prepare(`INSERT INTO generation_moderation_checks
      (job_id, attempt_id, stage, outcome, request_id, metadata_json, checked_at)
      SELECT id, ?, 'output', ?, ?, ?, ? FROM generation_jobs
        WHERE id = ? AND lease_token = ? AND state = 'running' AND provider_settings = ?`)
      .bind(job.lease_token, verdict.decision, receipt,
        JSON.stringify({ method: 'automatic', model: 'kie/nsfw-moderation', categories: matched }),
        now, job.id, job.lease_token, stored),
  ]);
  return updated.meta.changes === 1;
}

export async function checkGenerationInput(db, job, generation, config, live) {
  if (!config.reviewEnabled) return;
  const prompt = await checkPrompt(db, job, generation, config, live);
  if (!live) {
    await record(db, job, 'demo', 'skipped');
    return;
  }
  await screen(db, job, 'input', config.moderation, {
    kind: generation.kind,
    tool: generation.tool,
    template: generation.template,
    prompt,
    photos: generation.photos.map(({ dataUrl }) => ({ dataUrl })),
  });
}

function mediaUrl(value) {
  const url = providerUrl(value);
  if (!url.startsWith('https://')) {
    throw new HttpError(502, 'invalid_provider_response', 'The media provider returned an invalid result URL.');
  }
  return url;
}

export function validateGenerationOutput(generation, config, upstream) {
  const model = config.models[generation.kind];
  if (upstream.modelName !== model.name || upstream.modelProvider !== model.provider) {
    throw new HttpError(502, 'model_mismatch', 'The media provider could not verify which model produced this result.');
  }
  const resultUrl = mediaUrl(upstream.resultUrl);
  const downloadUrl = upstream.downloadUrl ? mediaUrl(upstream.downloadUrl) : undefined;
  return { resultUrl, ...(downloadUrl && { downloadUrl }) };
}

export async function checkGenerationOutput(db, job, generation, config, upstream) {
  const model = config.models[generation.kind];
  const media = validateGenerationOutput(generation, config, upstream);
  if (!config.reviewEnabled) return media;
  await screen(db, job, 'output', config.moderation, {
    kind: generation.kind,
    modelName: model.name,
    modelProvider: model.provider,
    ...media,
  });
  return media;
}
