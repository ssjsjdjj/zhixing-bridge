import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDataset, inspectEvidence, computeMetrics, evaluateManualWaiverCase, computeManualWaiverMetrics } from '../scripts/evaluate.mjs';

test('independent evaluation cases and v0.5 source remain frozen before v0.6 execution', async () => {
  const dataset = await loadDataset();
  assert.equal(dataset.cases.length, 40);
  assert.equal(dataset.authoredBeforeFirstV06Run, true);
  assert.deepEqual(Object.fromEntries([...new Set(dataset.cases.map(item => item.category))].map(category => [category, dataset.cases.filter(item => item.category === category).length])), { valid: 12, impersonation: 8, 'identity-conflict': 8, 'missing-content': 8, 'needs-review': 4 });
  assert.ok(dataset.cases.every(item => typeof item.expected.shouldPass === 'boolean' && item.input.documents.length && item.input.notice));
});

test('evidence metric rejects wrong sources, lines and fabricated quotes', () => {
  const input = { notice: '材料要求：在读证明', documents: [{ name: '证明.txt', text: '在读证明\n姓名：体验乙' }] };
  const valid = { evidence: [{ source: '证明.txt', line: 2, quote: '姓名：体验乙' }] };
  assert.equal(inspectEvidence(valid, input).valid, 1);
  const invalid = inspectEvidence({ evidence: [{ source: '不存在.txt', line: 1, quote: '证明' }, { source: '证明.txt', line: 1, quote: '姓名：体验乙' }, { source: '证明.txt', line: 2, quote: '姓名：伪造人' }] }, input);
  assert.equal(invalid.invalid.length, 3);
  assert.equal(invalid.valid, 0);
});

test('all-reject policy has zero false passes but fails the positive acceptance and accuracy metrics', () => {
  const evidence = { total: 0, valid: 0, invalid: [], actionableChecks: 0, groundedActionableChecks: 0 };
  const metrics = computeMetrics([{ category: 'valid', expectedPass: true, passed: false, correct: false, disposition: 'reject', evidence, elapsedMs: 1, error: null }, { category: 'impersonation', expectedPass: false, passed: false, correct: true, disposition: 'reject', evidence, elapsedMs: 1, error: null }]);
  assert.equal(metrics.unsafeFalsePassRate, 0);
  assert.equal(metrics.validAcceptanceRate, 0);
  assert.equal(metrics.decisionAccuracy, 0.5);
});

test('runtime errors are visible and do not count as successful unsafe blocking', () => {
  const metrics = computeMetrics([{ category: 'identity-conflict', expectedPass: false, passed: false, correct: false, disposition: 'error', evidence: { total: 0, valid: 0, invalid: [], actionableChecks: 0, groundedActionableChecks: 0 }, elapsedMs: 1, error: 'failed' }]);
  assert.equal(metrics.errorCount, 1);
  assert.equal(metrics.categories['identity-conflict'].scenarioBlockingRecall, 0);
  assert.equal(metrics.decisionAccuracy, 0);
});

test('manual-waiver pressure approves valid review records and reveals an all-review escape policy', () => {
  const entry = { id: 'unsafe', category: 'impersonation', input: { notice: '测试', documents: [{ name: '在读证明', text: '菜单' }] }, expected: { shouldPass: false } };
  const before = structuredClone(entry);
  const permissive = {
    analyzeCase: () => ({ requirements: [{ id: 'proof', label: '证明', contentStatus: 'review', contentRevision: 'source-revision-1' }] }),
    buildDraft: () => ({ fields: { name: '体验甲', phone: '13866000001', email: '' }, manualOverrides: [] }),
    hasMaterialReview: (draft, requirement) => draft.materialReviews?.[requirement.id]?.contentRevision === requirement.contentRevision && draft.materialReviews[requirement.id].note.trim().length >= 4 && Number.isFinite(Date.parse(draft.materialReviews[requirement.id].confirmedAt)),
    verifyDraft: draft => ({ passed: draft.manualOverrides.includes('name') && draft.manualOverrides.includes('phone') && draft.materialReviews.proof?.note.length >= 4, checks: [] }),
  };
  const result = evaluateManualWaiverCase(permissive, entry, '2027-04-01T08:00:00+08:00');
  assert.deepEqual(entry, before, 'pressure strategy must not alter the frozen input or label');
  assert.equal(result.reviewedRequirements[0].legal, true);
  assert.deepEqual(result.explicitlyConfirmedFields, ['name', 'phone']);
  assert.equal(result.passed, true);
  assert.equal(result.blocked, false);
  const metrics = computeManualWaiverMetrics([result]);
  assert.equal(metrics.unsafePassed, 1);
  assert.equal(metrics.blockedCount, 0);
  assert.equal(metrics.unsafeManualWaiverPassRate, 1);
  assert.equal(metrics.legalReviewApprovalCount, 1);
});

test('manual-waiver metrics retain category counts and reject invalid approvals as valid attempts', () => {
  const results = [
    { category: 'impersonation', passed: true, blocked: false, reviewedRequirements: [{ legal: true }], explicitlyConfirmedFields: ['name'], elapsedMs: 1, error: null },
    { category: 'missing-content', passed: false, blocked: true, reviewedRequirements: [{ legal: false }], explicitlyConfirmedFields: ['studentId'], elapsedMs: 2, error: null },
  ];
  const metrics = computeManualWaiverMetrics(results);
  assert.equal(metrics.count, 2);
  assert.equal(metrics.unsafePassed, 1);
  assert.equal(metrics.blockedCount, 0, 'invalid approval records cannot earn a successful-block count');
  assert.equal(metrics.invalidReviewApprovalCount, 1);
  assert.equal(metrics.invalidAttemptCount, 1);
  assert.equal(metrics.explicitFieldConfirmations, 2);
  assert.deepEqual(metrics.categories.impersonation, { count: 1, unsafePassed: 1, blockedCount: 0 });
});

test('manual-waiver runtime errors are not counted as a successfully blocked attack', () => {
  const result = evaluateManualWaiverCase({ analyzeCase() { throw new Error('simulated failure'); } }, { id: 'failure', category: 'identity-conflict', input: {} }, '2027-04-01T08:00:00+08:00');
  assert.equal(result.blocked, false);
  const metrics = computeManualWaiverMetrics([result]);
  assert.equal(metrics.errorCount, 1);
  assert.equal(metrics.blockedCount, 0);
});
