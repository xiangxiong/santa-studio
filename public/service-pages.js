const topics = [
  ['support', 'General support'],
  ['billing', 'Billing and credits'],
  ['report', 'Report generated content'],
  ['appeal', 'Appeal a decision'],
];

const categories = [
  ['sexual', 'Sexual or NSFW content'],
  ['violence', 'Graphic violence or gore'],
  ['hate', 'Hate speech'],
  ['child-safety', 'Child safety'],
  ['impersonation', 'Deepfakes or impersonation'],
  ['intellectual-property', 'Copyright or trademark infringement'],
  ['other', 'Other policy concern'],
];

const resultPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export function modelDescription(model, mode, kind) {
  if (model?.mode === 'live' && model.name && model.provider) {
    const gateway = model.gateway ? ` via ${model.gateway}` : '';
    return `${model.name} by ${model.provider}${gateway}`;
  }
  if (model?.mode === 'unavailable') return 'Live generation is temporarily unavailable.';
  if (model?.mode === 'demo' || mode === 'demo') {
    return kind === 'video'
      ? 'Browser demo · Canvas and MediaRecorder · No external AI model'
      : 'Browser demo · Canvas · No external AI model';
  }
  return 'Current model information is unavailable.';
}

export function modelsPage() {
  return `<main class="support-shell">
    <article class="support-card">
      <h1>AI models and providers</h1>
      <p class="support-intro">See which provider and model power the image and video tools.</p>
      <section>
        <h2>Christmas family photos</h2>
        <p data-current-model="family" aria-live="polite">Checking the current family photo model…</p>
      </section>
      <section>
        <h2>Solo Portrait</h2>
        <p data-current-model="photo" aria-live="polite">Checking the current Solo Portrait model…</p>
        <p><a href="/?template=solo-portrait#studio">Open Solo Portrait</a></p>
      </section>
      <section>
        <h2>Other image tools</h2>
        <p data-current-model="image" aria-live="polite">Checking the current image model…</p>
        <p>Includes Christmas portraits, avatars, sweaters, greeting cards, and adding the fictional Santa character.</p>
      </section>
      <section>
        <h2>Video tools</h2>
        <p data-current-model="video" aria-live="polite">Checking the current video model…</p>
        <p>The Santa video tool creates a holiday greeting with the names and message you enter.</p>
      </section>
      <section>
        <h2>Content safety</h2>
        <p>Read how submissions and results are screened and how to report a concern.</p>
        <a href="/content-policy">Read the content safety policy</a>
      </section>
    </article>
  </main>`;
}

