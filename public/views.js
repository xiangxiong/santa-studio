import { categories, tools } from './catalog.js';
import { loginPage, supportPage } from './support.js';
import { customerSupportPage, modelsPage } from './service-pages.js';
import { adminReviewPage } from './admin-review.js';

export const ratios = ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9'];
export const familyReviewSlug = 'admin/family-review';
const allStyles = [...new Map(categories.flatMap(group => group.styles).map(style => [style.id, style])).values()];
export const landing = {
  kind: 'home', title: 'AI Christmas Photo Generator', defaultRatio: '3:4', styles: allStyles, max: 1,
  cta: 'Create My Christmas Photo', hero: [0, 1],
  eyebrow: 'A little Christmas magic, made personal',
  description: 'Turn everyday photos into personalized Christmas memories. Bring family portraits together, create a festive profile picture, or add Santa to your own home scene. All from the photos you already have.',
  highlights: ['Made from photos you already have', 'No prompt writing · Private generation', 'First photo free'],
};
const artDimensions = {
  0: [553, 310], 1: [554, 310], 2: [553, 310], 3: [553, 309], 4: [554, 309], 5: [553, 309],
  6: [553, 310], 7: [554, 310], 8: [553, 310], 9: [479, 358], 10: [478, 358], 11: [479, 358],
  12: [479, 358], 13: [478, 358], 14: [479, 358], 15: [479, 358], 16: [478, 358], 17: [479, 358],
  18: [508, 508], 19: [508, 508], 20: [508, 508], 21: [508, 508], 22: [508, 508], 23: [508, 508],
};
function artAttrs(id) {
  const dims = artDimensions[id];
  return dims ? ` width="${dims[0]}" height="${dims[1]}"` : '';
}
const doorStyle = { id: 'doorbell-camera', name: 'Santa on Doorbell Camera', kind: 'doorbell', art: 15, limit: 1 };
export const toolLookup = Object.fromEntries(tools.map(tool => [tool.slug, tool]));
export const packs = [
  { id: 'photo-1', title: '1 Photo', qty: 1, price: '$1.99', tag: 'Single purchase' },
  { id: 'photo-3', title: '3 Photos', qty: 3, price: '$4.99', tag: 'Most popular' },
  { id: 'photo-12', title: '12 Photos', qty: 12, price: '$9.90', tag: 'Best value' },
];

export const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

export const artwork = id => `/assets/art-${id}.webp`;

export function getTool(slug) {
  if (!slug) return landing;
  return Object.hasOwn(toolLookup, slug) ? toolLookup[slug] : undefined;
}

export function sectionsFor(tool) {
  if (tool.kind === 'home') return categories;
  if (tool.kind === 'avatar') {
    return tool.categories.slice(1).map(name => ({
      name, styles: tool.styles.filter(style => style.kind === name),
    }));
  }
  if (tool.kind === 'family' || tool.kind === 'card') {
    return categories.slice(0, tool.kind === 'family' ? 4 : 5).map(group => ({
      name: group.name,
      styles: tool.styles.filter(style => group.styles.some(item => item.id === style.id)),
    })).filter(group => group.styles.length);
  }
  return tool.styles ? [{ name: 'Styles', styles: tool.styles }] : [];
}

export function styleFor(tool, id) {
  return tool.styles?.find(style => style.id === id) ?? tool.styles?.[0] ?? doorStyle;
}

function icon(type) {
  const lines = {
    upload: '<path d="M12 16V4m-5 5 5-5 5 5M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    arrow: '<path d="M12 20V4m-7 7 7-7 7 7"/>',
  };
  return `<svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${lines[type]}</svg>`;
}

