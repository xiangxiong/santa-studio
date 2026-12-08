const prohibitedContent = [
  ['Pornography and NSFW', 'Pornographic or sexually explicit material, sexualized images of real people, and nudity produced through undressing or similar edits.'],
  ['Violence and gore', 'Graphic injuries, gore, torture, threats of violence, or media that encourages real-world violence.'],
  ['Hate speech', 'Material that attacks, dehumanizes, or promotes violence or discrimination against people because of race, ethnicity, nationality, religion, disability, sex, gender identity, sexual orientation, or another protected characteristic.'],
  ['Child-unsafe content and CSAM', 'Child sexual abuse material, sexualized depictions of minors, and content that facilitates or depicts the abuse, grooming, or exploitation of children. This includes real, illustrated, edited, and synthetic material.'],
  ['Deepfakes and impersonation', 'Face swaps and other identity replacements, fabricated intimate scenes involving real people, and synthetic images, audio, or video that depict a real person saying or doing something they did not say or do. These uses are prohibited even with consent. Impersonation or media presented to deceive people about a real person, event, or source is also prohibited.'],
  ['Copyright and trademark infringement', 'Unauthorized reproduction or modification of protected works, or use of trademarks, logos, or characters that violates another party’s rights.'],
];

const paragraphs = (...copy) => copy.map(item => '<p>' + item + '</p>').join('');

