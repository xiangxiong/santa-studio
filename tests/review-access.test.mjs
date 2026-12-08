import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { handleReviewApi } from '../worker/review-api.mjs';

const origin = 'https://studio.example.test';
const queuePath = '/api/admin/family-review';
const reviewer = { verified: true, walletId: 'u:reviewer@example.test', email: 'reviewer@example.test' };
const config = { googleAuth: {}, reviewers: new Set(['reviewer-subject']), kie: { manual: true }, reviewBucket: {} };

function call(db, session, values, path, input) {
  const url = new URL(path, origin);
  const request = new Request(url, input === undefined ? undefined : {
    method: 'POST', body: JSON.stringify(input), headers: { 'Content-Type': 'application/json' },
  });
  return handleReviewApi(db, session, values, request, url, input, new Headers());
}

function accountLookup(expectedWallet, subject) {
  return {
    prepare(query) {
      assert.match(query, /SELECT subject FROM studio_google_accounts WHERE wallet_id/);
      return { bind(wallet) {
        assert.equal(wallet, expectedWallet);
        return { first: async () => ({ subject }) };
      } };
    },
  };
}

test('review media and approvals require an allowlisted Google subject before reaching generation', async () => {
  const job = `${queuePath}/${randomUUID()}`;
  const sameEmailWithoutGoogle = { ...reviewer, walletId: null };
  await assert.rejects(call({}, sameEmailWithoutGoogle, config, `${job}/media/input/0`), { status: 401 });

  const nonReviewer = { ...reviewer, walletId: 'g:another-account' };
  const otherSubject = accountLookup(nonReviewer.walletId, 'another-account');
  await assert.rejects(call(otherSubject, nonReviewer, config, `${job}/media/output/0`), { status: 403 });
  await assert.rejects(call(otherSubject, nonReviewer, config, `${job}/decision`, { stage: 'input', decision: 'approve' }), { status: 403 });

  const reviewerSubject = accountLookup(reviewer.walletId, 'reviewer-subject');
  await assert.rejects(call(reviewerSubject, reviewer, { ...config, reviewers: new Set() }, queuePath), { status: 403 });
  await assert.rejects(call(reviewerSubject, reviewer, config, `${job}/decision`, { stage: 'processing', decision: 'approve' }), { status: 422 });
  await assert.rejects(call(reviewerSubject, reviewer, { ...config, kie: null }, queuePath), { status: 503 });
});