function header(session) {
  return `<header class="site-header">
    <a class="brand" href="/"><img src="/assets/icon.svg" alt="Santa Studio logo" width="40" height="40">
   <span>Santa Studio<small>AI Christmas Photo Generator</small></span>
    </a>
    <nav aria-label="Main navigation">
      <a class="nav-wide" href="/#templates">Templates</a>
      ${tools.slice(0, 4).map(t => `<a class="nav-wide" href="/${t.slug}">${t.nav}</a>`).join('')}
      <details class="nav-tools"><summary>Tools <span aria-hidden="true">▾</span></summary><div class="tools-menu">
        ${tools.map(t => `<a href="/${t.slug}">${t.nav}</a>`).join('')}
      </div></details>
      <a class="nav-pricing" href="/#pricing">Pricing</a>
      <a class="nav-sign-in" href="/login">${session?.email ? 'Account' : 'Sign in'}</a>
    </nav>
  </header>`;
}

function footer() {
  return `<footer class="site-footer">
    <p><a href="/" class="brand"><img src="/assets/icon.svg" width="34" height="34" alt="">Santa Studio</a></p>
    <nav aria-label="Tools">${tools.map(t => `<a href="/${t.slug}">${t.nav}</a>`).join('')}</nav>
    <nav aria-label="Policies">
      <a href="/support">Contact support</a><a href="/support?topic=report">Report content</a><a href="/models">AI models</a>
      <a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/refunds">Refunds</a>
      <a href="/dmca">Copyright</a><a href="/content-policy">Content policy</a>
    </nav>
  </footer>`;
}

function pair(art, captions = ['Your original photo', 'Your Christmas portrait']) {
  return `<div class="hero-pair"><figure><img src="${artwork(art[0])}" alt="${escape(captions[0])}"${artAttrs(art[0])}><figcaption>${escape(captions[0])}</figcaption></figure>
    <span aria-hidden="true">→</span>
    <figure><img src="${artwork(art[1])}" alt="${escape(captions[1])}"${artAttrs(art[1])}><figcaption>${escape(captions[1])}</figcaption></figure></div>`;
}

function heading(step, label, meta = '', id = '') {
  return `<div class="studio-heading" ${id ? `id="${id}"` : ''}><span class="step">${step}</span><h2>${label}</h2><span class="heading-meta">${meta}</span></div>`;
}

function styleCard(style, selected) {
  return `<button class="style-card" type="button" data-style="${style.id}" aria-pressed="${style.id === selected}" aria-label="Choose ${escape(style.name)}">
    <img src="${artwork(style.art)}" alt="" loading="lazy"${artAttrs(style.art)}><span>${escape(style.name)}</span><i class="style-check" aria-hidden="true">✓</i>
  </button>`;
}

function stylePicker(tool, selected) {
  const sections = sectionsFor(tool);
  if (!sections.length) return '';
  const tabs = tool.kind === 'avatar' ? ['All', ...sections.map(group => group.name)] : sections.map(group => group.name);
  const first = tool.kind === 'avatar' ? 'All' : sections.find(group => group.styles.some(style => style.id === selected))?.name;
  const title = {
    family: 'Choose a family template', couple: 'Choose a Christmas couple scene', pet: 'Choose a Christmas pet scene',
    sweater: 'Choose an ugly Christmas sweater style', card: 'Choose a photo style for your Christmas card',
  }[tool.kind] || 'Choose a style';
  return `${heading(1, tool.kind === 'home' ? 'Choose your Christmas style' : title, `${tool.styles.length} styles`)}
    ${tool.kind !== 'home' ? `<p class="panel-note">${tool.note ?? 'Pick an example to see how this style looks.'}</p>` : ''}
    ${tabs.length > 1 ? `<div class="category-tabs" role="tablist" aria-label="Browse Christmas templates by category">
      ${tabs.map(name => `<button type="button" role="tab" data-tab="${name}" aria-selected="${name === first}">${name}</button>`).join('')}
      </div>` : ''}
    <div class="style-strip" id="style-strip" role="region" aria-label="Scroll through Christmas styles by category" tabindex="0">
      ${sections.map(group => `<section class="style-group" data-group="${group.name}">
        ${sections.length > 1 ? `<h3>${group.name}</h3>` : ''}
        <div class="style-grid">${group.styles.map(style => styleCard(style, selected)).join('')}</div></section>`).join('')}
    </div>
    <div class="selection-description"><span id="style-name"></span><p id="style-help"></p></div>`;
}