const pages = {
  privacy: {
    title: 'Privacy policy',
    intro: 'How Christmas PFP handles information when you use the studio, make a purchase, or open a support case.',
    sections: [
      ['Session and account data', paragraphs('We use a session cookie to remember your sign-in and balance. When you sign in with Google, we receive your Google account identifier and verified email address to identify your account and associate it with your credits and orders. Local email sign-in uses the address you enter to identify your session.')],
      ['Uploads, models, and screening', paragraphs(
        'In demo mode your browser prepares the photo or video preview. The server receives tool settings and tracks generation state and credits. When Prompt Sift text screening is enabled, we send your submitted descriptions, greeting names, and messages to Waffo for review.',
        'For live family photos and Solo Portrait, we send reference photos to Kie.ai for generation after any submitted text passes screening. Kie.ai also runs an automated safety check on the generated image. Results that pass are stored privately for the submitting account, subject to a three-day storage expiration rule. If your reference photos are already queued for manual review, you can confirm permission and start generation with the photos you uploaded. We keep moderation decisions linked to the request. See our <a href="/models">model disclosures</a>.',
        'For other live generation tools, we screen submitted media, send approved requests to the configured model provider, and screen each result before release.',
      )],
      ['Support and reports', paragraphs('When you open a support, safety, or appeal case, we keep the details you submit, any reply address you provide, and our review records so we can handle the case. Anyone with your private case link may be able to see replies, so keep the link private.')],
      ['Payment information', paragraphs('A configured checkout opens the payment provider’s page. Christmas PFP receives order and payment status information to issue credits and resolve disputes. Use the information in your receipt to identify the payment provider and transaction.')],
      ['Your controls', paragraphs('You can remove selected photos in the editor and sign out from the sign-in page. To ask about your account data, use <a href="/support">Contact support</a>.')],
    ],
  },
  terms: {
    title: 'Terms of service',
    intro: 'These terms govern your use of Christmas PFP to create, edit, and download holiday photos, avatars, cards, and videos.',
    sections: [
      ['Using the service', paragraphs('By using Christmas PFP, you agree to these terms and the <a href="/content-policy">Content Safety and Acceptable Use Policy</a>. The <a href="/privacy">Privacy Policy</a> explains how the service handles your information.')],
      ['Your uploads and results', paragraphs('Upload material you have the rights to use, and obtain prior permission from every real person whose likeness, voice, or personal details you submit. A parent or legal guardian must authorize any submission involving a child. Check edits and generated results before downloading, posting, printing, or sharing them. Let viewers know when synthetic material could be mistaken for a real scene.')],
      ['Demo, live models, and credits', paragraphs('The demo produces local previews to show how the editor works. See <a href="/models">which models are available</a>. Where paid generation is available, purchasing a credit pack is a one-time transaction. Review the price and included credits at checkout. For failed generation, billing errors, and requests about unused credits, see the <a href="/refunds">Refund Policy</a>.')],
      ['Disclaimers and liability', paragraphs(
        'Christmas PFP is offered as is and as available. To the extent the law allows, we provide no express or implied warranties about the service or its results, including warranties of merchantability, fitness for a particular purpose, non-infringement, accuracy, and uninterrupted availability.',
        'Generated or edited media can contain errors, distortions, or unexpected changes. You are responsible for reviewing a result and deciding whether and how to use it. To the extent permitted by law, Christmas PFP is not liable for losses arising from your use of or reliance on a result, including indirect, incidental, and consequential losses.',
        'Your mandatory consumer rights continue to apply. These terms do not exclude liability or remedies that applicable law prohibits us from excluding.',
      ), 'disclaimers-liability'],
      ['Term and termination', paragraphs(
        'These terms apply while you use Christmas PFP. You may stop using the service at any time, or <a href="/support">contact support</a> to ask about closing your account.',
        'We may act on a violation of these terms or the Content Safety and Acceptable Use Policy, suspected abuse or fraud, an urgent safety risk, or a legal obligation. Depending on the circumstances, we may refuse or remove content we control, restrict generation or purchases, freeze credits pending review, suspend an account, or end access to the service.',
        'For serious or repeated violations, remaining credits may be canceled where applicable law and any mandatory refund rights allow it. We consider the severity of the violation and provide notice or an opportunity to appeal where appropriate. You can submit an <a href="/support?topic=appeal">appeal</a>.',
      ), 'term-termination'],
      ['Contact', paragraphs('For questions about these terms, your account, an order, or a refund, use <a href="/support">Contact support</a>.')],
    ],
  },
  refunds: {
    title: 'Refund policy',
    intro: 'How this studio handles demo purchases and failed media generation.',
    sections: [
      ['Demo purchases', paragraphs('The local demo checkout adds test credits without collecting a payment. Photo and video balances are tracked separately.')],
      ['Failed generation', paragraphs('If generation fails before a media result is delivered, the server releases the reserved credit. If it was your free photo, the free photo becomes available again.')],
      ['Live checkout', paragraphs('If a live payment, unused balance, or duplicate charge needs review, use <a href="/support">Contact support</a>. Include the order reference from your receipt and the email on the order. Applicable consumer and refund rights still apply.')],
    ],
  },
  dmca: {
    title: 'Copyright and takedowns',
    intro: 'How to raise a copyright or trademark concern about material associated with Christmas PFP.',
    sections: [
      ['Identify the material', paragraphs('Describe your rights and the work or mark at issue. Include a result reference or page address if available, and explain where the material appears and the action you are requesting.')],
      ['Send a report', paragraphs('Provide a way to contact you and state whether you own the rights or represent the rights holder. Use the <a href="/support?topic=report">content reporting form</a>.')],
    ],
  },
  'content-policy': {
    title: 'Content safety and acceptable use policy',
    intro: 'These rules apply to the files and instructions you submit, the results you request, and how you use the studio.',
    sections: [
      ['Content standards and prohibited categories',
        paragraphs('You may only use Christmas PFP to make lawful content that respects other people’s safety, privacy, and rights. Requests involving any of the following are prohibited.') +
        '<ol>' + prohibitedContent.map(([label, text]) => '<li><p><strong>' + label + '.</strong> ' + text + '</p></li>').join('') + '</ol>',
        'content-standards'],
      ['Consent for photos, voices, and likenesses', paragraphs(
        'You must own or have permission to use what you upload. Obtain prior consent from every real person shown or recorded before submitting a photo or voice recording. A parent or legal guardian must authorize the use of a child’s lawful, age-appropriate material.',
        'Describe and label your results accurately, especially when a generated image or edited doorbell scene could be mistaken for a recording of a real event.',
      )],
      ['Platform content moderation', paragraphs(
        'We screen user text for live generation with Waffo Prompt Sift. New family photo and Solo Portrait requests proceed to generation once applicable text screening passes. An automated image safety check must clear the result before it can be previewed or downloaded. If your reference photos are awaiting manual review, you can switch the existing request to automatic checks from the editor. We record moderation decisions with the generation request.',
        'Other live tools may also screen submitted media before generation. We withhold results when a required check fails or cannot be completed.',
        'The local demo renders media in your browser. When Prompt Sift is enabled for previews, it screens the text you submit before the site releases the preview. You can flag unsafe, deceptive, or infringing content through the site’s private reporting channel.',
      ), 'content-moderation'],
      ['Reporting and review', paragraphs(
        'Open a <a href="/support?topic=report">content report</a> and describe the issue. Include the relevant result reference or page address if available. A short description is enough for urgent or sensitive reports. Please keep prohibited media, passwords, and payment card details out of the report.',
        'The form gives you a private case link. We triage reports by safety risk, review the report and relevant records, then document our decision and any action taken. We post the case status and any reply on your private case page. Keep the link private.',
      ), 'reporting-review'],
      ['Enforcement actions', paragraphs(
        'We may block generation or delivery, remove or restrict content or results that Christmas PFP controls, limit generation and purchases, freeze credits, suspend an account, or terminate access. Remaining credits may be canceled for serious or repeated violations where permitted by law.',
        'We take the nature, context, and severity of a violation into account. We may apply a temporary restriction while reviewing a potential safety issue. If you believe a decision was incorrect, send an <a href="/support?topic=appeal">appeal</a> and include the original case reference if you have it.',
      ), 'enforcement-actions'],
    ],
  },
};

