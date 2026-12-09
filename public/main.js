import { renderDemo, watermarkImage } from './media.js';
import { cardPdf } from './card-print.js';
import { artwork, escape, familyReviewSlug, getTool, packs, photoCreditsDialog, ratios, renderPage, sectionsFor, styleFor } from './views.js';
import { pageMetadata } from './seo.js';
import { bindAdminReview } from './admin-review.js';
import { bindSupportForms, modelDescription } from './service-pages.js';

const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
const slug = location.pathname.replace(/^\/|\/$/g, '');
const query = new URLSearchParams(location.search);
const tool = getTool(slug);
const validMime = new Set(['image/jpeg', 'image/png', 'image/webp']);
const app = $('#app');
const dialogLayer = $('#dialog-layer');
const reviewJobKinds = ['family', 'photo'];
const reviewJobs = new Map(reviewJobKinds.map(kind => [kind, readReviewJob(kind)]));
const reviewSubmissions = new Map();
let session = null;
const resumeStyle = [...reviewJobs.values()].filter(Boolean)
  .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0]?.templateId;
let selected = tool ? styleFor(tool, query.get('template') ?? resumeStyle) : null;
let files = [];
let activeResult = null;
let resultObjectURL = '';
let cardObjectURL = '';
let cardJob = 0;
let busy = false;
let activeRequestId;
let loginChallenge = null;
let openingCheckout = false;
const checkoutRequests = new Map();
const checkoutRequestPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const waffoCheckoutOrigins = new Set(['https://pancake.waffo.ai', 'https://checkout.waffo.ai', 'https://pay.waffo.ai']);
const defaultSession = { freeAvailable: true, credits: 0, videoCredits: 0, modes: {} };
const retryableRequestCodes = new Set(['server_error', 'generation_in_progress', 'provider_unavailable']);
const resumableReviewCodes = new Set([
  'kie_still_running', 'kie_submission_unknown', 'kie_preview_unavailable',
  'source_consent_required', 'generation_resume_unavailable',
]);
const reviewMessages = new Map([
  ['input', 'Your source photos are waiting for approval. You can close this page and return to check their status.'],
  ['output', 'Your photo is waiting for final approval. You can close this page and return to check its status.'],
]);
const googleSignInFailures = new Map([
  ['session', 'Your Google sign-in session expired or opened in a different browser. Start again from this page.'],
  ['authorization', 'Google did not accept this authorization. Start a new sign-in and try again.'],
  ['configuration', 'Google could not complete sign-in for this site. Contact support if this continues.'],
  ['identity', 'The site could not verify Google’s response. Try signing in again.'],
  ['email', 'Choose a Google account with a verified email address.'],
  ['unavailable', 'Google sign-in is temporarily unavailable. Try again in a moment.'],
  ['site', 'The site could not save your sign-in session. Try again or contact support.'],
]);

async function api(path, data, signal) {
  const options = data === undefined ? { signal } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data), signal,
  };
  const response = await fetch('/api/' + path, options);
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error('This service is unavailable at this address.');
  }
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body.error || 'The request could not be completed.');
    error.code = body.code;
    error.session = body.session;
    throw error;
  }
  return body;
}

function reviewStorageKey(kind) {
  return `santa-studio:${kind}-generation`;
}

function readReviewJob(kind) {
  if (tool?.kind !== 'home' && tool?.kind !== kind) return null;
  for (const storage of ['sessionStorage', 'localStorage']) {
    try {
      const job = JSON.parse(window[storage].getItem(reviewStorageKey(kind)));
      if (/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(job?.requestId) &&
        tool.styles.some(style => style.id === job.templateId && style.kind === kind) && ratios.includes(job.ratio)) {
        return job;
      }
    } catch {
      // The current page can still resume when storage is disabled.
    }
  }
  return null;
}

function rememberReviewJob(kind, job, submission) {
  const key = reviewStorageKey(kind);
  const previousId = reviewJobs.get(kind)?.requestId;
  reviewJobs.set(kind, job);
  if (submission) reviewSubmissions.set(kind, submission);
  else reviewSubmissions.delete(kind);
  try {
    if (job) sessionStorage.setItem(key, JSON.stringify(job));
    else sessionStorage.removeItem(key);
  } catch {
    // The in-memory request still protects retry within this page.
  }
  try {
    if (job) localStorage.setItem(key, JSON.stringify(job));
    else if (JSON.parse(localStorage.getItem(key))?.requestId === previousId) {
      localStorage.removeItem(key);
    }
  } catch {
    // The request can still be resumed within this tab.
  }
  updateGenerateLabel();
}

function showReviewStatus() {
  const job = currentReviewJob();
  if (!job) return;
  const message = reviewMessages.get(job.reviewStage);
  if (job.templateId !== selected.id) {
    announce(`You have an earlier ${styleFor(tool, job.templateId).name} request. Check that request’s status here.`);
    return;
  }
  if (canStartSavedGeneration(job)) {
    announce('Your photos are saved. Confirm you have permission to use them, then select Start generation now. This uses your original request and reserved credit or free trial.');
    return;
  }
  if (!session && job.reviewStage === 'input') {
    announce('Checking how to continue your saved photo request…');
    return;
  }
  announce(message ?? 'Check the status of your photo request here.');
}

function render() {
  const meta = pageMetadata(location.pathname, location.origin, location.search);
  document.title = meta.title;
  const descriptionTag = $('meta[name="description"]', document.head);
  if (descriptionTag) descriptionTag.setAttribute('content', meta.description);
  app.innerHTML = renderPage(slug, tool, selected, session, loginChallenge, location.search);
  if (tool && tool.kind !== 'video') {
    renderSelection();
    const initialGroup = sectionsFor(tool).find(group => group.styles.some(style => style.id === selected.id));
    if ((query.has('template') || resumeStyle) && initialGroup) selectGroup(initialGroup.name);
  }
  syncSession();
  showReviewStatus();
  if (slug === familyReviewSlug && session?.email && session.modes?.auth === 'google') bindAdminReview(app, api);
  if (slug === 'login' && session && !session.email) {
    const signInStatus = query.get('google');
    if (signInStatus === 'cancelled') announce('Google sign-in was cancelled. You can try again.');
    if (signInStatus === 'failed') {
      announce(googleSignInFailures.get(query.get('reason')) ?? 'Google sign-in could not be completed. Please try again.', 'error');
    }
  }
  requestAnimationFrame(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    updateBackTop();
  });
}

