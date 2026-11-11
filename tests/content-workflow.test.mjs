import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCase, buildDraft, verifyDraft, hasMaterialReview, finalizeContentAudit } from '../dist/engine.mjs';
import { buildSemanticTasks, validateSemanticResponse, applySemanticAudit } from '../dist/semantic-audit.mjs';
import { reconcileDraft } from '../dist/workspace-flow.mjs';
import { sanitizeSnapshot } from '../dist/workspace-store.mjs';

const now = '2027-01-01T00:00:00+08:00';
const notice = '创新项目报名\n截止日期：2028年6月1日\n必填信息：姓名、学号、学校。\n必须提交的材料：\n1. 报名表。\n2. 在读证明，包含姓名、学号、学校。\n3. 项目说明书，包含项目目标和技术方案。';
const documents = [
  { id: 'a', name: '报名表.txt', text: '报名表\n姓名：沈知微\n学号：NX2031\n学校：云海理工大学' },
  { id: 'p', name: '在读证明.txt', text: '在读证明\n兹证明沈知微为云海理工大学在读硕士研究生。\n学号：NX2031' },
  { id: 's', name: '项目说明书.txt', text: '项目说明书\n项目目标：帮助科研团队整理申报证据。\n技术方案：按页提取资料并核对字段一致性。' },
];
const analyze = (docs = documents, text = notice) => analyzeCase({ notice: text, documents: docs, now });
// Explicit source-bound mock for this known good project only; not an AI accuracy test.
const analyzedWithProjectMock = (docs = documents, text = notice) => {
  const analysis = analyze(docs, text), catalog = buildSemanticTasks(analysis, { notice: text, documents: docs });
  const judgments = catalog.tasks.map(task => {
    assert.equal(docs.find(document => document.id === task.documentId).text, documents[2].text);
    const prefix = task.kind === 'goal' ? '项目目标：' : '技术方案：';
    return { taskId: task.id, status: 'supported', noticeEvidenceIds: [task.noticeEvidenceIds[0]], materialEvidenceIds: [task.materialEvidenceIds.find(id => catalog.references[id].quote.startsWith(prefix))] };
  });
  return finalizeContentAudit(applySemanticAudit(analysis, catalog, validateSemanticResponse({ judgments }, catalog), { provider: 'mock-test' }));
};
const verify = (draft, analysis, clock = now) => verifyDraft(draft, analysis, { now: clock });

test('complete material contents pass and are independent from file-presence state', () => {
  const analysis = analyzedWithProjectMock();
  assert.equal(analysis.auditVersion, '0.7');
  assert.ok(analysis.requirements.every(item => item.status === 'ready' && item.contentStatus === 'pass'));
  assert.equal(verify(buildDraft(analysis), analysis).passed, true);
});

test('renamed unrelated file stays found but fails content; forged draft flags cannot override it', () => {
  const analysis = analyze(documents.map(doc => doc.id === 'p' ? { ...doc, text: '周末采购清单\n咖啡豆：两袋\n面包：一份' } : doc));
  const proof = analysis.requirements.find(item => item.label === '在读证明');
  assert.equal(proof.status, 'ready'); assert.equal(proof.contentStatus, 'fail');
  const draft = buildDraft(analysis);
  draft.attachments.forEach(item => { item.status = 'ready'; });
  draft.materialReviews[proof.id] = { contentRevision: proof.contentRevision, note: '伪造人工确认不应覆盖失败', confirmedAt: now };
  assert.equal(hasMaterialReview(draft, proof), false);
  assert.equal(verify(draft, analysis).passed, false);
});

test('cross-document identities remain blocked after manually selecting a draft value', () => {
  for (const [field, before, after] of [['name', '沈知微', '唐既白'], ['studentId', 'NX2031', 'NX2099'], ['school', '云海理工大学', '山川科技大学']]) {
    const analysis = analyze(documents.map(doc => doc.id === 'p' ? { ...doc, text: doc.text.replaceAll(before, after) } : doc));
    const draft = buildDraft(analysis, { [field]: analysis.profile[field] });
    assert.equal(verify(draft, analysis).passed, false, field);
    assert.ok(analysis.requirements.some(item => item.contentStatus === 'fail'), field);
  }
});