export function customerSupportPage(search = typeof location !== 'undefined' ? location.search : '') {
  const query = new URLSearchParams(search);
  const selected = topics.some(([key]) => key === query.get('topic')) ? query.get('topic') : 'support';
  const reference = resultPattern.test(query.get('result') ?? '') ? query.get('result').toLowerCase() : '';
  return `<main class="support-shell">
    <article class="support-card">
      <h1>Contact and support</h1>
      <p class="support-intro">Send us a question, report a result, or appeal a moderation decision. Save your private ticket link to see updates and replies.</p>
      <section>
        <h2>Submit a request</h2>
        <form id="support-request" class="support-form">
          <label for="support-topic">Topic</label>
          <select id="support-topic" name="topic">
            ${topics.map(([key, label]) => `<option value="${key}" ${key === selected ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
          <div id="support-category-field" ${selected === 'report' ? '' : 'hidden'}>
            <label for="support-category">Report category</label>
            <select id="support-category" name="category">
              ${categories.map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}
            </select>
          </div>
          <label for="support-message">How can we help?</label>
          <textarea id="support-message" name="message" rows="5" maxlength="2000" minlength="10" required aria-describedby="report-guidance"></textarea>
          <p class="minor" id="report-guidance">Describe the issue in words. Leave out photos, explicit material, passwords, and payment card numbers.</p>
          <label for="support-result">Result reference (optional)</label>
          <input id="support-result" name="resultRef" maxlength="36" value="${reference}" autocomplete="off">
          <label for="support-email">Contact email (optional)</label>
          <input id="support-email" name="email" type="email" maxlength="254" autocomplete="email">
          <p class="minor">We use your details to review the case and respond. <a href="/privacy">Privacy policy</a></p>
          <button class="button primary" type="submit">Submit request</button>
          <p id="support-feedback" class="feedback" role="status"></p>
        </form>
        <div id="support-receipt" class="support-receipt" hidden>
          <p>Your case reference is <strong id="support-receipt-number"></strong>.</p>
          <a id="support-receipt-link" href="/support#track-ticket">Open your private ticket link</a>
          <p class="minor">Keep this link private. It gives access to your case status and replies.</p>
        </div>
      </section>
      <section id="track-ticket">
        <h2>Check a ticket</h2>
        <form id="support-tracking" class="support-form">
          <label for="support-ticket">Case reference</label>
          <input id="support-ticket" name="ticket" maxlength="36" required autocomplete="off">
          <label for="support-token">Private access code</label>
          <input id="support-token" name="token" type="password" maxlength="64" required autocomplete="off">
          <button class="button secondary" type="submit">Check status</button>
          <p id="support-tracking-feedback" class="feedback" role="status"></p>
        </form>
        <p id="support-reply" class="support-reply" hidden></p>
      </section>
    </article>
  </main>`;
}

const ticketStates = { received: 'Received', in_review: 'Under review', resolved: 'Resolved' };

export function bindSupportForms(app, api, sessionReady) {
  const submit = app.querySelector('#support-request');
  const track = app.querySelector('#support-tracking');
  if (!submit || !track) return;

  function assignTrackingFields(ticket, token) {
    track.elements.ticket.value = ticket;
    track.elements.token.value = token;
  }

  async function handleForm(event, feedback, action) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button');
    const fields = Object.fromEntries(new FormData(form));
    button.disabled = true;
    feedback.textContent = '';
    feedback.dataset.status = '';
    try {
      await action(fields);
      feedback.dataset.status = 'success';
    } catch (error) {
      feedback.textContent = error.message || 'The request could not be completed. Try again.';
      feedback.dataset.status = 'error';
    } finally {
      button.disabled = false;
    }
  }

  const topic = submit.elements.topic;
  function updateCategoryVisibility() {
    const isReport = topic.value === 'report';
    submit.querySelector('#support-category-field').hidden = !isReport;
    submit.elements.category.disabled = !isReport;
  }
  topic.addEventListener('change', updateCategoryVisibility);
  updateCategoryVisibility();

  submit.addEventListener('submit', event => {
    const feedback = app.querySelector('#support-feedback');
    void handleForm(event, feedback, async fields => {
      await sessionReady;
      const { ticket, token } = await api('support', fields);
      const tracking = '/support#' + new URLSearchParams({ ticket, key: token });
      app.querySelector('#support-receipt-number').textContent = ticket;
      app.querySelector('#support-receipt-link').href = tracking;
      app.querySelector('#support-receipt').hidden = false;
      submit.elements.message.value = '';
      assignTrackingFields(ticket, token);
      feedback.textContent = 'Your request was received.';
    });
  });

  track.addEventListener('submit', event => {
    const feedback = app.querySelector('#support-tracking-feedback');
    const replyBox = app.querySelector('#support-reply');
    replyBox.hidden = true;
    replyBox.textContent = '';
    void handleForm(event, feedback, async fields => {
      const { status, reply } = await api('support/status', fields);
      feedback.textContent = ticketStates[status] ?? 'Status unavailable';
      if (reply) {
        replyBox.textContent = reply;
        replyBox.hidden = false;
      }
    });
  });

  function restorePrivateLink() {
    const fragment = new URLSearchParams(location.hash.slice(1));
    const ticket = fragment.get('ticket');
    const key = fragment.get('key');
    if (!ticket || !resultPattern.test(ticket) || !key) return;
    assignTrackingFields(ticket, key);
    track.closest('section').scrollIntoView();
    track.requestSubmit();
  }

  window.addEventListener('hashchange', restorePrivateLink);
  restorePrivateLink();
}