function photoLimit() {
  return selected?.limit ?? tool.max ?? 1;
}

function imageKind() {
  return tool.kind === 'home' ? selected.kind : tool.kind;
}

function getRatio() {
  return $('input[name=ratio]:checked')?.value || tool.defaultRatio;
}

function getQuality() {
  return $('input[name=quality]:checked')?.value ?? '480p';
}

function isDemo() {
  return tool && generationMode(imageKind()) === 'demo';
}

function generationMode(kind, value = session) {
  const model = reviewedModel(kind, selected?.id, value?.models);
  if (model) return model.mode;
  return value?.modes?.[kind === 'video' ? 'video' : 'image'];
}

function reviewedModel(kind, templateId, models) {
  if (kind === 'family') return models?.family;
  if (kind === 'photo' && models?.photo?.templates?.some(id => id === '*' || id === templateId)) return models.photo;
}

function manualReview(kind, value) {
  if (kind === 'photo') return value?.capabilities?.photoManualReview === true;
  return kind === 'family' && value?.capabilities?.familyManualReview === true;
}

function canRepeatPhotoPreview(kind, value = session) {
  return kind !== 'video' && generationMode(kind, value) === 'demo'
    && value?.capabilities?.repeatPhotoPreview === true;
}

function checkoutUnavailable(kind, value = session) {
  if (value?.modes?.checkout === 'unavailable') return true;
  if (Array.isArray(value?.capabilities?.checkoutPacks)) {
    return !value.capabilities.checkoutPacks.some(pack => kind === 'video' ? pack.startsWith('video') : isPhotoPack(pack));
  }
  return canRepeatPhotoPreview(kind, value);
}

function isPhotoPack(id) {
  return packs.some(pack => pack.id === id);
}

function checkoutPackAvailable(pack, value = session) {
  const mode = value?.modes?.checkout;
  if (!mode || mode === 'unavailable') return false;
  const enabled = value.capabilities?.checkoutPacks;
  if (Array.isArray(enabled)) return enabled.includes(pack);
  return !checkoutUnavailable(pack.startsWith('video') ? 'video' : tool ? imageKind() : 'image', value);
}

function currentReviewJob() {
  if (!tool) return null;
  const kind = imageKind();
  const job = reviewJobs.get(kind);
  return kind === 'photo' && job?.templateId !== selected.id ? null : job;
}

function canStartSavedGeneration(job) {
  return job?.reviewStage === 'input' && job.templateId === selected?.id && session?.capabilities?.kieAutomaticOutputReview === true;
}

function updateGenerateLabel() {
  const button = $('#generate');
  if (!button) return;
  const activeJob = currentReviewJob();
  const localPhoto = tool.kind !== 'video' && isDemo();
  const kind = imageKind();
  const livePortrait = reviewedModel(kind, selected?.id, session?.models)?.mode === 'live';
  const portraitAction = livePortrait && manualReview(kind, session) ? 'Submit photo for review' : tool.cta;
  const canStartSaved = canStartSavedGeneration(activeJob);
  button.toggleAttribute('data-start-saved-generation', canStartSaved);
  button.textContent = busy ? 'Preparing your result…' : canStartSaved ? 'Start generation now' : activeJob ? 'Check generation status'
    : localPhoto ? 'Create browser preview' : portraitAction;
  const links = $('#pending-review-links');
  if (!links) return;
  const otherJobs = [...reviewJobs.values()].filter(job => job && job !== activeJob);
  links.hidden = !otherJobs.length;
  links.replaceChildren(...otherJobs.map(job => {
    const link = document.createElement('a');
    link.textContent = `Check ${styleFor(tool, job.templateId).name} status`;
    link.href = `/${slug}?template=${encodeURIComponent(job.templateId)}#${$('.studio').id}`;
    link.dataset.resumeTemplate = '';
    link.dataset.style = job.templateId;
    return link;
  }));
}

function selectGroup(name) {
  $$('[data-tab]').forEach(button => button.setAttribute('aria-selected', button.dataset.tab === name));
  const strip = $('#style-strip');
  if (!strip) return;
  const section = $$('[data-group]', strip).find(candidate => candidate.dataset.group === name);
  if (section) strip.scrollTop += section.getBoundingClientRect().top - strip.getBoundingClientRect().top - 4;
  else strip.scrollTop = 0;
}

function clearResult() {
  if (resultObjectURL) URL.revokeObjectURL(resultObjectURL);
  if (cardObjectURL) URL.revokeObjectURL(cardObjectURL);
  ++cardJob;
  resultObjectURL = '';
  cardObjectURL = '';
  activeResult = null;
  const actions = $('#result-actions');
  if (actions) actions.hidden = true;
  const designer = $('#card-editor');
  if (designer) designer.hidden = true;
}

function showTemplate() {
  const media = $('#preview-media');
  if (!media) return;
  const ratio = getRatio();
  media.style.setProperty('--ratio', ratio.replace(':', '/'));
  media.innerHTML = `<img src="${artwork(tool.kind === 'video' ? 11 : selected.art)}" alt="${escape(tool.kind === 'video' ? 'Santa in a Christmas workshop' : selected.name)}">`;
  $('#preview-eyebrow').textContent = tool.kind === 'video' ? 'Santa video example' : 'Template example';
  $('#preview-name').textContent = tool.kind === 'video' ? 'A message from Santa' : selected.name;
}

function renderSelection() {
  $$('.style-card').forEach(button => button.setAttribute('aria-pressed', button.dataset.style === selected.id));
  const name = $('#style-name');
  if (name) name.textContent = selected.name;
  const help = $('#style-help');
  if (help) help.textContent = tool.note ?? `Choose a ${photoLimit()} person Christmas portrait. Upload a group photo or up to ${photoLimit()} separate ${photoLimit() === 1 ? 'photo' : 'photos'}.`;
  showTemplate();
  showFiles();
}

function showFiles() {
  const list = $('#uploads');
  if (!list) return;
  list.innerHTML = files.map(({file, url}, i) => `<figure class="upload-item"><img src="${url}" alt="${escape(file.name)}"><button type="button" data-remove="${i}" aria-label="Remove ${escape(file.name)}">×</button></figure>`).join('');
  $('#file-count').textContent = `${files.length}/${photoLimit()} selected`;
  $('#file-rules').textContent = `1–${photoLimit()} photo${photoLimit() > 1 ? 's' : ''} · JPG/PNG/WebP · ≤10 MB each · Clear faces · One group photo is OK`;
  $('#drop-zone').hidden = files.length >= photoLimit();
  $('#photo-input').multiple = photoLimit() > 1;
}