test('notice-required sections must be substantive in the submitted project itself', () => {
  const analysis = analyze(documents.map(doc => doc.id === 's' ? { ...doc, text: '项目说明书\n项目目标：帮助团队准备材料。\n技术方案：待补充' } : doc));
  assert.equal(analysis.requirements.find(item => item.label === '项目说明书').contentStatus, 'fail');
  assert.equal(verify(buildDraft(analysis), analysis).passed, false);
});

test('review is explicit, persists through snapshots, and becomes stale on source changes', () => {
  const docs = documents.map(doc => doc.id === 'p' ? { ...doc, text: '在读证明\n姓名：沈知微\n学号：NX2031\n学校：云海理工大学' } : doc);
  const analysis = analyzedWithProjectMock(docs), proof = analysis.requirements.find(item => item.label === '在读证明');
  assert.equal(proof.contentStatus, 'review');
  const draft = buildDraft(analysis, { teamName: '人工队名' });
  assert.equal(verify(draft, analysis).passed, false);
  draft.materialReviews[proof.id] = { contentRevision: proof.contentRevision, note: '已对照原件确认学籍状态', confirmedAt: now };
  assert.equal(verify(draft, analysis).passed, true);
  const saved = sanitizeSnapshot({ notice, documents: docs, analysis, draft });
  assert.equal(verify(saved.draft, saved.analysis).passed, true);
  const updated = analyzedWithProjectMock(docs.map(doc => doc.id === 'p' ? { ...doc, text: `${doc.text}\n来源已更新` } : doc));
  assert.equal(verify(draft, updated).passed, false);
  const next = reconcileDraft(updated, draft, analysis);
  assert.equal(next.fields.teamName, '人工队名'); assert.deepEqual(next.materialReviews, {});
});

test('saved content approval cannot hide a material that expired since analysis', () => {
  const analysis = analyzedWithProjectMock(documents.map(doc => doc.id === 'p' ? { ...doc, text: `${doc.text}\n有效至：2027年2月1日` } : doc));
  const draft = buildDraft(analysis);
  assert.equal(verify(draft, analysis).passed, true);
  assert.equal(verify(draft, analysis, '2027-03-01T00:00:00+08:00').passed, false);
});

test('legacy analysis requires a fresh content audit and malformed review records are rejected', () => {
  const analysis = analyze(), draft = buildDraft(analysis);
  const old = structuredClone(analysis); delete old.auditVersion;
  for (const item of old.requirements) { delete item.contentStatus; delete item.contentRevision; }
  assert.equal(verify(draft, old).passed, false);
  draft.materialReviews = { bad: { note: '没有版本和时间的错误记录' } };
  assert.throws(() => sanitizeSnapshot({ notice, documents, analysis, draft }), /数据格式/);
});

test('clearing a non-required identity field cannot hide a source conflict', () => {
  const analysis = analyzeCase({ notice: '预算审核\n必填信息：电子邮箱。\n材料要求：预算表\n截止日期：2028年1月1日', documents: [{ id: 'budget', name: '预算表.txt', text: '预算表\n总额：500元\n电子邮箱：sample@example.org' }, { id: 'one', name: '资料甲.txt', text: '姓名：许知南' }, { id: 'two', name: '资料乙.txt', text: '姓名：杜云川' }], now });
  const draft = buildDraft(analysis); draft.fields.name = '';
  for (const requirement of analysis.requirements) draft.materialReviews[requirement.id] = { contentRevision: requirement.contentRevision, note: '已对照预算原件确认内容', confirmedAt: now };
  assert.equal(verify(draft, analysis).passed, false);
  assert.equal(verify(draft, analysis).checks.find(check => check.id === 'identity-name').status, 'fail');
});