function upload(tool, step) {
  const title = {
    family: 'Upload family photos', couple: 'Upload your couple photos', card: 'Upload the portrait reference photos',
    pet: 'Upload one clear pet photo', santa: 'Upload your original photo', sweater: 'Upload one clear photo of yourself',
    doorbell: 'Upload a doorbell camera screenshot',
  }[tool.kind] || 'Upload your photos';
  return `${heading(step, title, '<span id="file-count">0/1 selected</span>', 'upload-step')}
    ${tool.kind !== 'home' ? `<p class="panel-note">${tool.note ?? 'Upload a JPG, PNG or WebP with a clear view of the people or pets in your photo.'}</p>` : ''}
    <p class="minor" id="file-rules">JPG/PNG/WebP · ≤10 MB each</p>
    <p class="minor" id="balance-line">Your first photo is free.</p>
    <div class="upload-tiles" id="upload-tiles"><div id="uploads" class="uploads"></div>
      <label class="upload-zone" id="drop-zone">${tool.kind === 'home' ? icon('upload') : '<b class="upload-plus" aria-hidden="true">+</b>'}
        <span>${tool.kind === 'home' ? 'Choose photos' : 'Add photo'}</span>
        ${tool.kind !== 'home' ? '<small>JPG, PNG, WEBP · 10 MB max each</small>' : ''}
        <input id="photo-input" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose source photos" multiple>
      </label>
    </div>
    <p class="privacy-note">${icon('lock')}<span>Use photos you have permission to submit, and get consent from everyone shown or their legal guardians. <a href="/content-policy">Content safety policy</a> · <a href="/privacy">Privacy</a></span></p>
    <details class="option-box optional-details">
      <summary>${tool.kind === 'santa' ? 'Optional placement details' : 'Optional photo details'}</summary>
      <label class="sr-only" for="details">Optional photo details</label>
      <textarea id="details" name="details" rows="3" maxlength="300" placeholder="Anything you would like the photo to include?"></textarea>
      <span class="minor char-count" id="details-count">0/300</span>
    </details>`;
}

function ratioPicker(tool) {
  return `<fieldset class="ratios"><legend>Aspect ratio</legend>
    ${(tool.fixedRatio ? [tool.fixedRatio] : ratios).map(ratio => `<label>
      <input type="radio" name="ratio" value="${ratio}" ${tool.defaultRatio === ratio ? 'checked' : ''}><span>${ratio}</span>
    </label>`).join('')}
  </fieldset>`;
}