function announce(message = '', status = '') {
  const feedback = $('#feedback') ?? $('#auth-feedback');
  if (feedback) {
    feedback.textContent = message;
    feedback.dataset.status = status;
  } else if (message) {
    const banner = document.createElement('p');
    banner.className = 'system-message';
    banner.setAttribute('role', 'status');
    banner.textContent = message;
    $('.site-header').after(banner);
    setTimeout(() => banner.remove(), 6500);
  }
}

function addFiles(incoming) {
  activeRequestId = undefined;
  const problems = [];
  for (const file of incoming) {
    if (!validMime.has(file.type)) {
      problems.push('Choose a JPG, PNG or WebP photo.');
    } else if (file.size === 0 || file.size > 10 * 1024 * 1024) {
      problems.push('Each photo must be between 1 byte and 10 MB.');
    } else if (files.length >= photoLimit()) {
      problems.push(`This style accepts up to ${photoLimit()} ${photoLimit() === 1 ? 'photo' : 'photos'}.`);
    } else {
      files.push({ file, url: URL.createObjectURL(file) });
    }
  }
  announce([...new Set(problems)].join(' '), problems.length ? 'error' : '');
  showFiles();
}

function readPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, dataUrl: reader.result });
    reader.onerror = () => reject(new Error('The selected photo could not be read.'));
    reader.readAsDataURL(file);
  });
}

async function fitPhotoForUpload(file, maxBytes) {
  if (file.size <= maxBytes) return file;
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Photo conversion is unavailable in this browser.');
    let scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const encoding = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    for (const quality of [0.94, 0.85, 0.76]) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, encoding, quality));
      if (blob?.size > 0 && blob.size <= maxBytes) {
        const extension = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
        return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.' + extension, { type: blob.type });
      }
      scale *= 0.8;
    }
    throw new Error('These photos are too large together. Use smaller versions and try again.');
  } finally {
    bitmap.close();
  }
}

async function generationPhotos(sources, mode, capabilities) {
  if (mode === 'demo' && capabilities?.localPreview) {
    return { photos: [], localPreview: true, photoCount: sources.length };
  }
  const limit = capabilities?.maxImageRequestBytes;
  const bytes = sources.reduce((total, file) => total + file.size, 0);
  const rawBudget = limit ? Math.floor((limit - 32 * 1024) * 0.75) : Infinity;
  if (bytes <= rawBudget) return { photos: await Promise.all(sources.map(readPhoto)) };

  const perPhoto = Math.floor(rawBudget / sources.length);
  const photos = [];
  for (const file of sources) {
    photos.push(await readPhoto(await fitPhotoForUpload(file, perPhoto)));
  }
  return { photos };
}

function setBusy(state) {
  busy = state;
  const button = $('#generate');
  if (button) button.disabled = state;
  updateGenerateLabel();
  $('.studio')?.setAttribute('aria-busy', String(state));
}

function showModelInformation(models, modes) {
  $$('[data-current-model]').forEach(element => {
    const target = element.dataset.currentModel;
    const editorModel = target === 'image' && tool && reviewedModel(imageKind(), selected?.id, models);
    const kind = target === 'video' ? 'video' : 'image';
    const model = editorModel || models?.[target] || models?.[kind];
    element.textContent = modelDescription(model, model?.mode || modes?.[kind], kind);
  });
  const rights = $('#model-rights');
  if (rights) rights.hidden = generationMode(imageKind(), { models, modes }) !== 'live';
}

function signInLink() {
  if (slug === familyReviewSlug) return '/login?' + new URLSearchParams({ returnTo: '/' + familyReviewSlug });
  if (!tool && slug !== 'pricing') return '/login';
  const template = tool?.kind !== 'video' && selected ? '?template=' + encodeURIComponent(selected.id) : '';
  return '/login?' + new URLSearchParams({ returnTo: '/' + slug + template });
}

function checkoutSignInLink(pack) {
  if (!isPhotoPack(pack)) return signInLink();
  return '/login?' + new URLSearchParams({ returnTo: '/pricing?pack=' + pack });
}

function syncPricing() {
  for (const [grid, status] of [
    ['#pricing-grid', '#pricing-unavailable'], ['#photo-credits-grid', '#photo-credits-availability'],
  ]) {
    const notice = $(status);
    if (!notice) continue;
    const buttons = $$(grid + ' [data-buy]');
    let hasPack = false;
    for (const button of buttons) {
      const available = checkoutPackAvailable(button.dataset.buy);
      button.disabled = openingCheckout || !available;
      hasPack ||= available;
    }
    notice.textContent = !session ? 'Checking checkout availability…'
      : !hasPack ? 'Photo packs are currently unavailable.'
        : session.modes?.checkout === 'test' ? 'Test checkout uses simulated payments and test credits.' : '';
    notice.hidden = !notice.textContent;
  }
}

