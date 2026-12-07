const pages = {
  privacy: {
    title: 'Privacy policy',
    intro: 'How this copy of the studio uses information in local demo mode and when an external service is configured.',
    sections: [
      ['Session and storage', 'The server uses a local session cookie to remember the email you enter, demo orders and your balance. The email is used to label your current demo session.'],
      ['Photos and video details', 'The studio uses the photos and details you submit to make the requested result. In local generation mode, the browser creates the downloadable preview and the server retains the session and generation status.'],
      ['Configured services', 'When the operator enables a live image or video service, the server sends the selected photos or video details to that service for processing. A configured checkout opens the payment provider’s own page. Review the provider’s data terms before submitting private photos or payment details.'],
      ['Your controls', 'You can remove selected photos in the editor and sign out from the login page. The person running this instance can clear the server’s local state file.'],
    ],
  },
  terms: {
    title: 'Terms of service',
    intro: 'Using this independent studio to make and download a holiday picture, card or video.',
    sections: [
      ['Your uploads', 'Use photos you have permission to submit and obtain consent from the people pictured. Review generated material before printing, posting or sharing it.'],
      ['Local demo', 'The demo makes sample media and records simulated purchases. The picture and video previews illustrate how the tools work.'],
      ['Live services', 'An operator can connect image, video and checkout services. Their terms and usage limits apply whenever this instance sends them a request.'],
    ],
  },
  refunds: {
    title: 'Refund policy',
    intro: 'How this studio handles demo purchases and failed media generation.',
    sections: [
      ['Demo purchases', 'The local demo checkout adds test credits without collecting a payment. Photo and video balances are tracked separately.'],
      ['Failed generation', 'If generation fails before a media result is delivered, the server releases the reserved credit. If it was your free photo, the free photo becomes available again.'],
      ['Live checkout', 'For a live payment or outstanding credit issue, use the receipt or contact the operator of this studio instance. The receipt identifies the payment provider and transaction.'],
    ],
  },
  dmca: {
    title: 'DMCA and takedowns',
    intro: 'How to identify a copyright concern for material associated with this studio instance.',
    sections: [
      ['Identify the material', 'Save the specific URL or a copy of the material in question. Include enough information to identify both the material and the original work.'],
      ['Reach the operator', 'Send the details to the person who provided this studio instance. Include a way for them to contact you and explain the resolution you are requesting.'],
    ],
  },
  'content-policy': {
    title: 'Content safety policy',
    intro: 'Use the studio to create holiday material you have permission to make and share.',
    sections: [
      ['Use photos with consent', 'Upload images you own or have permission to use. Ask before sharing a generated image that depicts another person. A parent or legal guardian should manage any submissions involving a child.'],
      ['Review what you share', 'Generated photos and videos can alter faces, names and scenes. Label a synthetic image when it could otherwise be mistaken for a real event, particularly with edited doorbell images.'],
      ['Raise a concern', 'If a result is misused or includes someone without permission, bring the result and relevant details to the operator of this studio instance.'],
    ],
  },
};

const entity = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[&<>"']/g, character => entity[character]);

export function supportPage(slug) {
  const key = String(slug).replace(/^\/+|\/+$/g, '');
  const page = Object.hasOwn(pages, key) ? pages[key] : null;
  if (!page) return '';
  const sections = page.sections.map(([title, description]) => `
    <section><h2>${title}</h2><p>${description}</p></section>`).join('');
  return `<main class="support-shell">
    <article class="support-card">
      <h1>${page.title}</h1>
      <p class="support-intro">${page.intro}</p>
      ${sections}
      <a href="/">Return to the studio</a>
    </article>
  </main>`;
}

export function loginPage(session, challenge) {
  const email = session?.email;
  const content = email ? `
    <h1>You're signed in</h1>
    <p>Local demo session for <strong>${escape(email)}</strong>.</p>
    <button class="btn button secondary" type="button" data-logout>Sign out</button>` : challenge ? `
    <h1>Check your code</h1>
    <p>Enter the six-digit code for <strong>${escape(challenge.email)}</strong>.</p>
    <p class="auth-demo">Local demo code <strong id="demo-login-code">${escape(challenge.code)}</strong></p>
    <form id="login-form">
      <label for="login-code">Verification code</label>
      <input type="text" inputmode="numeric" name="code" id="login-code" autocomplete="one-time-code" maxlength="6" minlength="6" pattern="[0-9]{6}" required>
      <button class="btn button primary" type="submit">Verify code</button>
    </form>
    <button class="link-button" type="button" data-change-email>Change email</button>
    <button class="link-button" type="button" data-resend-code>Get a new code</button>` : `
    <h1>Sign in</h1>
    <p>Use an email to label your local demo session. No email is sent.</p>
    <form id="login-form">
      <label for="login-email">Email</label>
      <input type="email" name="email" id="login-email" autocomplete="email" maxlength="254" required>
      <button class="btn button primary" type="submit">Get a demo code</button>
    </form>`;
  return `<main class="auth-shell">
    <section class="auth-card">
      ${content}
      <p id="auth-feedback" role="status" aria-live="polite"></p>
      <a href="/">Return to the studio</a>
    </section>
  </main>`;
}