function imageEditor(tool, style, search = '') {
  const showPicker = !!tool.styles && (tool.kind !== 'santa' || new URLSearchParams(search).has('template'));
  const step = showPicker ? 2 : 1;
  return `<form class="studio ${tool.kind === 'home' ? 'home-studio' : `tool-studio image-tool ${showPicker ? 'with-picker' : 'without-picker'}`}" id="${tool.kind === 'home' ? 'studio' : 'tool-studio'}" novalidate>
    <div class="studio-controls">
      ${showPicker ? `<div class="style-panel">${stylePicker(tool, style.id)}</div>` : ''}
      <div class="action-panel">${upload(tool, step)}
      ${heading(step + 1, tool.kind === 'home' ? 'Create your Christmas photo' : 'Create your photo', '2K quality by default')}
      <details class="option-box settings" id="settings"><summary id="settings-label">Advanced image settings · ${tool.defaultRatio} · 2K</summary>${ratioPicker(tool)}</details>
      <p class="minor" id="available-credit">Your first 2K photo is free. · Fixed 2K output.</p>
      <p class="free-note"><strong id="free-note-label">FREE START:</strong> <span id="free-note-detail">Your first photo includes a small watermark. Photo packs unlock more watermark-free portraits.</span></p>
      <p class="model-notice"><strong>Image model</strong> <span data-current-model="image" aria-live="polite">Checking the current image model…</span> <a href="/models">Model details</a></p>
      <p class="model-notice" id="local-preview-note" hidden>The browser preview adds simple seasonal effects to your uploaded photo.</p>
      <p class="model-notice" id="family-review-note" hidden>A reviewer checks your source photos before generation and the finished photo before download.</p>
      <label class="model-rights" id="model-rights" hidden><input type="checkbox" id="confirm-rights"> Everyone shown, or their legal guardians, has given permission to use these photos. I agree to the <a href="/content-policy">content safety policy</a>.</label>
      <button type="submit" class="generate-button" id="generate">${tool.cta}</button>
      <div class="feedback" id="feedback" role="status" aria-live="polite"></div>
      <div class="pending-review-links" id="pending-review-links" hidden></div>
      <div id="inline-actions"></div>
      <div id="demo-tools" class="demo-tools" hidden><label><input type="checkbox" id="simulate-failure"> Simulate one failure</label><span>Local demo · Image effects run in this browser</span></div>
      </div>
    </div>
    ${preview(tool, style)}
  </form>`;
}

function preview(tool, style) {
  return `<aside class="studio-preview" id="result" aria-label="Result preview">
    <div class="preview-header"><p id="preview-eyebrow">${tool.kind === 'video' ? 'Santa video example' : 'Template example'}</p><h2 id="preview-name">${tool.kind === 'video' ? 'A message from Santa' : escape(style.name)}</h2></div>
    <div id="preview-media" class="preview-media ${tool.kind === 'avatar' ? 'circle-preview' : ''}" style="--ratio:${tool.defaultRatio.replace(':', '/')}">
      <img src="${artwork(tool.kind === 'video' ? 11 : style.art)}" alt="${tool.kind === 'video' ? 'Santa in a Christmas workshop' : escape(style.name)}"${artAttrs(tool.kind === 'video' ? 11 : style.art)}>
    </div>
    <div id="result-actions" class="result-actions" hidden>
      <a id="download" class="button secondary" download>Download ${tool.kind === 'video' ? 'video' : 'photo'}</a>
      <button type="button" class="link-button" id="new-result">Make another</button>
      <a id="report-result" class="link-button" href="/support?topic=report">Report this result</a>
    </div>
    ${tool.kind === 'card' ? cardEditor() : ''}
  </aside>`;
}

function cardEditor() {
  return `<section class="card-editor" id="card-editor" hidden>
    <h2>Design your Christmas card</h2>
    <label>Card design<select id="card-design"><option>Classic Evergreen</option><option>Christmas Crimson</option><option>Winter White</option></select></label>
    <label>Greeting<input id="card-greeting" maxlength="70" value="Merry Christmas!"></label>
    <label>Signature<input id="card-signature" maxlength="45" value="With love"></label>
    <div id="card-art" class="card-art" aria-live="polite"></div>
    <div class="result-actions"><button type="button" class="button secondary" id="save-card">Save 5 × 7 PDF</button></div>
  </section>`;
}