function syncSession() {
  const current = session ?? defaultSession;
  if (session) showModelInformation(current.models, current.modes);
  const account = $('.nav-sign-in');
  if (account) {
    account.textContent = current.email ? 'Account' : 'Sign in';
    account.href = current.email ? '/login' : signInLink();
  }
  if (slug === 'login') return;
  const editorKind = tool ? imageKind() : 'image';
  const photoCheckoutUnavailable = checkoutUnavailable(editorKind, current);
  $$('[data-photo-checkout-only]').forEach(element => { element.hidden = photoCheckoutUnavailable; });
  $$('[data-video-checkout-only]').forEach(element => { element.hidden = checkoutUnavailable('video', current); });
  syncPricing();
  const demo = $('#demo-tools');
  if (demo) demo.hidden = !isDemo();
  const editorMode = generationMode(editorKind, current);
  const localPreviewNote = $('#local-preview-note');
  if (localPreviewNote) localPreviewNote.hidden = editorMode !== 'demo' || editorKind === 'video';
  const editor = $('.studio');
  if (editor) editor.dataset.generationMode = editorMode ?? 'loading';
  const reviewNote = $('#family-review-note');
  if (reviewNote) reviewNote.hidden = editorMode !== 'live' || !manualReview(editorKind, current);
  const livePhoto = editorKind !== 'video' && editorMode === 'live';
  const repeatPreview = canRepeatPhotoPreview(editorKind, current);
  const needsPhotoSignIn = livePhoto && !current.email;
  const photoBalance = reviewedModel(editorKind, selected?.id, current.models) && current.familyBalance ? current.familyBalance : current;
  const freeNoteLabel = $('#free-note-label');
  if (freeNoteLabel) freeNoteLabel.textContent = repeatPreview ? 'FREE PREVIEW' : 'FREE START:';
  const freeNote = $('#free-note-detail');
  if (freeNote) {
    const trialNote = livePhoto ? 'The first photo per verified account includes a watermark.' : 'Your first photo includes a small watermark.';
    freeNote.textContent = repeatPreview
      ? 'Your browser creates the preview. Free previews include a watermark.'
      : trialNote + (photoCheckoutUnavailable ? '' : ' Photo packs unlock more watermark-free portraits.');
  }
  const noPhotoCredit = photoCheckoutUnavailable
    ? 'No photo credits remain. Checkout is currently unavailable.'
    : 'Photo balance: 0. Choose a pack to continue.';
  const credit = $('#available-credit');
  if (credit) credit.textContent = editorMode === 'unavailable' ? 'Live photo generation is temporarily unavailable.'
    : needsPhotoSignIn ? 'Sign in to use your free 2K photo.' : photoBalance.credits
    ? `Photo balance: ${photoBalance.credits} · Fixed 2K output.`
    : repeatPreview ? 'Free browser preview · Watermarked 2K output.'
      : photoBalance.freeAvailable ? 'Your first 2K photo is free. · Fixed 2K output.' : noPhotoCredit;
  const balance = $('#balance-line');
  if (balance) balance.textContent = needsPhotoSignIn ? 'Sign in to start a live generation.' : photoBalance.credits
    ? `You have ${photoBalance.credits} photo ${photoBalance.credits === 1 ? 'credit' : 'credits'}. Upload a photo to get started.`
    : repeatPreview ? 'Add a photo to create a free watermarked preview.'
      : photoBalance.freeAvailable ? 'Your first photo is free. Upload a photo to get started.' : noPhotoCredit;
  const photoPreviewAnswer = $('#photo-preview-answer');
  if (photoPreviewAnswer) photoPreviewAnswer.textContent = repeatPreview
    ? 'Yes. You can create more free watermarked previews in the browser demo.'
    : 'Yes, the first image includes a small watermark.' + (photoCheckoutUnavailable ? '' : ' Photo packs add credits for watermark-free images.');
  const video = $('#video-status');
  if (video) video.textContent = current.modes.video === 'demo'
    ? 'Local demo preview is available. Live videos use video credits.'
    : `Vertical Santa greeting · Video balance: ${current.videoCredits ?? 0}`;
  updateGenerateLabel();
}

function setSession(value) {
  if (!value) return;
  session = value;
  syncSession();
}

function collectSettings() {
  const video = tool.kind === 'video';
  if (!video) {
    if (!files.length) throw new Error('Choose at least one photo to get started.');
    const description = $('#details').value.trim();
    return { kind: imageKind(), ratio: getRatio(), description, fields: {}, template: selected };
  }
  const names = $('#video-name').value.split(',').map(name => name.trim());
  if (names.length > 2 || names.some(name => !name || name.length > 20)) {
    $('#video-name').focus();
    throw new Error('Enter one or two names, up to 20 characters each.');
  }
  const message = $('#video-wish').value.trim();
  return {
    kind: 'video', ratio: '9:16', description: message, template: { id: 'santa-video', name: 'Santa video' },
    fields: { name: names.join(' & '), names, message, quality: getQuality() },
  };
}

async function submitReviewedPhoto(submission) {
  const data = await api('generate', submission, AbortSignal.timeout(125_000));
  reviewSubmissions.delete(submission.tool);
  return data;
}

async function reviewedPhotoStatus(kind) {
  const job = reviewJobs.get(kind);
  try {
    const data = await api('generate/' + job.requestId, undefined, AbortSignal.timeout(45_000));
    reviewSubmissions.delete(kind);
    return data;
  } catch (error) {
    if (error.code === 'generation_not_found') {
      const submission = reviewSubmissions.get(kind);
      if (submission) return submitReviewedPhoto(submission);
      if (Date.now() - job.startedAt < 30_000) {
        throw Object.assign(new Error('Your request may still be arriving. Check its status again in a moment.'), { code: 'generation_in_progress' });
      }
      throw Object.assign(new Error('This generation could not be found. Select your photos to start again.'), { code: error.code });
    }
    throw error;
  }
}

async function waitForReviewedPhoto(kind, data) {
  if (!data.pending || reviewMessages.has(data.reviewStage)) return data;
  const job = reviewJobs.get(kind);
  if (job.reviewStage) rememberReviewJob(kind, { ...job, reviewStage: null });
  announce('Your photo is being generated. You can return here to check its status.');
  const deadline = Date.now() + 120_000;
  let delay = Math.max(1500, Math.min(10_000, Number(data.retryAfterMs) || 2500));
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, delay));
    try {
      data = await reviewedPhotoStatus(kind);
      if (!data.pending || reviewMessages.has(data.reviewStage)) return data;
      delay = Math.max(1500, Math.min(10_000, Number(data.retryAfterMs) || 2500));
    } catch (error) {
      if (error.code && !retryableRequestCodes.has(error.code)) throw error;
      delay = Math.min(10_000, delay * 2);
    }
  }
  throw Object.assign(new Error('Your generation is still running. Check its status again in a moment.'), { code: 'kie_still_running' });
}

async function reviewedPhotoPreview(kind, resultUrl, watermarked) {
  try {
    const response = await fetch(resultUrl, { signal: AbortSignal.timeout(25_000) });
    if (!response.ok) throw new Error('Image unavailable.');
    const image = await response.blob();
    if (!validMime.has(image.type)) throw new Error('Unsupported image type.');
    if (watermarked) return { blob: await watermarkImage(image), filename: `santa-studio-${kind}.png` };
    const decoded = await createImageBitmap(image);
    decoded.close();
    return { blob: image };
  } catch {
    throw Object.assign(new Error('Your photo was generated, but the preview could not load. Check generation status to try opening it again.'),
      { code: 'kie_preview_unavailable' });
  }
}

