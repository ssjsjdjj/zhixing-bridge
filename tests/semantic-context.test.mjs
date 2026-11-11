import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSemanticTasks, validateSemanticResponse, applySemanticAudit } from '../dist/semantic-audit.mjs';

function setup({ appendix = true, optional = false, quality } = {}) {
  const notice = `申报通知\n1. 项目说明书必须说明项目目标和技术方案。\n项目目标须减少能耗，技术方案不得采集身份信息。\n${optional ? '附录可选，无需一并核验。' : '提交的附录必须与项目说明书一并核验，正文与附录信息须一致。'}`;
  const project = { id: 'p', name: '项目说明书.txt', text: '项目说明书\n项目目标：减少设备能耗。\n技术方案：采集匿名电流数据，统计空转时段。' };
  const documents = [project, ...(appendix ? [{ id: 'a', name: '实施附录.txt', text: '实施附录\n实际采集姓名与证件号码并长期保留。', ...(quality ? { quality } : {}) }] : []), { id: 'u', name: '日记.txt', text: '与项目无关的日记内容。' }];
  const analysis = { requirements: [{ id: 'r', label: '项目说明书', contentStatus: 'pass', contentRevision: 'rev1', evidence: [{ source: '通知原文', line: 2, quote: notice.split('\n')[1] }], matchedDocuments: [{ id: 'p', name: project.name }], contentChecks: [], candidateAudits: [{ documentId: 'p', status: 'pass', checks: [] }] }] };
  return { notice, documents, analysis, catalog: buildSemanticTasks(analysis, { notice, documents }) };
}
function response(catalog) {
  return { judgments: catalog.tasks.map(task => ({ taskId: task.id, status: 'supported', noticeEvidenceIds: [task.noticeEvidenceIds[0]], materialEvidenceIds: [task.materialEvidenceIds.find(id => catalog.references[id].line === (task.kind === 'goal' ? 2 : 3))] })) };
}

test('repeated constraints combine per kind and retain every explicit notice line', () => {
  const { catalog } = setup();
  assert.equal(catalog.tasks.length, 2);
  for (const task of catalog.tasks) {
    assert.deepEqual(task.noticeEvidenceIds, ['N2', 'N3', 'N4']);
    assert.ok(task.obligation.includes('不得采集身份信息'));
    assert.deepEqual(task.contextDocumentIds, ['a']);
    assert.ok(task.contextEvidenceIds.includes('D1L2'));
  }
  assert.ok(!Object.values(catalog.references).some(ref => ref.source === '日记.txt'));
});

test('explicitly required annex citations bind alongside primary text without replacing it', () => {
  const { catalog } = setup(), value = response(catalog);
  value.judgments[1].status = 'contradicted';
  value.judgments[1].materialEvidenceIds.push('D1L2');
  const result = validateSemanticResponse(value, catalog);
  assert.ok(result.judgments[1].evidence.some(ref => ref.source === '实施附录.txt'));
  for (const status of ['supported', 'contradicted', 'insufficient']) {
    const onlyAnnex = response(catalog);
    onlyAnnex.judgments[0] = { ...onlyAnnex.judgments[0], status, materialEvidenceIds: ['D1L2'] };
    assert.throws(() => validateSemanticResponse(onlyAnnex, catalog), /当前候选正文/);
  }
});

test('optional annexes and unrelated sources cannot be borrowed as semantic evidence', () => {
  const { catalog } = setup({ optional: true });
  assert.ok(catalog.tasks.every(task => !task.contextEvidenceIds.length));
  assert.ok(!Object.values(catalog.references).some(ref => ref.source === '实施附录.txt'));
  const value = response(catalog);
  value.judgments[0].materialEvidenceIds.push('D1L2');
  assert.throws(() => validateSemanticResponse(value, catalog));
});

test('uncertain required annex OCR prevents confirming the main document', () => {
  const data = setup({ quality: { status: 'low' } });
  const judged = validateSemanticResponse(response(data.catalog), data.catalog);
  const result = applySemanticAudit(data.analysis, data.catalog, judged);
  assert.equal(result.semanticAudit.status, 'review');
  assert.ok(result.semanticAudit.tasks.every(task => task.reason === 'LOW_OCR_CONTEXT'));
});

test('a supported goal cannot borrow a method, and newline bodies belong to their own section', () => {
  const data = setup(), wrong = response(data.catalog);
  wrong.judgments[0].materialEvidenceIds = [data.catalog.tasks[1].primarySectionEvidenceIds[0]];
  assert.throws(() => validateSemanticResponse(wrong, data.catalog), /当前栏目正文/);
  data.documents[0].text = '项目说明书\n项目目标：\n减少设备空转能耗。\n技术方案：\n采集匿名电流并统计空转时段。';
  data.catalog = buildSemanticTasks(data.analysis, data);
  assert.deepEqual(data.catalog.tasks[0].primarySectionEvidenceIds, ['D0L3']);
  assert.deepEqual(data.catalog.tasks[1].primarySectionEvidenceIds, ['D0L5']);
  const value = response(data.catalog);
  value.judgments[0].materialEvidenceIds = ['D0L3'];
  value.judgments[1].materialEvidenceIds = ['D0L5'];
  assert.equal(validateSemanticResponse(value, data.catalog).judgments.length, 2);
});