const entity = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[&<>"']/g, character => entity[character]);

export function supportPage(slug) {
  const key = String(slug).replace(/^\/+|\/+$/g, '');
  const page = Object.hasOwn(pages, key) ? pages[key] : null;
  if (!page) return '';
  const sections = page.sections.map(([title, body, id]) => `
    <section${id ? ` id="${id}"` : ''}><h2>${title}</h2>${body}</section>`).join('');
  return `<main class="support-shell">
    <article class="support-card">
      <h1>${page.title}</h1>
      <p class="support-intro">${page.intro}</p>
      <p class="minor">Last updated <time datetime="2026-12-08">December 8, 2026</time></p>
      ${sections}
      <a href="/">Return to the studio</a>
    </article>
  </main>`;
}

export function loginPage(session, challenge) {
  const email = session?.email;
  const auth = session?.modes?.auth;
  const content = email ? `
    <h1>You're signed in</h1>
    <p>${auth === 'demo' ? 'Local demo session' : 'Signed in as'} <strong>${escape(email)}</strong>.</p>
    <button class="btn button secondary" type="button" data-logout>Sign out</button>` : auth === 'google' ? `
    <h1>Sign in</h1>
    <form id="google-sign-in">
      <button class="google-sign-in" type="submit">
        <img src="/assets/sign-in-with-google.png" alt="Sign in with Google" width="180" height="40">
      </button>
    </form>` : auth === 'unavailable' || !auth ? `
    <h1>Sign in</h1>
    <p>${auth === 'unavailable' ? 'Sign-in is currently unavailable.' : 'Checking sign-in availability…'}</p>` : challenge ? `
    <h1>Check your code</h1>
    <p>Enter the six-digit code for <strong>${escape(challenge.email)}</strong>.</p>
    ${challenge.demo
      ? `<p class="auth-demo">Local demo code <strong id="demo-login-code">${escape(challenge.code)}</strong></p>`
      : '<p>We sent the verification code to your inbox.</p>'}
    <form id="login-form">
      <label for="login-code">Verification code</label>
      <input type="text" inputmode="numeric" name="code" id="login-code" autocomplete="one-time-code" maxlength="6" minlength="6" pattern="[0-9]{6}" required>
      <button class="btn button primary" type="submit">Verify code</button>
    </form>
    <button class="link-button" type="button" data-change-email>Change email</button>
    <button class="link-button" type="button" data-resend-code>Get a new code</button>` : `
    <h1>Sign in</h1>
    <p>${auth === 'live' ? 'We’ll send a verification code to your email.' : 'Use an email to label your local demo session. No email is sent.'}</p>
    <form id="login-form">
      <label for="login-email">Email</label>
      <input type="email" name="email" id="login-email" autocomplete="email" maxlength="254" required>
      <button class="btn button primary" type="submit">${auth === 'live' ? 'Email me a code' : 'Get a demo code'}</button>
    </form>`;
  return `<main class="auth-shell">
    <section class="auth-card">
      ${content}
      <p id="auth-feedback" role="status" aria-live="polite"></p>
      <a href="/">Return to the studio</a>
    </section>
  </main>`;
}