async function generate(event) {
  event.preventDefault();
  if (busy) return;
  $('#inline-actions').replaceChildren();
  announce();
  const pendingJob = currentReviewJob();
  const startSaved = canStartSavedGeneration(pendingJob) && event.submitter?.hasAttribute('data-start-saved-generation');
  let reviewedGeneration = Boolean(pendingJob);
  let showPhotoPacks = false;
  if (pendingJob && pendingJob.templateId !== selected.id) {
    selected = styleFor(tool, pendingJob.templateId);
    clearResult();
    renderSelection();
    syncSession();
  }
  let settings;
  try {
    settings = pendingJob
      ? { kind: imageKind(), ratio: pendingJob.ratio, template: selected, fields: {} }
      : collectSettings();
  } catch (error) {
    announce(error.message, 'error');
    return;
  }
  const simulate = $('#simulate-failure')?.checked ?? false;
  if (simulate) $('#simulate-failure').checked = false;
  if (simulate) activeRequestId = undefined;
  setBusy(true);
  try {
    if (!session) setSession(await api('session'));
    let data;
    let result;
    if (pendingJob) {
      if (startSaved) {
        const permission = $('#confirm-rights');
        if (!permission?.checked) {
          permission?.focus();
          throw new Error('Confirm that you have permission to use the saved photos.');
        }
        data = await api('generate/' + pendingJob.requestId + '/resume', { confirmedRights: true }, AbortSignal.timeout(125_000));
      } else {
        data = await reviewedPhotoStatus(settings.kind);
      }
      data = await waitForReviewedPhoto(settings.kind, data);
    } else {
      const mode = generationMode(settings.kind);
      if (mode === 'unavailable') throw new Error('Live photo generation is temporarily unavailable.');
      reviewedGeneration = settings.kind !== 'video' && generationMode(settings.kind) === 'live'
        && (session.capabilities?.kieImages === true
          || reviewedModel(settings.kind, settings.template.id, session.models)?.mode === 'live');
      if (reviewedGeneration && !session.email) {
        throw Object.assign(new Error('Sign in with Google to start a live generation.'), { code: 'sign_in_required' });
      }
      const confirmedRights = $('#confirm-rights')?.checked === true;
      if (mode === 'live' && !confirmedRights) {
        $('#confirm-rights')?.focus();
        throw new Error('Confirm that you have permission to use the submitted material.');
      }
      const sources = files.map(item => item.file);
      const uploads = await generationPhotos(sources, mode, session.capabilities);
      const expectedWatermark = settings.kind === 'video'
        ? !(settings.fields.quality === '720p' ? session.videoHdCredits : session.videoCredits)
        : !session.credits;
      const canPreview = settings.kind === 'video' || session.credits > 0 || session.freeAvailable || canRepeatPhotoPreview(settings.kind);
      const demoKind = settings.kind === 'card' ? 'photo' : settings.kind;
      const demo = { kind: demoKind, files: sources, ratio: settings.ratio, watermark: expectedWatermark,
        template: settings.template, details: settings.description, fields: settings.fields };
      if (mode === 'demo' && !simulate && canPreview) result = await renderDemo(demo);

      const requestId = reviewedGeneration ? crypto.randomUUID() : activeRequestId ??= crypto.randomUUID();
      const submission = { requestId, tool: settings.kind, template: settings.template.id, ratio: settings.ratio,
        description: settings.description, ...uploads, options: settings.fields, confirmedRights, simulateFailure: simulate };
      if (reviewedGeneration) {
        rememberReviewJob(settings.kind, {
          requestId, templateId: settings.template.id, ratio: settings.ratio, startedAt: Date.now(),
        }, submission);
        data = await waitForReviewedPhoto(settings.kind, await submitReviewedPhoto(submission));
      } else {
        data = await api('generate', submission);
      }
      if (reviewedGeneration && data.demo) {
        throw Object.assign(new Error('The live service returned a browser preview. Refresh and try again.'), { code: 'live_generation_expected' });
      }
      if (data.demo && (!result || data.watermarked !== expectedWatermark)) {
        result = await renderDemo({ ...demo, watermark: data.watermarked });
      }
    }
    setSession(data.session);
    if (reviewedGeneration && data.pending) {
      clearResult();
      showTemplate();
      rememberReviewJob(settings.kind, { ...reviewJobs.get(settings.kind), reviewStage: data.reviewStage });
      showReviewStatus();
      return;
    }
    if (reviewedGeneration) {
      if (ratios.includes(data.ratio)) settings.ratio = data.ratio;
      if (data.templateId) settings.template = styleFor(tool, data.templateId);
      result = await reviewedPhotoPreview(settings.kind, data.resultUrl, data.watermarked);
    }
    clearResult();
    if (result?.blob) resultObjectURL = URL.createObjectURL(result.blob);
    activeResult = {
      ...data, url: resultObjectURL || data.resultUrl,
      downloadUrl: reviewedGeneration && !data.watermarked ? data.downloadUrl : resultObjectURL || data.downloadUrl,
      filename: result?.filename ?? `santa-studio-${settings.kind}${settings.kind === 'video' ? '.mp4' : '.png'}`,
      blob: result?.blob, settings,
    };
    showResult();
    if (reviewedGeneration) rememberReviewJob(settings.kind, null);
    activeRequestId = undefined;
    announce(data.demo ? 'Your browser preview is ready.' : 'Your result is ready.', 'success');
    if (matchMedia('(max-width: 760px)').matches) $('#result').scrollIntoView({ block: 'start', behavior: 'smooth' });
  } catch (error) {
    if (error.session) setSession(error.session);
    if (error.code && !retryableRequestCodes.has(error.code)) activeRequestId = undefined;
    if (reviewedGeneration && error.code && !retryableRequestCodes.has(error.code) && !resumableReviewCodes.has(error.code)
      && !(pendingJob && error.code === 'sign_in_required')) {
      rememberReviewJob(settings.kind, null);
    }
    const checkoutBlocked = error.code === 'insufficient_credits' && checkoutUnavailable(settings.kind);
    const message = checkoutBlocked
      ? 'You have no generation credits left. Checkout is currently unavailable.'
      : error.message || 'Something went wrong. Please try again.';
    const uncertainJob = error.code === 'kie_submission_unknown' && currentReviewJob();
    announce(uncertainJob ? `${message} Include request ID ${uncertainJob.requestId} when contacting support.` : message, 'error');
    if (error.code === 'insufficient_credits' && settings.kind !== 'video' && generationMode(settings.kind) === 'live') {
      showPhotoPacks = true;
      return;
    }
    if (['account_restricted', 'content_blocked', 'moderation_review', 'content_removed', 'result_removed', 'kie_submission_unknown'].includes(error.code)) {
      const link = document.createElement('a');
      link.className = 'button secondary retry-button';
      link.href = error.code === 'kie_submission_unknown' ? '/support' : '/support?topic=appeal';
      link.textContent = error.code === 'kie_submission_unknown' ? 'Contact support' : 'Contact support or appeal';
      $('#inline-actions').append(link);
      return;
    }
    if (checkoutBlocked) return;
    if (error.code === 'sign_in_required') {
      const link = document.createElement('a');
      link.className = 'button secondary retry-button';
      link.href = signInLink();
      link.textContent = 'Sign in';
      $('#inline-actions').append(link);
      return;
    }
    const button = document.createElement('button');
    button.className = 'button secondary retry-button';
    button.type = 'button';
    if (error.code === 'insufficient_credits') {
      button.dataset.buy = settings.kind === 'video' ? (getQuality() === '720p' ? 'video-hd' : 'video') : 'photo-3';
      button.textContent = 'Choose a pack';
    } else {
      button.dataset.retry = '';
      button.textContent = currentReviewJob() ? 'Check generation status' : 'Try again';
    }
    $('#inline-actions').append(button);
  } finally {
    setBusy(false);
    if (showPhotoPacks) openPhotoCreditsDialog(event.submitter ?? $('#generate'));
  }
}