function videoEditor(tool) {
  return `<form class="studio tool-studio video-studio" id="tool-studio" novalidate>
    <div class="studio-controls">
      ${heading(1, 'Personalize Santa’s message')}
      <label class="form-field">Child’s name(s)<input id="video-name" name="name" maxlength="42" placeholder="Emma, Noah"></label>
      <p class="minor">One or two names, separated by a comma. 20 characters per name.</p>
      <label class="form-field">Christmas wish<textarea id="video-wish" name="wish" rows="2" maxlength="45" placeholder="A short Christmas wish"></textarea></label>
      <p class="minor char-count" id="wish-count">0/45</p>
      ${heading(2, 'Choose video quality', '9:16 · English')}
      <div class="video-prices">
        <label><input type="radio" name="quality" value="480p" checked><span><b>480p Standard</b><strong data-video-checkout-only>$4.99</strong></span></label>
        <label><input type="radio" name="quality" value="720p"><span><b>720p HD</b><strong data-video-checkout-only>$9.99</strong></span></label>
      </div>
      <p class="minor" id="video-status">Vertical Santa greeting · Purchased separately</p>
      <p class="model-notice"><strong>Video model</strong> <span data-current-model="video">Checking the current video model…</span> <a href="/models">Model details</a></p>
      <label class="model-rights" id="model-rights" hidden><input type="checkbox" id="confirm-rights"> I have permission to use the names and information in this request. I agree to the <a href="/content-policy">content safety policy</a>.</label>
      <button type="submit" class="generate-button" id="generate">${tool.cta}</button>
      <button type="button" class="link-button buy-video" data-buy="video" data-video-checkout-only>Buy a video credit</button>
      <div class="feedback" id="feedback" role="status" aria-live="polite"></div>
      <div id="inline-actions"></div>
      <div id="demo-tools" class="demo-tools" hidden><label><input type="checkbox" id="simulate-failure"> Simulate one failure</label><span>Local demo · Personalized silent animation</span></div>
    </div>
    ${preview(tool, { id: 'santa-video', name: 'Santa greeting', art: 11 })}
  </form>`;
}

function heroCopy(tool) {
  return `<p class="eyebrow">${tool.eyebrow}</p><h1>${tool.title}</h1><p class="hero-description">${tool.description}</p>`;
}

function homeHero(tool, style, search = '') {
  return `<div class="hero-band home-hero"><section class="hero-frame">
   <div class="snow" aria-hidden="true">${Array.from({ length: 15 }, (_, i) => `<span style="--i:${i}">❄</span>`).join('')}</div>
   <div class="hero-copy">${heroCopy(tool)}${pair(tool.hero)}
   <div class="trust-row">${tool.highlights.map(note => `<span>${icon('check')}${note}</span>`).join('')}<a href="#pricing" data-photo-checkout-only>See photo packs</a></div></div>
   ${imageEditor(tool, style, search)}
  </section></div>`;
}

function toolHero(tool, style, search = '') {
  const art = tool.hero;
  const kind = tool.kind;
  const name = kind === 'santa' ? 'Add Santa to Photo' : kind === 'video' ? 'Personalized Santa Video' : tool.title.replace(/ Generator$| Maker$/g, '');
  const media = kind === 'video' ? `<figure class="video-example">
    <video controls playsinline preload="none" poster="${artwork(11)}" src="/assets/santa-preview.webm"></video>
    <figcaption>Preview of the Santa character and Christmas setting</figcaption></figure>`
    : art.length === 2 ? pair(art, kind === 'family' ? ['Your family photo', 'Christmas family portrait']
      : kind === 'doorbell' ? ['Original camera photo', 'With Santa added'] : ['Before', 'After'])
    : art.map((id, index) => `<img src="${artwork(id)}" alt="${escape(`${name} sample ${index + 1}`)}"${artAttrs(id)}>`).join('');
  const cta = kind === 'avatar' ? 'Choose a Style &amp; Create' : tool.cta;
  const brochure = `<div class="tool-hero"><div class="tool-copy">${heroCopy(tool)}
      <a class="button primary" href="#${kind === 'avatar' ? 'pfp-studio' : 'tool-studio'}">${cta}</a>
      ${tool.highlights ? `<div class="trust-row">${tool.highlights.map(item => `<span>${icon('check')}${item}</span>`).join('')}</div>` : ''}
      ${kind === 'doorbell' ? '<p class="doorbell-note">Use a still image from a doorbell or security camera. Santa Studio is an independent photo editor.</p>' : ''}
    </div>
    <div class="tool-art ${art.length > 2 ? 'tiles' : ''}">${media}</div>
  </div>`;
  return `<div class="hero-band tool-band"><section class="tool-frame ${kind}-frame ${['family', 'video', 'avatar'].includes(kind) ? '' : 'seasonal-frame'}">
    <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">AI Christmas Photo Generator</a> / ${kind === 'doorbell' ? '<a href="/add-santa-to-photo">Add Santa to Photo</a> / Doorbell Camera' : name}</nav>
    ${brochure}
    ${kind === 'avatar' ? '<div class="pfp-intro" id="pfp-studio"><p class="eyebrow">Choose · upload · create</p><h2>Choose a Christmas PFP template for your own photo</h2><p>Pick a holiday style and upload a selfie to make a personalized square avatar.</p></div>' : ''}
    ${tool.kind === 'video' ? videoEditor(tool) : imageEditor(tool, style, search)}
  </section></div>`;
}

