import { renderDemo } from './media.js';
import { cardPdf } from './card-print.js';
import { artwork, escape, getTool, renderPage, sectionsFor, styleFor } from './views.js';

const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
const slug = location.pathname.replace(/^\/|\/$/g, '');
const query = new URLSearchParams(location.search);
const tool = getTool(slug);
const validMime = new Set(['image/jpeg', 'image/png', 'image/webp']);
const app = $('#app');
const dialogLayer = $('#dialog-layer');
let session = null;
let selected = tool ? styleFor(tool, query.get('template')) : null;
let files = [];
let activeResult = null;
let resultObjectURL = '';
let cardObjectURL = '';
let cardJob = 0;
let busy = false;
let activeRequestId;
let loginChallenge = null;
const defaultSession = { freeAvailable: true, credits: 0, videoCredits: 0, modes: {} };

async function api(path, data) {
  const options = data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
  const response = await fetch('/api/' + path, options);
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body.error || 'The request could not be completed.');
    error.code = body.code;
    error.session = body.session;
    throw error;
  }
  return body;
}

function render() {
  const pageTitle = tool?.title ?? ({
    login: 'Sign in', pricing: 'Pricing', privacy: 'Privacy policy', terms: 'Terms of service',
    refunds: 'Refund policy', dmca: 'Copyright', 'content-policy': 'Content policy',
  }[slug] ?? 'Page not found');
  document.title = pageTitle + ' | Santa Studio';
  app.innerHTML = renderPage(slug, tool, selected, session, loginChallenge);
  if (tool && tool.kind !== 'video') {
    renderSelection();
    const initialGroup = sectionsFor(tool).find(group => group.styles.some(style => style.id === selected.id));
    if (query.has('template') && initialGroup) selectGroup(initialGroup.name);
  }
  syncSession();
  const returned = query.get('checkout');
  if (returned === 'returned') announce('Checkout returned. Your balance updates after payment confirmation.');
  if (returned === 'cancelled') announce('Checkout was cancelled.');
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
  return session?.modes?.[tool?.kind === 'video' ? 'video' : 'image'] === 'demo';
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
  $('#preview-eyebrow').textContent = tool.kind === 'video' ? 'Santa video example' : 'Your preview';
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

function setBusy(state) {
  busy = state;
  const button = $('#generate');
  if (button) {
    button.disabled = state;
    button.textContent = state ? 'Creating your result…' : tool.cta;
  }
  $('.studio')?.setAttribute('aria-busy', String(state));
}

function syncSession() {
  const current = session ?? defaultSession;
  const account = $('.nav-sign-in');
  if (account) account.textContent = current.email ? 'Account' : 'Sign in';
  if (slug === 'login') return;
  const demo = $('#demo-tools');
  if (demo) demo.hidden = !isDemo();
  const credit = $('#available-credit');
  if (credit) credit.textContent = current.credits
    ? `Photo balance: ${current.credits} · Fixed 2K output.`
    : current.freeAvailable ? 'Your first 2K photo is free with no signup. · Fixed 2K output.'
      : 'Photo balance: 0. Choose a pack to continue.';
  const balance = $('#balance-line');
  if (balance) balance.textContent = current.credits
    ? `You have ${current.credits} photo ${current.credits === 1 ? 'credit' : 'credits'}. Upload a photo to get started.`
    : current.freeAvailable ? 'Your first photo is free. No signup required. Upload a photo to get started.'
      : 'The free photo has been used. Buy a pack for more watermark-free photos.';
  const video = $('#video-status');
  if (video) video.textContent = current.modes.video === 'demo'
    ? 'Local demo preview is available. Live videos use video credits.'
    : `Vertical Santa greeting · Video balance: ${current.videoCredits ?? 0}`;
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

async function generate(event) {
  event.preventDefault();
  if (busy) return;
  $('#inline-actions').replaceChildren();
  announce();
  let settings;
  try {
    settings = collectSettings();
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
    const mode = session.modes[settings.kind === 'video' ? 'video' : 'image'];
    const sources = files.map(item => item.file);
    const photos = await Promise.all(sources.map(readPhoto));
    const expectedWatermark = settings.kind === 'video'
      ? !(settings.fields.quality === '720p' ? session.videoHdCredits : session.videoCredits)
      : !session.credits;
    const canPreview = settings.kind === 'video' || session.credits > 0 || session.freeAvailable;
    const demoKind = settings.kind === 'card' ? 'photo' : settings.kind;
    const local = mode === 'demo' && !simulate && canPreview
      ? await renderDemo({ kind: demoKind, files: sources, ratio: settings.ratio, watermark: expectedWatermark,
        template: settings.template, details: settings.description, fields: settings.fields })
      : null;
    activeRequestId ??= crypto.randomUUID();
    const data = await api('generate', {
      requestId: activeRequestId, tool: settings.kind, template: settings.template.id, ratio: settings.ratio,
      description: settings.description, photos, options: settings.fields, simulateFailure: simulate,
    });
    setSession(data.session);
    let result = local;
    if (data.demo && (!result || data.watermarked !== expectedWatermark)) {
      result = await renderDemo({ kind: demoKind, files: sources, ratio: settings.ratio, watermark: data.watermarked,
        template: settings.template, details: settings.description, fields: settings.fields });
    }
    clearResult();
    if (data.demo) resultObjectURL = URL.createObjectURL(result.blob);
    activeResult = {
      ...data, url: data.demo ? resultObjectURL : data.resultUrl,
      filename: result?.filename ?? `santa-studio-${settings.kind}${settings.kind === 'video' ? '.mp4' : '.png'}`,
      blob: result?.blob, settings,
    };
    showResult();
    activeRequestId = undefined;
    announce(data.demo ? 'Your local demo result is ready.' : 'Your result is ready.', 'success');
    if (matchMedia('(max-width: 760px)').matches) $('#result').scrollIntoView({ block: 'start', behavior: 'smooth' });
  } catch (error) {
    if (error.session) setSession(error.session);
    if (error.code) activeRequestId = undefined;
    announce(error.message || 'Something went wrong. Please try again.', 'error');
    const button = document.createElement('button');
    button.className = 'button secondary retry-button';
    button.type = 'button';
    if (error.code === 'insufficient_credits') {
      button.dataset.buy = settings.kind === 'video' ? (getQuality() === '720p' ? 'video-hd' : 'video') : 'photo-3';
      button.textContent = 'Choose a pack';
    } else {
      button.dataset.retry = '';
      button.textContent = 'Try again';
    }
    $('#inline-actions').append(button);
  } finally {
    setBusy(false);
  }
}

function showResult() {
  const { url, settings, kind, demo, downloadUrl, filename } = activeResult;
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
  $('#preview-eyebrow').textContent = demo ? 'Your result · Local demo' : 'Your result';
  $('#preview-name').textContent = kind === 'video' ? 'Your Santa greeting' : settings.template.name;
  const download = $('#download');
  download.href = downloadUrl ?? url;
  download.download = filename;
  if (!demo) download.target = '_blank';
  else download.removeAttribute('target');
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

async function checkout(pack) {
  try {
    const data = await api('checkout', { pack, requestId: crypto.randomUUID() });
    if (data.checkoutUrl) {
      location.assign(data.checkoutUrl);
      return;
    }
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
    const dialog = $('dialog', dialogLayer);
    dialog.addEventListener('close', closeCheckout, { once: true });
    dialog.addEventListener('cancel', closeCheckout, { once: true });
    dialog.dataset.requestId = crypto.randomUUID();
    dialog.showModal();
  } catch (error) {
    announce(error.message, 'error');
  }
}

async function confirmCheckout(button) {
  button.disabled = true;
  try {
    const dialog = button.closest('dialog');
    const data = await api('checkout', { pack: button.dataset.confirm, confirm: true, requestId: dialog.dataset.requestId });
    setSession(data.session);
    closeCheckout();
    announce('Demo purchase complete. Your credits are ready.', 'success');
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

function updateBackTop() {
  const button = $('#back-top');
  if (button) button.hidden = false;
}

app.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!event.target.closest('.nav-tools')) $('.nav-tools')?.removeAttribute('open');
  if (!button) return;
  const data = button.dataset;
  if (data.tab) selectGroup(data.tab);
  if (data.style && !busy) {
    selected = styleFor(tool, data.style);
    activeRequestId = undefined;
    while (files.length > photoLimit()) URL.revokeObjectURL(files.pop().url);
    clearResult();
    renderSelection();
    announce();
  }
  if (data.remove !== undefined && !busy) {
    const [removed] = files.splice(Number(data.remove), 1);
    if (removed) URL.revokeObjectURL(removed.url);
    activeRequestId = undefined;
    showFiles();
  }
  if (data.plan) {
    $$('[data-plan]').forEach(plan => {
      const chosen = plan === button;
      plan.setAttribute('aria-pressed', String(chosen));
      plan.textContent = chosen ? 'Selected' : 'Select plan';
      plan.closest('[data-plan-card]').classList.toggle('selected', chosen);
    });
  }
  if (data.buy) void checkout(data.buy === 'video' && getQuality() === '720p' ? 'video-hd' : data.buy);
  if (data.logout !== undefined) {
    try {
      setSession(await api('logout', {}));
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
  if (button.id === 'new-result') {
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
  if (button?.hasAttribute('data-close')) closeCheckout();
  if (button?.dataset.confirm) void confirmCheckout(button);
});

app.addEventListener('submit', event => {
  if (event.target.id === 'login-form') void authenticate(event);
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
  if (input.name === 'quality') activeRequestId = undefined;
  if (input.id === 'card-design') void updateCard();
});

let cardTimer;
app.addEventListener('input', event => {
  const input = event.target;
  if (['video-name', 'video-wish', 'details'].includes(input.id)) activeRequestId = undefined;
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
api('session').then(value => {
  setSession(value);
  if (slug === 'login') render();
}).catch(() => announce('The local service is unavailable. Reload to try again.', 'error'));