function showResult() {
  const { url, settings, kind, demo, downloadUrl, filename, model, resultRef } = activeResult;
  const media = $('#preview-media');
  media.style.setProperty('--ratio', settings.ratio.replace(':', '/'));
  const output = document.createElement(kind === 'video' ? 'video' : 'img');
  output.src = url;
  if (kind === 'video') {
    output.controls = true;
    output.playsInline = true;
  } else {
    output.alt = 'Your generated Christmas photo';
  }
  media.replaceChildren(output);
  $('#preview-eyebrow').textContent = demo
    ? (kind === 'video' ? 'Your result · Local demo' : 'Browser preview · Local effects')
    : `AI-generated · ${modelDescription(model, 'live', kind)}`;
  $('#preview-name').textContent = kind === 'video' ? 'Your Santa greeting' : settings.template.name;
  const download = $('#download');
  download.href = downloadUrl ?? url;
  const downloadResource = new URL(download.href);
  if (downloadResource.origin === location.origin && downloadResource.pathname.startsWith('/api/generation-media/') &&
    downloadResource.searchParams.has('download')) download.removeAttribute('download');
  else download.download = filename;
  if (!demo && downloadResource.origin !== location.origin) download.target = '_blank';
  else download.removeAttribute('target');
  const reportLink = $('#report-result');
  const reportQuery = new URLSearchParams({ topic: 'report' });
  if (resultRef) reportQuery.set('result', resultRef);
  reportLink.href = '/support?' + reportQuery;
  $('#result-actions').hidden = false;
  if (settings.kind === 'card') {
    $('#card-editor').hidden = false;
    void updateCard();
  }
}

async function updateCard(save = false) {
  if (activeResult?.settings.kind !== 'card') return;
  const job = ++cardJob;
  const previous = activeResult;
  const output = $('#card-art');
  output.dataset.status = 'loading';
  try {
    const photo = previous.blob ?? await fetch(previous.url).then(response => {
      if (!response.ok) throw new Error('The image provider did not allow the card image to be read.');
      return response.blob();
    });
    const template = $('#card-design').value;
    const greeting = $('#card-greeting').value;
    const signature = $('#card-signature').value;
    const card = await renderDemo({
      kind: 'card', files: [new File([photo], previous.filename, { type: photo.type })],
      ratio: '5:7', watermark: previous.watermarked, template, fields: { greeting, signature },
    });
    if (job !== cardJob) return;
    if (cardObjectURL) URL.revokeObjectURL(cardObjectURL);
    cardObjectURL = URL.createObjectURL(card.blob);
    const image = new Image();
    image.src = cardObjectURL;
    image.alt = 'Your printable Christmas card';
    output.replaceChildren(image);
    if (save) {
      const pdfURL = URL.createObjectURL(await cardPdf(card.blob));
      const link = document.createElement('a');
      link.href = pdfURL;
      link.download = 'santa-studio-christmas-card.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(pdfURL), 60000);
    }
  } catch (error) {
    if (job === cardJob) output.textContent = error.message;
  } finally {
    if (job === cardJob) delete output.dataset.status;
  }
}

function closeCheckout() {
  dialogLayer.replaceChildren();
}

function openPhotoCreditsDialog(trigger) {
  if ($('dialog[open]', dialogLayer)) return;
  dialogLayer.innerHTML = photoCreditsDialog();
  const dialog = $('#photo-credits-dialog', dialogLayer);
  dialog.addEventListener('close', () => {
    if (!dialog.isConnected) return;
    dialog.remove();
    trigger?.focus();
  }, { once: true });
  syncPricing();
  dialog.showModal();
}

function announceCheckout(message, status = '', placement = 'pricing') {
  const feedback = placement === 'credits' ? $('#photo-credits-feedback')
    : placement === 'pricing' ? $('#pricing-feedback') : null;
  if (placement === 'credits' && !feedback) return;
  if (!feedback) {
    announce(message, status);
    return;
  }
  feedback.textContent = message;
  feedback.dataset.status = status;
}

function checkoutRequestId(key) {
  let requestId = checkoutRequests.get(key);
  try { requestId ??= sessionStorage.getItem(key); } catch { /* Use memory when storage is unavailable. */ }
  if (!checkoutRequestPattern.test(requestId ?? '')) requestId = crypto.randomUUID();
  checkoutRequests.set(key, requestId);
  try { sessionStorage.setItem(key, requestId); } catch { /* The request still has an in-memory ID. */ }
  return requestId;
}

function forgetCheckoutRequest(key) {
  checkoutRequests.delete(key);
  try { sessionStorage.removeItem(key); } catch { /* Nothing else to clear. */ }
}

