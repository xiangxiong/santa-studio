import { categories, tools } from './catalog.js';
import { loginPage, supportPage } from './support.js';
import { customerSupportPage, modelsPage } from './service-pages.js';
import { adminReviewPage } from './admin-review.js';

export const ratios = ['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9'];
export const familyReviewSlug = 'admin/family-review';
const allStyles = [...new Map(categories.flatMap(group => group.styles).map(style => [style.id, style])).values()];
export const landing = {
  kind: 'home', title: 'AI Christmas Photo Generator', defaultRatio: '3:4', styles: allStyles, max: 1,
  cta: 'Create Holiday Photo', hero: [0, 1],
  eyebrow: 'Real portraits & room edits from photos you already have',
  description: 'Merge separate selfies into one family Christmas portrait, place Santa naturally inside your own living room, or make a custom 1:1 holiday PFP—with no prompt writing.',
  highlights: ['Combine up to 4 separate photos', 'Edit your real room or porch camera', 'First photo free · No subscription'],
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
const doorStyle = { id: 'doorbell-camera', name: 'Doorbell Camera', kind: 'doorbell', art: 15, limit: 1 };
export const toolLookup = Object.fromEntries(tools.map(tool => [tool.slug, tool]));
export const packs = [
  { id: 'photo-1', title: '1 Photo', qty: 1, price: '$1.99', tag: 'Single purchase' },
  { id: 'photo-3', title: '3 Photos', qty: 3, price: '$4.99', tag: 'Most popular' },
  { id: 'photo-12', title: '12 Photos', qty: 12, price: '$9.90', tag: 'Best value' },
];

const isPfpKind = kind => kind === 'avatar' || kind === 'anime';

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
  if (isPfpKind(tool.kind)) {
    const groups = tool.categories.slice(1);
    return groups.map(name => ({
      name, styles: tool.styles.filter(style => style.kind === name),
    })).filter(group => group.styles.length);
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
    <a class="brand" href="/"><img src="/assets/icon.svg" alt="Christmas PFP logo" width="40" height="40">
   <span>Christmas PFP<small>AI Christmas Photo Generator</small></span>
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
    <p><a href="/" class="brand"><img src="/assets/icon.svg" width="34" height="34" alt="">Christmas PFP</a></p>
    <nav aria-label="Tools">${tools.map(t => `<a href="/${t.slug}">${t.nav}</a>`).join('')}</nav>
    <nav aria-label="Policies">
      <a href="/support">Contact support</a><a href="/support?topic=report">Report content</a><a href="/models">AI models</a>
      <a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/refunds">Refunds</a>
      <a href="/dmca">Copyright</a><a href="/content-policy">Content policy</a>
    </nav>
  </footer>`;
}

function pair(art, captions = ['Original snapshot', 'Finished holiday portrait']) {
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
  const pfp = isPfpKind(tool.kind);
  const tabs = pfp && sections.length > 1 ? ['All', ...sections.map(group => group.name)] : sections.map(group => group.name);
  const first = pfp && sections.length > 1 ? 'All' : sections.find(group => group.styles.some(style => style.id === selected))?.name;
  const title = {
    family: 'Pick a family scene', couple: 'Pick a couple holiday scene', pet: 'Pick a pet portrait scene',
    sweater: 'Pick an ugly sweater pattern', card: 'Pick a greeting card scene',
    avatar: 'Pick a Christmas PFP style', anime: 'Pick an anime Christmas PFP style',
  }[tool.kind] || 'Pick a holiday style';
  return `${heading(1, tool.kind === 'home' ? 'Choose a holiday scene' : title, `${tool.styles.length} styles`)}
    ${tool.kind !== 'home' ? `<p class="panel-note">${tool.note ?? 'Select a preset preview below before uploading.'}</p>` : ''}
    ${tabs.length > 1 ? `<div class="category-tabs" role="tablist" aria-label="Filter holiday styles by category">
      ${tabs.map(name => `<button type="button" role="tab" data-tab="${name}" aria-selected="${name === first}">${name}</button>`).join('')}
      </div>` : ''}
    <div class="style-strip" id="style-strip" role="region" aria-label="Browse holiday styles by category" tabindex="0">
      ${sections.map(group => `<section class="style-group" data-group="${group.name}">
        ${sections.length > 1 ? `<h3>${group.name}</h3>` : ''}
        <div class="style-grid">${group.styles.map(style => styleCard(style, selected)).join('')}</div></section>`).join('')}
    </div>
    <div class="selection-description"><span id="style-name"></span><p id="style-help"></p></div>`;
}

function upload(tool, step) {
  const title = {
    family: 'Upload family portraits', couple: 'Upload couple photos', card: 'Upload card portrait photos',
    pet: 'Upload one clear pet photo', santa: 'Upload your living room or tree photo', sweater: 'Upload one upper-body photo',
    doorbell: 'Upload a doorbell camera screenshot', anime: 'Upload your selfie or character portrait',
    avatar: 'Upload your photo for a 1:1 PFP',
  }[tool.kind] || 'Upload your photos';
  return `${heading(step, title, '<span id="file-count">0/1 selected</span>', 'upload-step')}
    ${tool.kind !== 'home' ? `<p class="panel-note">${tool.note ?? 'Upload a JPG, PNG or WebP with clear faces or subjects.'}</p>` : ''}
    <p class="minor" id="file-rules">JPG/PNG/WebP · ≤10 MB each</p>
    <p class="minor" id="balance-line">Your first photo is free.</p>
    <div class="upload-tiles" id="upload-tiles"><div id="uploads" class="uploads"></div>
      <label class="upload-zone" id="drop-zone">${tool.kind === 'home' ? icon('upload') : '<b class="upload-plus" aria-hidden="true">+</b>'}
        <span>${tool.kind === 'home' ? 'Choose photos' : 'Add photo'}</span>
        ${tool.kind !== 'home' ? '<small>JPG, PNG, WEBP · 10 MB max each</small>' : ''}
        <input id="photo-input" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose source photos" multiple>
      </label>
    </div>
    <p class="privacy-note">${icon('lock')}<span>Only submit photos you have permission to use, with consent from everyone shown or their legal guardians. <a href="/content-policy">Content safety policy</a> · <a href="/privacy">Privacy</a></span></p>
    <details class="option-box optional-details">
      <summary>${tool.kind === 'santa' ? 'Optional placement details' : 'Optional photo details'}</summary>
      <label class="sr-only" for="details">Optional photo details</label>
      <textarea id="details" name="details" rows="3" maxlength="300" placeholder="${tool.kind === 'santa' ? 'e.g. Have Santa stand to the left of the Christmas tree' : 'Anything specific you would like the portrait to include?'}"></textarea>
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
      ${heading(step + 1, tool.kind === 'home' ? 'Generate your holiday photo' : 'Generate your photo', '2K quality by default')}
      <details class="option-box settings" id="settings"><summary id="settings-label">Advanced image settings · ${tool.defaultRatio} · 2K</summary>${ratioPicker(tool)}</details>
      <p class="minor" id="available-credit">Your first 2K photo is free. · Fixed 2K output.</p>
      <p class="free-note"><strong id="free-note-label">FREE START:</strong> <span id="free-note-detail">Your first photo includes a small watermark. Photo packs unlock watermark-free 2K downloads.</span></p>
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
  const pfp = isPfpKind(tool.kind);
  return `<aside class="studio-preview" id="result" aria-label="Result preview">
    <div class="preview-header"><p id="preview-eyebrow">${tool.kind === 'video' ? 'Santa video example' : pfp ? 'Circular PFP preview' : 'Template example'}</p><h2 id="preview-name">${tool.kind === 'video' ? 'A message from Santa' : escape(style.name)}</h2></div>
    <div id="preview-media" class="preview-media ${pfp ? 'circle-preview' : ''}" style="--ratio:${tool.defaultRatio.replace(':', '/')}">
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
  return `<p class="eyebrow">${escape(tool.eyebrow)}</p><h1>${escape(tool.title)}</h1><p class="hero-description">${escape(tool.description)}</p>`;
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
  const pfp = isPfpKind(kind);
  const name = kind === 'santa' ? 'Add Santa to Your Photo' : kind === 'video' ? 'Personalized Santa Video' : tool.title.split(' – ')[0];
  const media = kind === 'video' ? `<figure class="video-example">
    <video controls playsinline preload="none" poster="${artwork(11)}" src="/assets/santa-preview.webm"></video>
    <figcaption>Preview of the Santa character and Christmas setting</figcaption></figure>`
    : art.length === 2 ? pair(art, kind === 'family' ? ['Original snapshot', 'Merged family portrait']
      : kind === 'doorbell' ? ['Original porch camera frame', 'Santa on porch camera']
      : kind === 'santa' ? ['Your original living room', 'With Santa added naturally'] : ['Before', 'After'])
    : art.map((id, index) => `<img src="${artwork(id)}" alt="${escape(`${name} sample ${index + 1}`)}"${artAttrs(id)}>`).join('');
  const cta = pfp ? 'Browse Styles &amp; Generate' : tool.cta;
  const brochure = `<div class="tool-hero"><div class="tool-copy">${heroCopy(tool)}
      <a class="button primary" href="#${pfp ? 'pfp-studio' : 'tool-studio'}">${cta}</a>
      ${tool.highlights ? `<div class="trust-row">${tool.highlights.map(item => `<span>${icon('check')}${item}</span>`).join('')}</div>` : ''}
      ${kind === 'doorbell' ? '<p class="doorbell-note">Works with saved screenshots from Ring, Nest, Arlo and other porch cameras. Christmas PFP is an independent editor.</p>' : ''}
    </div>
    <div class="tool-art ${art.length > 2 ? 'tiles' : ''}">${media}</div>
  </div>`;
  const frameClass = pfp ? 'avatar-frame' + (kind === 'anime' ? ' anime-frame' : '') : `${kind}-frame ${['family', 'video'].includes(kind) ? '' : 'seasonal-frame'}`;
  const breadcrumbTrail = kind === 'doorbell'
    ? '<a href="/add-santa-to-photo">Add Santa to Photo</a> / Doorbell Camera'
    : kind === 'anime'
      ? '<a href="/christmas-pfp-maker">Christmas PFP Maker</a> / Anime PFP'
      : name;
  return `<div class="hero-band tool-band"><section class="tool-frame ${frameClass}">
    <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">AI Christmas Photo Generator</a> / ${breadcrumbTrail}</nav>
    ${brochure}
    ${pfp ? `<div class="pfp-intro" id="pfp-studio"><p class="eyebrow">Pick a look · upload · download 1:1</p><h2>${kind === 'anime' ? 'Create your custom Christmas anime PFP' : 'Turn any curated PFP style into your own avatar'}</h2><p>${kind === 'anime' ? 'Select an anime aesthetic and upload a selfie or character image to export a 2K square icon.' : 'Choose a holiday preset or pick from the curated collections below to generate a personalized square PFP.'}</p></div>` : ''}
    ${tool.kind === 'video' ? videoEditor(tool) : imageEditor(tool, style, search)}
  </section></div>`;
}

function pfpGallery(tool) {
  if (!tool?.gallerySections?.length) return '';
  return `<section class="content-section pfp-gallery" id="pfp-collections">
    <h2>${tool.kind === 'anime' ? 'Featured anime Christmas PFP styles' : 'Christmas PFP collections you can customize'}</h2>
    <p>${tool.kind === 'anime' ? 'Preview our favorite anime holiday looks, then load any style directly into the generator above.' : 'Browse cute, anime, cat, matching and aesthetic holiday avatars—then upload your own photo to make it personal.'}</p>
    ${tool.gallerySections.map(section => `<div class="gallery-section">
      <div class="gallery-header">
        <div><h3>${escape(section.heading)}</h3><p>${escape(section.intro)}</p></div>
        ${section.link ? `<a class="button secondary" href="${section.link.href}">${escape(section.link.label)}</a>` : ''}
      </div>
      <div class="gallery-grid">
        ${section.items.map(item => `<article class="gallery-card">
          <img loading="lazy" src="${artwork(item.art)}" alt="${escape(item.name)}"${artAttrs(item.art)}>
          <div class="gallery-card-body">
            <h4>${escape(item.name)}</h4>
            <p>${escape(item.caption)}</p>
            <a class="button secondary" data-resume-template data-style="${item.id}" href="/${tool.slug}?template=${item.id}#pfp-studio">Generate this style</a>
          </div>
        </article>`).join('')}
      </div>
    </div>`).join('')}
  </section>`;
}

function discovery() {
  const featured = [
    { slug: '#studio', title: 'Solo Holiday Portraits', description: 'Refresh a favorite selfie with warm fireside lighting, winter coats or studio bokeh.', hero: [2], nav: 'Browse portrait styles' },
    ...tools.filter(t => t.kind !== 'video'),
  ];
  return `<section class="content-section discovery">
    <h2>Everything you can create from photos you already have</h2>
    <p>Start with an everyday snapshot—keep your real room, merge separate family portraits, or crop a crisp 1:1 holiday avatar.</p>
    <div class="discovery-grid">
      ${featured.map(t => {
        const artId = t.hero.at(-1);
        const headingText = t.title.split(' – ')[0];
        return `<article>
        <img loading="lazy" src="${artwork(artId)}" alt="${escape(`${headingText} preview`)}"${artAttrs(artId)}><div><h3>${headingText}</h3><p>${t.description}</p><a href="${t.slug.startsWith('#') ? t.slug : '/' + t.slug}">${t.nav}</a></div></article>`;
      }).join('')}
    </div>
  </section>`;
}

function templatesBlock() {
  const route = { santa: 'add-santa-to-photo', doorbell: 'add-santa-to-ring-doorbell', family: 'ai-christmas-family-photo', sweater: 'ugly-christmas-sweater-photo' };
  const picked = [...categories[5].styles, categories[2].styles.at(-1), ...categories[6].styles];
  return `<section class="content-section" id="templates"><h2>${new Date().getFullYear()} Holiday scenes &amp; room edits</h2>
    <p>Jump straight into an editor preloaded with your chosen scene.</p><div class="template-grid">
      ${picked.map(t => `<a href="/${route[t.kind]}?template=${t.id}#tool-studio"><img loading="lazy" src="${artwork(t.art)}" alt="${escape(`${t.name} holiday template`)}"${artAttrs(t.art)}><strong>${t.name}</strong><span>Open in editor</span></a>`).join('')}
    </div></section>`;
}

function comparisons() {
  return `<section class="content-section"><h2>Before &amp; After Holiday Transformations</h2><p>Compare everyday reference snapshots with finished seasonal portraits.</p>
    <div class="compare-grid">${[[18, 21, 'Two-Person Holiday Portrait'], [0, 1, 'Merged Family Christmas Scene'], [19, 22, 'Dog & Cat Holiday Portrait']]
      .map(([a, b, title]) => `<article>${pair([a, b], ['Original photo', 'Holiday result'])}<h3>${title}</h3></article>`).join('')}</div></section>`;
}

function photoGuide() {
  return `<section class="content-section photo-guide">
    <h2>Choose the right holiday editor for your photos</h2>
    <p>No prompt writing required—pick an editor matched to the photos sitting in your camera roll.</p>
    <div class="process-grid">
      <article><h3>Edit your real living room</h3><p>Keep your actual Christmas tree, sofa and family in place while inviting Santa into open space.</p><a href="/add-santa-to-photo">Open Add Santa to Photo</a></article>
      <article><h3>Combine separate family shots</h3><p>Merge up to four individual portraits or one group picture into a unified 3- or 4-person holiday scene.</p><a href="/ai-christmas-family-photo">Open Family Portrait Maker</a></article>
      <article><h3>Square avatars &amp; anime PFPs</h3><p>Browse cute, cat, matching and anime holiday avatar themes ready for 1:1 circular social crops.</p><a href="/christmas-anime-pfp">Try Anime Christmas PFP</a></article>
    </div>
    <div class="format-guide"><div><h3>Looking for a square profile picture instead of a card?</h3><p>Portrait templates leave room for full rooms and printable 5 × 7 cards, while our PFP makers focus tightly on centered 1:1 circular icons.</p></div><a class="button secondary" href="/christmas-pfp-maker">Browse Christmas PFP styles</a></div>
  </section>`;
}

function familyGuide() {
  return `<section class="content-section family-guide">
    <div><h2>Merge separate portraits into one Christmas family photo</h2>
      <p>Even if relatives live in different cities, upload individual portraits for 3- or 4-person scenes—or start from one group snapshot.</p>
      <a class="button primary" href="/ai-christmas-family-photo">Build a Family Portrait</a>
    </div>
    ${pair([0, 1], ['Reference snapshot', 'Finished family portrait'])}
  </section>`;
}

function process() {
  return `<section class="content-section process"><h2>Three simple steps</h2><div class="process-grid">
    <article><span>1</span><h3>Pick a scene or avatar style</h3><p>Choose a setting tailored to your subject count, room layout or square profile icon.</p></article>
    <article><span>2</span><h3>Upload existing photos</h3><p>Use one snapshot or combine separate portraits—JPG, PNG and WebP up to 10 MB each.</p></article>
    <article><span>3</span><h3>Preview &amp; save in 2K</h3><p>Check your composition, print a 5 × 7 PDF card or download your watermark-free image.</p></article>
  </div></section>`;
}

function photoPackCards(selectedPack) {
  return packs.map(p => `<article class="price-card ${p.id === selectedPack ? 'selected' : ''}" data-plan-card="${p.id}">
        <span class="price-tag">${p.tag}</span><h3>${p.title}</h3>
        <p>Use with supported styles, including family photos and Solo Portrait.</p><p class="price">${p.price}</p>
        <p class="minor">${p.title.toLowerCase()} · fixed 2K</p>
        <ul><li>${p.qty} watermark-free 2K ${p.qty === 1 ? 'photo' : 'photos'}</li><li>Combine up to 4 photos in supported family styles</li><li>Failed generations refund credits</li><li>Credits valid for 365 days</li></ul>
        <div class="price-actions"><button class="button primary" type="button" data-buy="${p.id}" aria-label="Buy ${p.title}" disabled>Buy</button></div>
      </article>`).join('');
}

export function photoCreditsDialog(selectedPack = 'photo-3') {
  return `<dialog id="photo-credits-dialog" class="checkout-dialog photo-credits-dialog" aria-labelledby="photo-credits-title">
    <header class="photo-credits-header">
      <button type="button" class="close-dialog" data-close aria-label="Close photo packs" autofocus>×</button>
      <h2 id="photo-credits-title">You’re out of photo credits</h2>
      <p>Choose a photo pack to keep generating.</p>
      <p id="photo-credits-availability" class="minor" role="status" hidden></p>
      <p id="photo-credits-feedback" class="feedback" role="status"></p>
    </header>
    <div id="photo-credits-grid" class="pricing-grid">${photoPackCards(selectedPack)}</div>
    <footer class="photo-credits-footer"><button class="button secondary" type="button" data-close>Not now</button></footer>
  </dialog>`;
}

function pricing(selectedPack = 'photo-3') {
  return `<section id="pricing" class="content-section pricing">
    <h2>One-time holiday photo packs</h2>
    <p>Buy credits for supported live Christmas photo styles.</p>
    <p id="pricing-unavailable" class="minor" role="status">Checking checkout availability…</p>
    <p id="pricing-feedback" class="feedback" role="status" aria-live="polite"></p>
    <div id="pricing-grid" class="pricing-grid">${photoPackCards(selectedPack)}</div>
    <p class="minor">One-time payment. <a href="/refunds">Refund policy</a> · <a href="/models">AI model disclosures</a></p>
  </section>`;
}

const commonFaqs = [
  ['How does this AI Christmas photo generator work?', 'Pick a scene or avatar style, upload one or more existing photos (JPG, PNG or WebP up to 10 MB), choose an aspect ratio and generate without writing any prompt.'],
  ['Can I combine separate photos into one family or couple portrait?', 'Yes. Our 2-, 3- and 4-person scenes let you upload separate individual portraits or one group photo and merge everyone into a single holiday setting.'],
  ['Is my first Christmas photo really free?', 'Yes. Your first photo is free and includes a small watermark. One-time photo packs ($1.99, $4.99 or $9.90) unlock watermark-free 2K downloads with no subscription.'],
  ['What happens if a generation fails or misses?', 'Any live generation that fails before delivering an image automatically returns your reserved credit or restores your free trial. You can also guide results using Optional photo details.'],
  ['Can I keep my own living room and just add Santa?', 'Yes. Open Add Santa to Your Photo to place Santa directly inside your existing room or tree photo with matching lighting and no harsh cutouts.'],
  ['Can I make square anime PFPs or printable 5 × 7 cards?', 'Yes. Use Christmas PFP Maker or Christmas Anime PFP for 1:1 square avatars, or use Christmas Card Maker to export a printable 5 × 7 inch PDF.'],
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
    <h2>More holiday photo &amp; PFP tools</h2>
    <p>Switch to another dedicated editor using photos you already have.</p>
    <div class="discovery-grid">
      ${linked.map(item => {
        const artId = item.hero.at(-1);
        const headingText = item.title.split(' – ')[0];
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
  return `<section class="content-section faq"><h2>${tool.kind === 'video' ? 'Santa video questions' : `${tool.nav ? tool.nav + ' questions' : 'Frequently asked questions'}`}</h2>
    <p>Clear answers about photo uploads, sizing, credits and retries.</p>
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
  else if (slug === 'pricing') {
    const selectedPack = new URLSearchParams(search).get('pack');
    body = `<main>${pricing(packs.some(pack => pack.id === selectedPack) ? selectedPack : undefined)}</main>`;
  }
  else if (tool?.kind === 'home') body = `<main>${homeHero(tool, style, search)}${discovery()}${comparisons()}${templatesBlock()}${photoGuide()}${familyGuide()}${process()}${pricing()}${faq(tool)}</main>`;
  else if (tool) body = `<main>${toolHero(tool, style, search)}${pfpGallery(tool)}${toolGuide(tool)}${process()}${tool.kind === 'video' ? '' : pricing()}${relatedTools(tool)}${faq(tool)}</main>`;
  else body = supportPage(slug) || '<main class="support-shell"><article class="support-card"><h1>Page not found</h1><a href="/">Go to Christmas PFP</a></article></main>';
  return `${header(session)}${body}${footer()}<button id="back-top" class="back-top" type="button" aria-label="Back to top" hidden>${icon('arrow')}</button>`;
}