function discovery() {
  return `<section class="content-section discovery">
    <h2>What can you create with our AI Christmas Photo Generator?</h2>
    <p>Pick a scene and use a favorite photo, or bring a few separate portraits together in one holiday picture.</p>
    <div class="discovery-grid">
      ${[{ slug: '#studio', title: 'Christmas Portraits', description: 'Turn a regular selfie into a festive studio portrait.', hero: [2], nav: 'Choose a portrait style' }, ...tools.filter(t => t.kind !== 'video')].map(t => {
        const artId = t.hero.at(-1);
        const headingText = t.title.replace(/^AI /, '').replace(/ Generator$/, '');
        return `<article>
        <img loading="lazy" src="${artwork(artId)}" alt="${escape(`${headingText} preview`)}"${artAttrs(artId)}><div><h3>${headingText}</h3><p>${t.description}</p><a href="${t.slug.startsWith('#') ? t.slug : '/' + t.slug}">${t.nav}</a></div></article>`;
      }).join('')}
    </div>
  </section>`;
}

function templatesBlock() {
  const route = { santa: 'add-santa-to-photo', doorbell: 'add-santa-to-ring-doorbell', family: 'ai-christmas-family-photo', sweater: 'ugly-christmas-sweater-photo' };
  const picked = [...categories[5].styles, categories[2].styles.at(-1), ...categories[6].styles];
  return `<section class="content-section" id="templates"><h2>${new Date().getFullYear()} Christmas photo templates</h2>
    <p>Choose a template to open its matching editor.</p><div class="template-grid">
      ${picked.map(t => `<a href="/${route[t.kind]}?template=${t.id}#tool-studio"><img loading="lazy" src="${artwork(t.art)}" alt="${escape(`${t.name} Christmas photo template`)}"${artAttrs(t.art)}><strong>${t.name}</strong><span>Use this template</span></a>`).join('')}
    </div></section>`;
}

function comparisons() {
  return `<section class="content-section"><h2>Before &amp; After Christmas Photos</h2><p>See how a regular photo can become a scene for the holidays.</p>
    <div class="compare-grid">${[[18, 21, 'Christmas Couple Portrait'], [0, 1, 'Christmas Family Portrait'], [19, 22, 'Christmas Pet Portrait']]
      .map(([a, b, title]) => `<article>${pair([a, b], ['Before', 'After'])}<h3>${title}</h3></article>`).join('')}</div></section>`;
}