function checkoutDestination(value) {
  const url = new URL(value, location.origin);
  if (url.username || url.password || (url.protocol !== 'https:' && url.origin !== location.origin) ||
      (Array.isArray(session?.capabilities?.checkoutPacks) && !waffoCheckoutOrigins.has(url.origin))) {
    throw new Error('The checkout link is invalid. Please try again.');
  }
  return url.href;
}

async function checkout(pack, placement = 'editor') {
  if (openingCheckout) return;
  const dialog = placement === 'credits' ? $('#photo-credits-dialog', dialogLayer) : null;
  const returnTo = dialog ? '/' + slug + '?' + new URLSearchParams({ template: selected.id }) : '';
  const key = 'santa-studio:checkout:' + pack + (returnTo ? ':' + returnTo : '');
  openingCheckout = true;
  syncPricing();
  const grid = dialog ? '#photo-credits-grid' : placement === 'pricing' ? '#pricing-grid' : '';
  if (grid) {
    $$(grid + ' [data-plan-card]').forEach(card => card.classList.toggle('selected', card.dataset.planCard === pack));
  }
  try {
    await initialSession;
    if (dialog && !dialog.open) return;
    if (!checkoutPackAvailable(pack)) {
      announceCheckout('Checkout is currently unavailable for this pack.', 'error', placement);
      return;
    }
    if (session.modes?.auth === 'google' && session.modes?.checkout !== 'demo' && !session.email) {
      location.assign(checkoutSignInLink(pack));
      return;
    }
    const requestId = checkoutRequestId(key);
    announceCheckout('Opening checkout…', '', placement);
    const data = await api('checkout', { pack, requestId, ...(returnTo && { returnTo }) });
    if (dialog && !dialog.open) return;
    if (data.checkoutUrl) {
      const destination = checkoutDestination(data.checkoutUrl);
      forgetCheckoutRequest(key);
      location.assign(destination);
      return;
    }
    forgetCheckoutRequest(key);
    announceCheckout('', '', placement);
    if (!data.requiresConfirmation) return;
    const { pack: item } = data;
    const price = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(item.priceCents / 100);
    dialogLayer.innerHTML = `<dialog class="checkout-dialog" aria-labelledby="checkout-title">
      <button type="button" class="close-dialog" data-close aria-label="Close checkout">×</button>
      <p class="eyebrow">LOCAL DEMO</p><h2 id="checkout-title">Confirm your ${item.creditKind === 'image' ? 'photo pack' : 'video credit'}</h2>
      <p>${item.credits} credit${item.credits === 1 ? '' : 's'} · ${price}</p>
      <p>This test checkout adds credits to this browser session. No card is needed.</p>
      <div class="price-actions"><button type="button" class="button secondary" data-close>Cancel</button>
      <button type="button" class="button primary" data-confirm="${item.id}">Confirm demo purchase</button></div>
      <p class="feedback" id="checkout-feedback" role="status"></p>
    </dialog>`;
    const confirmation = $('dialog', dialogLayer);
    confirmation.addEventListener('close', closeCheckout, { once: true });
    confirmation.addEventListener('cancel', closeCheckout, { once: true });
    confirmation.dataset.requestId = crypto.randomUUID();
    confirmation.dataset.checkoutPlacement = placement === 'credits' ? 'editor' : placement;
    confirmation.showModal();
  } catch (error) {
    if (error.code === 'checkout_request_conflict') forgetCheckoutRequest(key);
    if (dialog && !dialog.open) return;
    if (error.code === 'sign_in_required') {
      location.assign(checkoutSignInLink(pack));
      return;
    }
    announceCheckout(error.message, 'error', placement);
  } finally {
    openingCheckout = false;
    syncPricing();
  }
}

