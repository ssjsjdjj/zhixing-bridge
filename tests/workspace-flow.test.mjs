import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCase, SAMPLE_NOTICE, SAMPLE_DOCUMENTS, buildDraft } from '../dist/engine.mjs';
import { reconcileDraft } from '../dist/workspace-flow.mjs';

test('reanalysis preserves manual fields but rebuilds attachment status', () => {
  const original = analyzeCase({ notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS });
  const draft = buildDraft(original, { phone: '13900000000', teamName: '我的手填队名' });
  const next = structuredClone(original);
  next.requirements[0].status = 'missing';
  next.requirements[0].matchedDocuments = [];
  const result = reconcileDraft(next, draft, original);
  assert.equal(result.fields.phone, '13900000000');
  assert.equal(result.fields.teamName, '我的手填队名');
  assert.deepEqual(result.pendingConfirmations, []);
  assert.equal(result.attachments[0].status, 'missing');
});

test('changed source values require renewed confirmation without losing the edit', () => {
  const original = analyzeCase({ notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS });
  const draft = buildDraft(original, { phone: '13900000000' });
  const next = structuredClone(original);
  next.fieldCandidates.phone = [{ value: '13800000000' }];
  const result = reconcileDraft(next, draft, original);
  assert.equal(result.fields.phone, '13900000000');
  assert.deepEqual(result.pendingConfirmations, ['phone']);
  assert.ok(!result.manualOverrides.includes('phone'));
  const repeated = reconcileDraft(next, result, next);
  assert.deepEqual(repeated.pendingConfirmations, ['phone']);
});

test('unmodified fields follow the latest source instead of stale automatic values', () => {
  const original = analyzeCase({ notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS });
  const draft = buildDraft(original);
  const next = structuredClone(original);
  next.profile.name = '新的示例姓名';
  const result = reconcileDraft(next, draft, original);
  assert.equal(result.fields.name, '新的示例姓名');
  assert.deepEqual(result.manualOverrides, []);
});
