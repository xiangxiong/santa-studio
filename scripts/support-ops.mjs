import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const statuses = new Set(['received', 'in_review', 'resolved']);
const restrictions = new Set(['restricted', 'suspended', 'terminated']);
const categories = new Set(['sexual', 'violence', 'hate', 'child-safety', 'impersonation', 'intellectual-property', 'other']);
const [command, ...args] = process.argv.slice(2);

function value(input, label, max = 300) {
  if (typeof input !== 'string' || !input.trim() || input.length > max || input.includes('\0')) {
    throw new Error(`Enter a valid ${label}.`);
  }
  return "'" + input.trim().replaceAll("'", "''") + "'";
}

function caseId(input) {
  if (!uuid.test(input ?? '')) throw new Error('Enter the exact case reference.');
  return value(input.toLowerCase(), 'case reference');
}

function query(command, args) {
  switch (command) {
    case 'list':
      return `SELECT id, topic, category, status, result_ref,
                     datetime(created_at / 1000, 'unixepoch') AS received_at
              FROM support_cases
              WHERE status != 'resolved'
              ORDER BY created_at
              LIMIT 50;`;
    case 'view':
      return `SELECT sc.id, sc.topic, sc.category, sc.message, sc.email, sc.status, sc.operator_reply,
                     sc.result_ref, gj.wallet_id AS result_wallet
              FROM support_cases sc
              LEFT JOIN generation_jobs gj ON gj.id = sc.result_ref
              WHERE sc.id = ${caseId(args[0])};`;
    case 'reply': {
      const [ticket, status, file] = args;
      if (!statuses.has(status) || !file) throw new Error('Usage: reply <case ID> <status> <reply text file>');
      const reply = value(readFileSync(file, 'utf8'), 'case reply', 2000);
      return `UPDATE support_cases
              SET status = ${value(status, 'status')}, operator_reply = ${reply}, updated_at = ${Date.now()}
              WHERE id = ${caseId(ticket)} RETURNING id, status;`;
    }
    case 'restrict-result': {
      const [ticket, status, reason] = args;
      if (!restrictions.has(status)) {
        throw new Error('Usage: restrict-result <case ID> <restricted|suspended|terminated> <reason>');
      }
      return `INSERT INTO moderation_restrictions (wallet_id, status, reason, updated_at)
              SELECT gj.wallet_id, ${value(status, 'restriction')}, ${value(reason, 'reason')}, ${Date.now()}
              FROM support_cases sc JOIN generation_jobs gj ON gj.id = sc.result_ref
              WHERE sc.id = ${caseId(ticket)}
              ON CONFLICT(wallet_id) DO UPDATE SET status = excluded.status, reason = excluded.reason, updated_at = excluded.updated_at
              RETURNING wallet_id, status;`;
    }
    case 'clear-restriction':
      return `DELETE FROM moderation_restrictions WHERE wallet_id = ${value(args[0], 'exact wallet ID')}
              RETURNING wallet_id;`;
    case 'forfeit-credits':
      return `UPDATE credits SET remaining = 0, expires_at = MIN(expires_at, ${Date.now()})
              WHERE wallet_id = ${value(args[1], 'exact wallet ID')}
                AND EXISTS (
                  SELECT 1 FROM support_cases sc
                  JOIN generation_jobs gj ON gj.id = sc.result_ref
                  JOIN moderation_restrictions mr ON mr.wallet_id = gj.wallet_id
                  WHERE sc.id = ${caseId(args[0])} AND sc.status = 'resolved'
                    AND gj.wallet_id = credits.wallet_id AND mr.status = 'terminated'
                )
              RETURNING id, kind;`;
    case 'remove-result': {
      const [ticket, reason] = args;
      return `INSERT INTO moderation_removals (job_id, reason, removed_at)
              SELECT gj.id, ${value(reason, 'reason')}, ${Date.now()}
              FROM support_cases sc JOIN generation_jobs gj ON gj.id = sc.result_ref
              WHERE sc.id = ${caseId(ticket)}
              ON CONFLICT(job_id) DO NOTHING
              RETURNING job_id;`;
    }
    case 'block-term': {
      const [term, category] = args;
      if (!categories.has(category)) throw new Error('Enter a valid moderation category.');
      return `INSERT INTO moderation_blocklist (term, category, active, updated_at)
              VALUES (${value(String(term ?? '').trim().toLowerCase(), 'blocklist term', 80)},
                      ${value(category, 'category')}, 1, ${Date.now()})
              ON CONFLICT(term) DO UPDATE SET category = excluded.category, active = 1, updated_at = excluded.updated_at
              RETURNING term, category;`;
    }
    case 'unblock-term':
      return `UPDATE moderation_blocklist SET active = 0, updated_at = ${Date.now()}
              WHERE term = ${value(String(args[0] ?? '').trim().toLowerCase(), 'blocklist term', 80)}
              RETURNING term;`;
    default:
      throw new Error('Usage: node scripts/support-ops.mjs <list|view|reply|restrict-result|clear-restriction|forfeit-credits|remove-result|block-term|unblock-term> [args]');
  }
}

try {
  const sql = query(command, args);
  const wranglerArgs = ['--yes', 'wrangler@4.171.0', 'd1', 'execute', 'santa-studio-db', '--remote'];
  if (command === 'list' || command === 'view') {
    // Wrangler's bulk file import does not return SELECT rows.
    const result = spawnSync('npx', [...wranglerArgs, '--command', sql], { cwd: root, stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } else {
    const temporary = mkdtempSync(join(tmpdir(), 'santa-support-'));
    try {
      const file = join(temporary, 'command.sql');
      writeFileSync(file, sql, { mode: 0o600 });
      const result = spawnSync('npx', [...wranglerArgs, '--file', file], { cwd: root, stdio: 'inherit' });
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
