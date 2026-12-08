import { categories } from './catalog.js';

const reviewPath = 'admin/family-review';
const templateNames = new Map(categories.flatMap(({ styles }) => styles.map(({ id, name }) => [id, name])));
const jobIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const stageLabels = {
  input: 'Reference photo review',
  processing: 'Generation in progress',
  output: 'Generated photo review',
};
const decisionMessages = {
  processing: 'Reference photos approved. The generation task is processing.',
  approved: 'Result approved. The user can now open and download it.',
  rejected: 'Request rejected.',
};

export function adminReviewPage() {
  return `<main class="support-shell review-shell">
    <article class="support-card">
      <h1>Photo review</h1>
      <p>Review the reference photos before generation, then review the result before release.</p>
      <button class="button secondary" type="button" id="review-refresh">Refresh queue</button>
      <p id="review-feedback" class="feedback" role="status" aria-live="polite">Loading review queue…</p>
      <div id="review-jobs" class="review-jobs"></div>
    </article>
  </main>`;
}

function textElement(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function actionButton(text, color = 'secondary') {
  const button = textElement('button', text, 'button ' + color);
  button.type = 'button';
  return button;
}

function reviewImages(job, card) {
  const gallery = document.createElement('div');
  gallery.className = 'review-gallery';
  const progress = textElement('p', 'Loading review images…', 'minor');
  const pictures = [];
  const count = job.stage === 'output' ? 1 : Math.min(4, Math.max(0, Number(job.photoCount) || 0));
  for (let index = 0; index < count; index++) {
    const label = job.stage === 'output' ? 'Generated photo' : 'Reference photo ' + (index + 1);
    const link = document.createElement('a');
    const image = document.createElement('img');
    image.alt = label;
    image.loading = 'lazy';
    link.href = `/api/${reviewPath}/${job.jobId}/media/${job.stage}/${index}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.ariaLabel = 'Open ' + label.toLowerCase() + ' at full size';
    link.append(image);
    gallery.append(link);
    pictures.push({ image, path: link.href });
  }
  card.append(gallery, progress);
  return { pictures, progress };
}

function setImages(pictures, progress, approve, busy) {
  const update = () => {
    const available = pictures.length > 0 && pictures.every(({ image }) => image.complete && image.naturalWidth > 0);
    approve.disabled = busy() || !available;
    const failed = pictures.find(({ image }) => image.complete && image.naturalWidth === 0);
    progress.hidden = available;
    progress.textContent = !pictures.length || failed
      ? 'Review images are unavailable. Refresh the queue before approving.' : 'Loading review images…';
  };
  for (const { image, path } of pictures) {
    image.addEventListener('load', update);
    image.addEventListener('error', update);
    image.src = path;
  }
  update();
  return update;
}

export function bindAdminReview(app, api) {
  const refresh = app.querySelector('#review-refresh');
  const message = app.querySelector('#review-feedback');
  const list = app.querySelector('#review-jobs');
  if (!refresh || !message || !list) return;

  const drafts = new Map();
  let processing = [];
  let timer;
  let loading = false;
  let hiddenQueue = false;

  function notice(text, status = '') {
    message.textContent = text;
    message.dataset.status = status;
  }

  function scheduleAdvance() {
    clearTimeout(timer);
    if (!list.isConnected || hiddenQueue || !processing.length) return;
    timer = setTimeout(async () => {
      if (!list.isConnected || hiddenQueue) return;
      try {
        if (!document.hidden && !loading) {
          const results = await Promise.all(processing.map(jobId => api(`${reviewPath}/${jobId}/advance`, {})));
          if (results.some(result => result.status !== 'processing')) await loadQueue();
        }
      } catch (error) {
        if (accessLost(error)) return;
        await loadQueue();
      }
      scheduleAdvance();
    }, 8000);
  }

  function accessLost(error) {
    if (error.code !== 'review_forbidden' && error.code !== 'sign_in_required') return false;
    list.replaceChildren();
    hiddenQueue = true;
    clearTimeout(timer);
    notice(error.message, 'error');
    return true;
  }

  function renderJob(job) {
    const card = document.createElement('section');
    card.className = 'review-job';
    const heading = textElement('h2', stageLabels[job.stage]);
    const reference = textElement('p', 'Job ' + job.jobId, 'minor review-reference');
    card.append(heading);
    const template = templateNames.get(job.templateId);
    if (template) card.append(textElement('p', template));
    card.append(reference);
    if (job.stage === 'processing') {
      card.append(textElement('p', 'The generated photo will appear here when it is ready for review.'));
      return card;
    }

    const { pictures, progress } = reviewImages(job, card);
    const controls = document.createElement('div');
    controls.className = 'review-actions';
    const errorText = textElement('p', '', 'feedback');
    errorText.setAttribute('role', 'status');
    errorText.dataset.status = 'error';
    const label = textElement('label', 'Review note (optional)');
    const reason = document.createElement('textarea');
    reason.maxLength = 300;
    reason.rows = 2;
    reason.value = drafts.get(job.jobId) ?? '';
    reason.addEventListener('input', () => drafts.set(job.jobId, reason.value));
    label.append(reason);
    const approve = actionButton(job.stage === 'input' ? 'Approve reference photos' : 'Approve and release', 'primary');
    const reject = actionButton('Reject');
    controls.append(approve, reject);
    card.append(label, controls, errorText);
    let busy = false;
    const updateImages = setImages(pictures, progress, approve, () => busy);

    async function decide(decision) {
      busy = true;
      reject.disabled = true;
      reason.disabled = true;
      errorText.textContent = '';
      updateImages();
      try {
        const result = await api(`${reviewPath}/${job.jobId}/decision`, { stage: job.stage, decision, reason: reason.value.trim() });
        drafts.delete(job.jobId);
        await loadQueue(decisionMessages[result.status] ?? 'Review decision saved.');
      } catch (error) {
        if (!accessLost(error)) errorText.textContent = error.message || 'Unable to save this decision. Refresh and try again.';
      } finally {
        busy = false;
        reject.disabled = false;
        reason.disabled = false;
        updateImages();
      }
    }

    approve.addEventListener('click', () => void decide('approve'));
    reject.addEventListener('click', () => void decide('reject'));
    return card;
  }

  async function loadQueue(confirmation) {
    if (loading || !list.isConnected) return;
    loading = true;
    refresh.disabled = true;
    try {
      const { jobs } = await api(reviewPath);
      const validJobs = (Array.isArray(jobs) ? jobs : []).filter(job => job && jobIdPattern.test(job.jobId) && Object.hasOwn(stageLabels, job.stage));
      list.replaceChildren(...validJobs.map(renderJob));
      processing = validJobs.filter(job => job.stage === 'processing').map(job => job.jobId);
      hiddenQueue = false;
      if (confirmation) notice(confirmation, 'success');
      else notice(validJobs.length ? '' : 'No photos are waiting for review.');
    } catch (error) {
      if (!accessLost(error)) notice(error.message || 'Unable to load the review queue.', 'error');
    } finally {
      loading = false;
      refresh.disabled = false;
      scheduleAdvance();
    }
  }

  refresh.addEventListener('click', () => void loadQueue());
  void loadQueue();
}