function photoGuide() {
  return `<section class="content-section photo-guide">
    <h2>Make AI Christmas Photos from a Selfie or Family Picture</h2>
    <p>Start with a photo you already have. Choose a style based on who you want in the finished picture.</p>
    <div class="process-grid">
      <article><h3>Christmas photos from a selfie</h3><p>Use a clear view of your face and choose one of the single-person scenes.</p><a href="#studio">Choose a photo style</a></article>
      <article><h3>Christmas family portraits</h3><p>Use one group picture or a separate portrait for each person when the template supports it.</p><a href="/ai-christmas-family-photo">Open the family studio</a></article>
      <article><h3>Keep your original scene</h3><p>Add Santa to a favorite room, family picture or photo of the Christmas tree.</p><a href="/add-santa-to-photo">Open the Add Santa editor</a></article>
    </div>
    <div class="format-guide"><div><h3>Christmas photo or profile picture?</h3><p>A portrait gives you more room for a holiday scene. The profile picture tool uses a square format for a closer crop.</p></div><a class="button secondary" href="/christmas-pfp-maker">Explore Christmas PFP styles</a></div>
  </section>`;
}

function familyGuide() {
  return `<section class="content-section family-guide">
    <div><h2>Turn a Family Photo into a Christmas Portrait</h2>
      <p>Choose a scene for three or four people. Start with a group photo or upload separate reference portraits if the template allows them.</p>
      <a class="button primary" href="/ai-christmas-family-photo">Create a Family Christmas Portrait</a>
    </div>
    ${pair([0, 1], ['Your family photo', 'Christmas family portrait'])}
  </section>`;
}

function process() {
  return `<section class="content-section process"><h2>How It Works</h2><div class="process-grid">
    <article><span>✓</span><h3>Choose a Christmas style</h3><p>Pick a scene that fits the people, pets or moments in your photo.</p></article>
    <article><span>2</span><h3>Upload your photo</h3><p>Use one group photo or separate portraits where your template supports them.</p></article>
    <article><span>3</span><h3>Generate and download</h3><p>Select a format and save your personalized result.</p></article>
  </div></section>`;
}

function pricing() {
  return `<section id="pricing" class="content-section pricing">
    <h2>Simple Christmas photo packs</h2>
    <p data-photo-checkout-only>Start with one free photo. Choose a pack to create additional watermark-free 2K photos.</p>
    <p id="pricing-unavailable" hidden></p>
    <div id="pricing-grid" class="pricing-grid">
      ${packs.map((p, i) => `<article class="price-card ${i === 1 ? 'selected' : ''}" data-plan-card="${p.id}">
        <span class="price-tag">${p.tag}</span><h3>${p.title}</h3>
        <p>Turn the photos you already have into Christmas portraits.</p><p class="price">${p.price}</p>
        <p class="minor">${p.title.toLowerCase()} · fixed 2K</p>
        <ul><li>${p.qty} watermark-free 2K ${p.qty === 1 ? 'photo' : 'photos'}</li><li>Access to all Christmas photo templates</li><li>Individual, couple, family and pet portraits</li><li>Combine multiple reference photos</li><li>Valid for 365 days</li></ul>
        <div class="price-actions" data-photo-checkout-only><button class="button secondary" type="button" data-plan="${p.id}" aria-pressed="${i === 1}">${i === 1 ? 'Selected' : 'Select plan'}</button><button class="button primary" type="button" data-buy="${p.id}">Buy</button></div>
      </article>`).join('')}
    </div>
    <p class="minor"><span data-photo-checkout-only>One-time payment. No subscription. </span><a href="/refunds">Refund information</a> · <a href="/models">Current generation models</a></p>
  </section>`;
}

const commonFaqs = [
  ['How do I create a Christmas photo?', 'Choose a style, upload your own photo and pick the image format. Templates can use a group picture or a set of separate photos.'],
  ['What photo files can I upload?', 'JPG, PNG and WebP files up to 10 MB each. Use well-lit photos and a clear view of everyone you want in the result.'],
  ['Is my first photo free?', 'Yes, the first image includes a small watermark. Photo packs add credits for watermark-free images.', 'photo-preview-answer'],
  ['Where are my photos processed?', 'In local demo mode your effects are rendered in your browser. A configured image or video service processes requests through the local server.'],
  ['What happens if generation fails?', 'A failed generation returns any reserved credit. You can retry with the same choices.'],
  ['Can I print a card or make a Santa video?', 'Use the Christmas Card Maker to save a printable card, or Santa Video for a personalized vertical greeting.'],
];

