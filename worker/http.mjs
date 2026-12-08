export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function json(payload, { status = 200, headers = new Headers() } = {}) {
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(payload), { status, headers });
}

export async function readText(request, maxBytes = 32 * 1024) {
  const tooLarge = () => new HttpError(413, 'payload_too_large', 'This upload exceeds the size limit.');
  if (Number(request.headers.get('Content-Length')) > maxBytes) throw tooLarge();
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const parts = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw tooLarge();
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join('');
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'invalid_body', 'Send a valid UTF-8 request body.');
  } finally {
    reader.releaseLock();
  }
}

export function parseObject(text) {
  try {
    const input = JSON.parse(text);
    if (input && typeof input === 'object' && !Array.isArray(input)) return input;
  } catch {
    // Use the same response for malformed JSON and an unexpected value type.
  }
  throw new HttpError(400, 'invalid_json', 'Send a valid JSON object.');
}

export async function readObject(request, maxBytes = 32 * 1024) {
  const type = request.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (type !== 'application/json') {
    throw new HttpError(415, 'invalid_content_type', 'Send Content-Type application/json.');
  }
  return parseObject(await readText(request, maxBytes));
}
