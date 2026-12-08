const emailAddress = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const deliveryTimeoutMs = 10_000;

export class EmailDeliveryError extends Error {
  constructor() {
    super('The sign-in code could not be sent. Try again in a moment.');
    this.name = 'EmailDeliveryError';
  }
}

export function createEmailAuth(env, { fetchImpl = fetch } = {}) {
  const endpoint = env.AUTH_EMAIL_ENDPOINT?.trim();
  if (!endpoint) return null;

  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error('AUTH_EMAIL_ENDPOINT must be a valid URL.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopbackHosts.has(url.hostname))) {
    throw new Error('AUTH_EMAIL_ENDPOINT requires HTTPS or loopback HTTP.');
  }
  if (url.username || url.password) throw new Error('AUTH_EMAIL_ENDPOINT cannot contain credentials.');

  const from = env.AUTH_EMAIL_FROM?.trim();
  const senderAddress = from?.match(/<([^<>]+)>$/)?.[1] ?? from;
  if (!from || /[\r\n]/.test(from) || !emailAddress.test(senderAddress)) {
    throw new Error('Set AUTH_EMAIL_FROM to a sender verified by the email provider.');
  }
  const apiKey = env.AUTH_EMAIL_API_KEY?.trim();
  if (url.hostname === 'api.resend.com' && !apiKey) {
    throw new Error('Resend requires AUTH_EMAIL_API_KEY.');
  }

  async function sendCode(email, code) {
    if (typeof email !== 'string' || !emailAddress.test(email) ||
        typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      throw new TypeError('The sign-in email requires a valid address and a six-digit code.');
    }

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
    const message = {
      from,
      to: [email],
      subject: 'Your Santa Studio sign-in code',
      text: [
        'Your Santa Studio sign-in code is ' + code + '.',
        'The code expires in 10 minutes and can be used once.',
        'If you did not request this code, you can ignore this email.',
      ].join('\n\n'),
    };

    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(message),
        redirect: 'error',
        signal: AbortSignal.timeout(deliveryTimeoutMs),
      });
    } catch {
      throw new EmailDeliveryError();
    }
    await response.body?.cancel().catch(() => {});
    if (!response.ok) throw new EmailDeliveryError();
  }

  return { sendCode };
}