async function refreshCheckout() {
  const outcome = query.get('checkout');
  const placement = tool ? 'editor' : 'pricing';
  if (outcome === 'cancelled') {
    announceCheckout('Checkout was cancelled. You can start again whenever you’re ready.', '', placement);
    return;
  }
  const orderId = query.get('order');
  if (outcome !== 'returned' || !checkoutRequestPattern.test(orderId ?? '')) return;
  if (tool) $('.studio')?.scrollIntoView({ block: 'start' });
  announceCheckout('Checking payment confirmation…', '', placement);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      const order = await api('checkout/' + orderId);
      setSession(order.session);
      if (order.status === 'paid') {
        const isTest = order.test === true || session?.modes?.checkout === 'test';
        announceCheckout(isTest ? 'Test payment confirmed. Your test credits are ready.' : 'Payment confirmed. Your credits are ready.', 'success', placement);
        return;
      }
      if (order.status === 'expired' || order.status === 'cancelled') {
        announceCheckout(order.status === 'expired' ? 'Checkout expired. Select a pack to start a new checkout.'
          : 'Checkout was cancelled. You can start again whenever you’re ready.', '', placement);
        return;
      }
    } catch (error) {
      if (error.code === 'not_found' || error.code === 'sign_in_required') {
        announceCheckout('Open this page with the same account or browser that started the checkout.', 'error', placement);
        return;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  announceCheckout('Payment confirmation is pending. Reload this page to check again.', '', placement);
}

async function confirmCheckout(button) {
  button.disabled = true;
  try {
    const dialog = button.closest('dialog');
    const data = await api('checkout', { pack: button.dataset.confirm, confirm: true, requestId: dialog.dataset.requestId });
    setSession(data.session);
    closeCheckout();
    announceCheckout('Demo purchase complete. Your credits are ready.', 'success', dialog.dataset.checkoutPlacement);
    $('#inline-actions')?.replaceChildren();
  } catch (error) {
    $('#checkout-feedback').textContent = error.message;
    button.disabled = false;
  }
}

async function authenticate(event) {
  event.preventDefault();
  const form = event.target;
  const button = $('button[type=submit]', form);
  if (button) button.disabled = true;
  try {
    const values = new FormData(form);
    if (!loginChallenge) {
      loginChallenge = await api('login/start', { email: values.get('email') });
      render();
      $('#login-code')?.focus();
      return;
    }
    setSession(await api('login', { email: loginChallenge.email, code: values.get('code') }));
    loginChallenge = null;
    render();
  } catch (error) {
    announce(error.message, 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

function signInReturnTo() {
  const target = query.get('returnTo');
  if (!target?.startsWith('/') || target.startsWith('//') || target.includes('\\')) return '/login';
  const url = new URL(target, location.origin);
  const path = url.pathname.replace(/^\/|\/$/g, '');
  if (url.origin !== location.origin || (!getTool(path) && path !== 'pricing' && path !== familyReviewSlug)) return '/login';
  const pack = url.searchParams.get('pack');
  if (path === 'pricing' && isPhotoPack(pack)) return '/pricing?pack=' + pack;
  const template = url.searchParams.get('template');
  const search = template && /^[a-z0-9-]{1,100}$/.test(template) ? '?template=' + template : '';
  return '/' + path + search;
}

async function authenticateWithGoogle(event) {
  event.preventDefault();
  const button = $('button[type=submit]', event.target);
  if (button.disabled) return;
  button.disabled = true;
  announce('Opening Google sign-in…');
  try {
    const { authorizationUrl } = await api('auth/google/start', { returnTo: signInReturnTo() });
    const url = new URL(authorizationUrl);
    if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth' ||
      url.username || url.password || url.hash) {
      throw new Error('Google sign-in could not be opened. Please try again.');
    }
    location.assign(url.href);
  } catch (error) {
    announce(error.message || 'Google sign-in could not be opened. Please try again.', 'error');
    button.disabled = false;
  }
}

function updateBackTop() {
  const button = $('#back-top');
  if (button) button.hidden = false;
}

app.addEventListener('click', async event => {
  const button = event.target.closest('button, a[data-resume-template]');
  if (!event.target.closest('.nav-tools')) $('.nav-tools')?.removeAttribute('open');
  if (!button) return;
  const data = button.dataset;
  const resumeLink = data.resumeTemplate !== undefined;
  if (resumeLink) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy) return;
    history.replaceState(null, '', button.href);
  }
  if (data.tab) selectGroup(data.tab);
  if (data.style && !busy) {
    selected = styleFor(tool, data.style);
    activeRequestId = undefined;
    while (files.length > photoLimit()) URL.revokeObjectURL(files.pop().url);
    clearResult();
    renderSelection();
    syncSession();
    announce();
    showReviewStatus();
    if (resumeLink) $('#generate').focus();
  }
  if (data.remove !== undefined && !busy) {
    const [removed] = files.splice(Number(data.remove), 1);
    if (removed) URL.revokeObjectURL(removed.url);
    activeRequestId = undefined;
    showFiles();
  }
  if (data.buy) void checkout(data.buy === 'video' && getQuality() === '720p' ? 'video-hd' : data.buy,
    button.closest('#pricing') ? 'pricing' : 'editor');
  if (data.logout !== undefined) {
    try {
      setSession(await api('logout', {}));
      for (const kind of reviewJobKinds) {
        rememberReviewJob(kind, null);
        try {
          localStorage.removeItem(reviewStorageKey(kind));
        } catch {
          // The browser may not allow persistent storage.
        }
      }
      render();
    } catch (error) {
      announce(error.message, 'error');
    }
  }
  if (data.changeEmail !== undefined) {
    loginChallenge = null;
    render();
    $('#login-email')?.focus();
  }
  if (data.resendCode !== undefined && loginChallenge) {
    button.disabled = true;
    try {
      loginChallenge = await api('login/start', { email: loginChallenge.email });
      render();
      $('#login-code')?.focus();
    } catch (error) {
      announce(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }
  if (data.retry !== undefined && !busy) $('.studio').requestSubmit();
  if (button.id === 'new-result' && !busy) {
    activeRequestId = undefined;
    clearResult();
    showTemplate();
    announce();
    $('.studio').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  if (button.id === 'save-card') void updateCard(true);
  if (button.id === 'back-top') window.scrollTo({ top: 0, behavior: 'smooth' });
});

dialogLayer.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button?.hasAttribute('data-close')) button.closest('dialog')?.close();
  if (button?.dataset.buy) void checkout(button.dataset.buy, 'credits');
  if (button?.dataset.confirm) void confirmCheckout(button);
});

app.addEventListener('submit', event => {
  if (event.target.id === 'login-form') void authenticate(event);
  if (event.target.id === 'google-sign-in') void authenticateWithGoogle(event);
  if (event.target.matches('.studio')) void generate(event);
});

app.addEventListener('change', event => {
  const input = event.target;
  if (input.id === 'photo-input') {
    if (!busy) addFiles(input.files);
    input.value = '';
  }
  if (input.name === 'ratio' && !busy) {
    activeRequestId = undefined;
    const label = $('#settings-label');
    if (label) label.textContent = `Advanced image settings · ${getRatio()} · 2K`;
    clearResult();
    showTemplate();
  }
  if (input.name === 'quality' && !busy) activeRequestId = undefined;
  if (input.id === 'card-design') void updateCard();
});

let cardTimer;
app.addEventListener('input', event => {
  const input = event.target;
  if (!busy && ['video-name', 'video-wish', 'details'].includes(input.id)) activeRequestId = undefined;
  if (input.id === 'details') $('#details-count').textContent = `${input.value.length}/300`;
  if (input.id === 'video-wish') $('#wish-count').textContent = `${input.value.length}/45`;
  if (input.id === 'card-greeting' || input.id === 'card-signature') {
    clearTimeout(cardTimer);
    cardTimer = setTimeout(() => void updateCard(), 250);
  }
});

for (const type of ['dragover', 'dragleave', 'drop']) {
  app.addEventListener(type, event => {
    const target = event.target.closest('#drop-zone');
    if (!target) return;
    event.preventDefault();
    target.classList.toggle('dragging', type === 'dragover');
    if (type === 'drop' && !busy) addFiles(event.dataTransfer.files);
  });
}

window.addEventListener('scroll', updateBackTop, { passive: true });
render();
const initialSession = slug === 'models' ? api('models').catch(() => api('session')).then(value => {
  showModelInformation(value.models, value.modes);
}).catch(() => showModelInformation()) : api('session').then(value => {
  setSession(value);
  if (slug === 'login' || slug === familyReviewSlug) render();
  else if (!busy) showReviewStatus();
  const pack = query.get('pack');
  if (slug === 'pricing' && session?.email && isPhotoPack(pack) && checkoutPackAvailable(pack)) {
    announceCheckout('You’re signed in. Select Buy to open checkout for your chosen pack.');
  }
  void refreshCheckout();
}).catch(() => {
  if ($('#pricing-unavailable')) $('#pricing-unavailable').textContent = 'Checkout availability could not be loaded. Reload to try again.';
  announce('The local service is unavailable. Reload to try again.', 'error');
});
if (slug === 'support') bindSupportForms(app, api, initialSession);