export function faqEntriesFor(tool) {
  return tool?.faqs?.length ? tool.faqs : commonFaqs;
}

function toolGuide(tool) {
  if (!tool?.guide) return '';
  return `<section class="content-section tool-guide">
    <h2>${tool.guide.heading}</h2>
    <p>${tool.guide.intro}</p>
    <div class="process-grid">
      ${tool.guide.points.map(([title, body], index) => `<article><span>${index + 1}</span><h3>${title}</h3><p>${body}</p></article>`).join('')}
    </div>
  </section>`;
}

function relatedTools(tool) {
  const linked = (tool?.related ?? []).map(slug => toolLookup[slug]).filter(Boolean);
  if (!linked.length) return '';
  return `<section class="content-section discovery related-tools">
    <h2>More Christmas photo tools</h2>
    <p>Try another holiday editor using the photos you already have.</p>
    <div class="discovery-grid">
      ${linked.map(item => {
        const artId = item.hero.at(-1);
        const headingText = item.title.replace(/^AI /, '').replace(/ Generator$/, '');
        return `<article>
          <img loading="lazy" src="${artwork(artId)}" alt="${escape(`${headingText} preview`)}"${artAttrs(artId)}>
          <div><h3>${headingText}</h3><p>${item.description}</p><a href="/${item.slug}">${item.nav}</a></div>
        </article>`;
      }).join('')}
    </div>
  </section>`;
}

function faq(tool) {
  const questions = faqEntriesFor(tool);
  return `<section class="content-section faq"><h2>${tool.kind === 'video' ? 'Santa video questions' : `${tool.nav ? tool.nav + ' questions' : 'Christmas photo questions'}`}</h2>
    <p>Everything you need before you create your first result.</p>
    ${questions.map(([q, a, id]) => `<details><summary>${q}</summary><p${id ? ` id="${id}"` : ''}>${a}</p></details>`).join('')}
  </section>`;
}

export function renderPage(slug, tool, style, session, loginChallenge, search = typeof location !== 'undefined' ? location.search : '') {
  let body;
  if (slug === 'login') body = loginPage(session, loginChallenge);
  else if (slug === familyReviewSlug) body = session?.email && session.modes?.auth === 'google'
    ? adminReviewPage()
    : `<main class="support-shell"><article class="support-card">
      <h1>Photo review</h1>
      ${session ? '<a class="button primary" href="/login?returnTo=%2Fadmin%2Ffamily-review">Sign in with Google</a>'
        : '<p id="auth-feedback" role="status">Checking your session…</p>'}
    </article></main>`;
  else if (slug === 'models') body = modelsPage();
  else if (slug === 'support') body = customerSupportPage(search);
  else if (slug === 'pricing') body = `<main>${pricing()}</main>`;
  else if (tool?.kind === 'home') body = `<main>${homeHero(tool, style, search)}${discovery()}${photoGuide()}${templatesBlock()}${comparisons()}${familyGuide()}${process()}${pricing()}${faq(tool)}</main>`;
  else if (tool) body = `<main>${toolHero(tool, style, search)}${toolGuide(tool)}${process()}${tool.kind === 'video' ? '' : pricing()}${relatedTools(tool)}${faq(tool)}</main>`;
  else body = supportPage(slug) || '<main class="support-shell"><article class="support-card"><h1>Page not found</h1><a href="/">Go to Santa Studio</a></article></main>';
  return `${header(session)}${body}${footer()}<button id="back-top" class="back-top" type="button" aria-label="Back to top" hidden>${icon('arrow')}</button>`;
}
