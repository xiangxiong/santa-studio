import { HttpError } from './http.mjs';
import { accountWallet } from './identities.mjs';

const topics = new Set(['support', 'billing', 'report', 'appeal']);
const categories = new Set([
  'sexual', 'violence', 'hate', 'child-safety', 'impersonation', 'intellectual-property', 'other',
]);
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const encoder = new TextEncoder();
const day = 24 * 60 * 60 * 1000;

async function digest(kind, value) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(kind + ':' + value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function walletIds(session) {
  return { guest: 's:' + session.id, account: accountWallet(session) };
}

function validateSupport(input) {
  const topic = input?.topic;
  if (!topics.has(topic)) throw new HttpError(422, 'invalid_support_topic', 'Choose a support topic.');

  const message = typeof input.message === 'string' ? input.message.trim() : '';
  const length = Array.from(message).length;
  if (length < 10 || length > 2000 || message.includes('\u0000')) {
    throw new HttpError(422, 'invalid_support_message', 'Enter a message between 10 and 2,000 characters.');
  }

  const category = topic === 'report' ? input.category || 'other' : null;
  if (category !== null && !categories.has(category)) {
    throw new HttpError(422, 'invalid_report_category', 'Choose a report category.');
  }

  const email = typeof input.email === 'string' ? input.email.trim() : '';
  if (email && (email.length > 254 || !emailPattern.test(email))) {
    throw new HttpError(422, 'invalid_support_email', 'Enter a valid contact email.');
  }

  const resultRef = typeof input.resultRef === 'string' ? input.resultRef.trim().toLowerCase() : '';
  if (resultRef && !uuidPattern.test(resultRef)) {
    throw new HttpError(422, 'invalid_result_reference', 'Enter a valid Studio result reference or leave it blank.');
  }
  return { topic, category, message, email: email || null, resultRef: resultRef || null };
}

export async function submitSupport(db, session, input, { clientIp, rateLimitSecret } = {}) {
  const support = validateSupport(input);
  const ticket = crypto.randomUUID();
  const token = newToken();
  const address = typeof clientIp === 'string' && /^[0-9a-f:.]{3,45}$/i.test(clientIp) ? clientIp.toLowerCase() : null;
  const [tokenHash, emailHash, addressHash] = await Promise.all([
    digest('support-status', token),
    support.email ? digest('support-email', support.email.toLowerCase()) : null,
    address ? digest('support-address', (rateLimitSecret ?? '') + ':' + address) : null,
  ]);
  const now = Date.now();
  const { guest, account } = walletIds(session);
  // The quota check and insert are a single write, including across Worker isolates.
  const saved = await db.prepare(`
    INSERT INTO support_cases
      (id, token_hash, topic, category, message, email, email_hash, address_hash,
       session_id, wallet_id, result_ref, created_at, updated_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12
    WHERE (SELECT COUNT(*) FROM support_cases WHERE session_id = ?9 AND created_at >= ?13) < 10
      AND (?7 IS NULL OR (SELECT COUNT(*) FROM support_cases WHERE email_hash = ?7 AND created_at >= ?13) < 16)
      AND (?8 IS NULL OR (SELECT COUNT(*) FROM support_cases WHERE address_hash = ?8 AND created_at >= ?13) < 40)
    RETURNING status
  `).bind(
    ticket, tokenHash, support.topic, support.category, support.message, support.email, emailHash,
    addressHash, session.id, account ?? guest, support.resultRef, now, now - day,
  ).first();
  if (!saved) throw new HttpError(429, 'support_rate_limit', 'Too many requests. Try again tomorrow.');
  return { ticket, token, status: saved.status };
}

export async function ticketStatus(db, input) {
  const ticket = typeof input?.ticket === 'string' ? input.ticket.trim().toLowerCase() : '';
  const token = typeof input?.token === 'string' ? input.token.trim() : '';
  if (uuidPattern.test(ticket) && tokenPattern.test(token)) {
    const tokenHash = await digest('support-status', token);
    const row = await db.prepare(`
      SELECT status, operator_reply, updated_at
      FROM support_cases WHERE id = ? AND token_hash = ?
    `).bind(ticket, tokenHash).first();
    if (row) return { ticket, status: row.status, reply: row.operator_reply, updatedAt: row.updated_at };
  }
  throw new HttpError(404, 'ticket_not_found', 'The case reference or private tracking code is incorrect.');
}

export async function requireUnrestricted(db, session) {
  const { guest, account } = walletIds(session);
  const restriction = await db.prepare(`
    SELECT status FROM moderation_restrictions WHERE wallet_id IN (?, ?)
    ORDER BY CASE status WHEN 'terminated' THEN 3 WHEN 'suspended' THEN 2 ELSE 1 END DESC
    LIMIT 1
  `).bind(guest, account).first();
  if (restriction) {
    throw new HttpError(403, 'account_restricted', 'Studio access is restricted. Contact support or submit an appeal.', {
      restriction: restriction.status,
    });
  }
}

export async function requireAvailableResult(db, jobId) {
  const removed = await db.prepare('SELECT 1 FROM moderation_removals WHERE job_id = ?').bind(jobId).first();
  if (removed) throw new HttpError(410, 'result_removed', 'This result was removed under the Content Safety Policy.');
}
