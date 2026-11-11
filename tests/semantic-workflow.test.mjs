/** Pure workflow tests with explicit synthetic semantic responses, not model accuracy tests. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCase, buildDraft, verifyDraft, canReviewMaterial, hasMaterialReview, finalizeContentAudit } from '../dist/engine.mjs';
import { buildSemanticTasks, validateSemanticResponse, applySemanticAudit } from '../dist/semantic-audit.mjs';
import { sanitizeSnapshot } from '../dist/workspace-store.mjs';

const now = '2030-01-02T10:00:00+08:00';
function fixture({ quality, proof = false } = {}) {
  const notice = `科研设备节能方案征集\n截止日期：2032年6月30日\n必填信息：姓名。\n必须提交材料：\n1. 项目说明书（必须阐明项目目标和技术方案）。${proof ? '\n2. 在读证明（须人工复核公章真实性）。' : ''}`;
  const documents = [
    { id: 'person', name: '个人信息.txt', text: '姓名：陈明溪' },
    { id: 'project', name: '项目说明书.txt', text: '项目说明书\n项目目标：减少实验仪器空转耗电并提醒维护。\n技术方案：读取电流信号，使用分类模块识别空转并生成维护提醒。', ...(quality ? { quality } : {}) },
    ...(proof ? [{ id: 'proof', name: '在读证明.txt', text: '在读证明\n姓名：陈明溪\n学校：远川大学\n兹证明该生现为本校注册在读研究生。\n学校公章' }] : []),
  ];
  return { notice, documents, analysis: analyzeCase({ notice, documents, now }) };
}
function judge(data, methodStatus) {
  const catalog = buildSemanticTasks(data.analysis, data);
  const response = { judgments: catalog.tasks.map(task => ({ taskId: task.id, status: task.kind === 'goal' ? 'supported' : methodStatus, noticeEvidenceIds: [task.noticeEvidenceIds[0]], materialEvidenceIds: [task.materialEvidenceIds.find(id => catalog.references[id].quote.startsWith(task.kind === 'goal' ? '项目目标：' : '技术方案：'))] })) };
  const validated = validateSemanticResponse(response, catalog);
  return { catalog, validated, analysis: finalizeContentAudit(applySemanticAudit(data.analysis, catalog, validated, { provider: 'mock-test' })) };
}
function reviewAll(analysis) {
  const draft = buildDraft(analysis);
  draft.materialReviews = Object.fromEntries(analysis.requirements.map(requirement => [requirement.id, { contentRevision: requirement.contentRevision, note: '流程测试：已对照原件作人工说明', confirmedAt: now }]));
  return draft;
}
const verify = (draft, analysis) => verifyDraft(draft, analysis, { now });

test('uncompleted semantic audit cannot be waived with valid-looking notes, including after snapshot restore', () => {
  const data = fixture(), requirement = data.analysis.requirements[0], draft = reviewAll(data.analysis);
  assert.equal(requirement.structuralContentStatus, 'pass');
  assert.equal(requirement.contentStatus, 'review');
  assert.equal(data.analysis.semanticAudit.status, 'review');
  assert.equal(canReviewMaterial(requirement), false);
  assert.equal(hasMaterialReview(draft, requirement), false);
  const result = verify(draft, data.analysis);
  assert.equal(result.passed, false);
  assert.ok(result.checks.some(check => check.id === `semantic-pending-${requirement.id}` && check.status === 'fail'));
  const restored = sanitizeSnapshot({ ...data, draft });
  assert.equal(verify(restored.draft, restored.analysis).passed, false);
});

test('valid synthetic contradicted and insufficient decisions stay hard failures through save and manual notes', () => {
  for (const status of ['contradicted', 'insufficient']) {
    const data = fixture(), { analysis } = judge(data, status), draft = reviewAll(analysis), requirement = analysis.requirements[0];
    assert.equal(requirement.structuralContentStatus, 'pass');
    assert.equal(requirement.contentStatus, 'fail');
    assert.ok(requirement.contentChecks.some(check => check.semanticStatus === status && check.hardBlock));
    assert.equal(canReviewMaterial(requirement), false);
    assert.equal(hasMaterialReview(draft, requirement), false);
    assert.equal(verify(draft, analysis).passed, false);
    const restored = sanitizeSnapshot({ notice: data.notice, documents: data.documents, analysis, draft });
    assert.equal(verify(restored.draft, restored.analysis).passed, false);
    const tampered = structuredClone(analysis); tampered.requirements[0].contentStatus = 'pass';
    const result = verify(draft, tampered);
    assert.equal(result.passed, false);
    assert.ok(result.checks.some(check => check.id === `content-integrity-${requirement.id}` && check.status === 'fail'));
  }
});

test('low-quality semantic input needs correction and reanalysis; notes cannot replace that step', () => {
  const data = fixture({ quality: { status: 'low' } }), { analysis } = judge(data, 'supported'), draft = reviewAll(analysis);
  assert.equal(analysis.semanticAudit.status, 'review');
  assert.ok(analysis.semanticAudit.tasks.every(task => task.reason === 'LOW_OCR_CONFIDENCE'));
  assert.equal(hasMaterialReview(draft, analysis.requirements[0]), false);
  assert.equal(verify(draft, analysis).passed, false);
  const corrected = fixture({ quality: { status: 'manual' } }), completed = judge(corrected, 'supported').analysis;
  assert.equal(completed.semanticAudit.status, 'pass');
  assert.equal(verify(buildDraft(completed), completed).passed, true);
});

test('signature authenticity review remains available after project semantics complete', () => {
  const data = fixture({ proof: true }), { analysis } = judge(data, 'supported');
  const requirement = analysis.requirements.find(requirement => requirement.label === '在读证明');
  assert.equal(requirement.contentStatus, 'review');
  assert.equal(canReviewMaterial(requirement), true);
  assert.equal(verify(buildDraft(analysis), analysis).passed, false);
  const draft = reviewAll(analysis);
  assert.equal(hasMaterialReview(draft, requirement), true);
  assert.equal(verify(draft, analysis).passed, true);
  assert.equal(analysis.semanticAudit.authenticity, 'not-assessed');
});

test('changed source invalidates old semantic judgments and old review notes until reanalysis', () => {
  const data = fixture(), old = judge(data, 'supported'), oldDraft = reviewAll(old.analysis);
  assert.equal(verify(oldDraft, old.analysis).passed, true);
  const documents = data.documents.map(document => document.id === 'project' ? { ...document, text: `${document.text}\n补充：维护提醒以每周统计为依据。` } : document);
  const changed = analyzeCase({ notice: data.notice, documents, now });
  assert.notEqual(changed.requirements[0].contentRevision, old.analysis.requirements[0].contentRevision);
  const stale = finalizeContentAudit(applySemanticAudit(changed, old.catalog, old.validated));
  assert.equal(stale.semanticAudit.status, 'review');
  assert.ok(stale.semanticAudit.tasks.every(task => task.reason === 'SOURCE_CHANGED'));
  assert.equal(hasMaterialReview(oldDraft, stale.requirements[0]), false);
  assert.equal(verify(oldDraft, stale).passed, false);
});
