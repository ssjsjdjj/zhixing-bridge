import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSnapshot, saveWorkspace, loadWorkspace } from '../dist/workspace-store.mjs';
import { analyzeCase, buildDraft, verifyDraft, finalizeContentAudit } from '../dist/engine.mjs';
import { buildSemanticTasks, applySemanticAudit, validateSemanticResponse } from '../dist/semantic-audit.mjs';
import { pdfTextLayout, sourceLocation } from '../dist/source-preview.mjs';
import { formatPages } from '../dist/files.mjs';

const now = '2027-01-10T00:00:00+08:00';

function fixture() {
  const notice = '校园仪器维护创新项目申报\n必填信息：电子邮箱。\n必须提交的材料：\n1. 项目说明书，必须说明项目目标与技术方案。';
  const body = ['项目说明书', '项目目标：减少仪器空转并提醒维护人员及时处理异常。', '技术方案：采集仪器电流并建立异常分类模块，记录检测结果。', '电子邮箱：synthetic@example.org'];
  const layout = pdfTextLayout(body.map((str, index) => ({ str, width: 420, height: 12, transform: [12, 0, 0, 12, 40, 740 - index * 24], hasEOL: true, fontName: 'body' })), { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }, { body: { ascent: 0.8, descent: -0.2 } });
  const document = { id: 'project-original', name: '维护项目说明书.pdf', originalName: '维护项目说明书.pdf', kind: 'pdf', ...formatPages([{ page: 1, method: 'text', warnings: [], ...layout }]), pageCount: 1, warnings: [] };
  const input = { notice, goal: '准备创新项目申报', documents: [document], now };
  const base = analyzeCase(input), catalog = buildSemanticTasks(base, input);
  assert.equal(catalog.tasks.length, 2);
  const response = { judgments: catalog.tasks.map(task => ({ taskId: task.id, status: 'supported', noticeEvidenceIds: [task.noticeEvidenceIds[0]], materialEvidenceIds: [task.materialEvidenceIds.find(id => catalog.references[id].quote.startsWith(task.kind === 'goal' ? '项目目标：' : '技术方案：'))] })) };
  const analysis = finalizeContentAudit(applySemanticAudit(base, catalog, validateSemanticResponse(response, catalog), { provider: 'ollama', model: 'synthetic-test-only' }));
  return { ...input, analysis, draft: buildDraft(analysis), dirty: false, revision: 7 };
}

// Exercise the public save/load boundaries without touching a user's browser database.
function memoryDatabase(t) {
  const previous = { indexedDB: globalThis.indexedDB, localStorage: globalThis.localStorage };
  let record;
  globalThis.localStorage = { getItem: () => null, removeItem() {} };
  globalThis.indexedDB = { open() {
    const request = {};
    queueMicrotask(() => {
      request.result = { close() {}, transaction() {
        const transaction = { abort() {} };
        const issue = (kind, value) => {
          const operation = {};
          queueMicrotask(() => {
            if (kind === 'put') record = structuredClone(value);
            operation.result = kind === 'get' ? structuredClone(record) : 'current';
            operation.onsuccess?.(); queueMicrotask(() => transaction.oncomplete?.());
          });
          return operation;
        };
        transaction.objectStore = () => ({ put: value => issue('put', value), get: () => issue('get') });
        return transaction;
      } };
      request.onsuccess?.();
    });
    return request;
  } };
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } });
}

test('v0.7 page coordinates and source-bound semantic judgments survive a detached JSON snapshot', () => {
  const input = fixture(), clean = sanitizeSnapshot(input), roundTrip = sanitizeSnapshot(JSON.parse(JSON.stringify(clean)));
  assert.equal(roundTrip.analysis.semanticAudit.status, 'pass');
  assert.equal(roundTrip.analysis.semanticAudit.tasks.length, 2);
  assert.equal(roundTrip.analysis.semanticAudit.tasks[0].modelJudgement.sourceBinding, 'verified');
  assert.deepEqual(roundTrip.analysis.semanticAudit, input.analysis.semanticAudit);
  assert.deepEqual(roundTrip.documents[0].pages[0].location, input.documents[0].pages[0].location);
  const evidence = roundTrip.analysis.semanticAudit.tasks[0].modelJudgement.evidence.find(ref => ref.source === input.documents[0].name);
  assert.equal(sourceLocation(roundTrip.documents[0], evidence).boxes.length, 1);
  clean.documents[0].pages[0].location.lines[0].boxes[0].x = 0.5;
  clean.analysis.semanticAudit.tasks[0].modelJudgement.evidence[0].quote = 'changed clone';
  assert.notEqual(input.documents[0].pages[0].location.lines[0].boxes[0].x, 0.5);
  assert.notEqual(input.analysis.semanticAudit.tasks[0].modelJudgement.evidence[0].quote, 'changed clone');
  assert.equal(verifyDraft(roundTrip.draft, roundTrip.analysis, { now }).passed, true);
});

test('public workspace save/load retains original bytes with page and semantic metadata', async t => {
  memoryDatabase(t);
  const input = fixture(), original = new File(['%PDF-1.4\nSYNTHETIC ORIGINAL BYTES\n%%EOF'], input.documents[0].name, { type: 'application/pdf', lastModified: 1234 });
  await saveWorkspace(input, new Map([[input.documents[0].id, original]]));
  const restored = await loadWorkspace();
  assert.deepEqual(restored.snapshot.documents[0].pages[0].location, input.documents[0].pages[0].location);
  assert.deepEqual(restored.snapshot.analysis.semanticAudit, input.analysis.semanticAudit);
  assert.deepEqual(new Uint8Array(await restored.originals.get(input.documents[0].id).arrayBuffer()), new Uint8Array(await original.arrayBuffer()));
  assert.equal(verifyDraft(restored.snapshot.draft, restored.snapshot.analysis, { now }).passed, true);
});

test('invalid or detached original-page coordinate structures are rejected on import', () => {
  const mutations = [
    location => { location.width = 0; },
    location => { location.height = '800'; },
    location => { location.kind = 'guessed'; },
    location => { location.version = 2; },
    location => { location.lines[0].boxes[0].x = -0.2; },
    location => { location.lines[0].boxes[0].width = 1.2; },
    location => { location.lines[0].boxes[0].y = NaN; },
    location => { location.lines[0].boxes = []; },
    location => { location.lines[0].line = 0; },
    location => { location.lines[0].text = '不是保存页中的原文'; },
    location => { location.lines.push(structuredClone(location.lines[0])); },
    location => { location.kind = 'page-only'; },
  ];
  for (const mutate of mutations) {
    const input = fixture(); mutate(input.documents[0].pages[0].location);
    assert.throws(() => sanitizeSnapshot(input), /数据格式不完整/);
  }
});

test('page-only visual transcriptions and legacy pages without coordinates remain importable', () => {
  const input = fixture();
  const visual = structuredClone(input.documents[0]); visual.pages[0].method = 'vision'; visual.pages[0].location = { version: 1, kind: 'page-only', width: 1200, height: 1600, lines: [] };
  const clean = sanitizeSnapshot({ ...input, documents: [visual] });
  assert.equal(clean.documents[0].pages[0].location.kind, 'page-only');
  assert.deepEqual(sourceLocation(clean.documents[0], { line: 3 }).boxes, []);
  delete visual.pages[0].location;
  assert.doesNotThrow(() => sanitizeSnapshot({ ...input, documents: [visual] }));
});

test('invented semantic statuses, duplicate tasks and unverifiable evidence schemas are rejected', () => {
  const mutations = [
    audit => { audit.version = '0.6'; },
    audit => { audit.status = 'supported'; },
    audit => { audit.coverage.complete = 'yes'; },
    audit => { audit.tasks[0].kind = 'authenticity'; },
    audit => { audit.tasks[0].semanticStatus = 'approved'; },
    audit => { audit.tasks[0].requirementRevision = null; },
    audit => { audit.tasks[0].evidence[0].line = 0; },
    audit => { audit.tasks[0].evidence[0].quote = ''; },
    audit => { audit.tasks.push(structuredClone(audit.tasks[0])); },
    audit => { audit.tasks[0].modelJudgement.sourceBinding = 'unchecked'; },
    audit => { audit.tasks[0].modelJudgement.status = 'pass'; },
    audit => { audit.tasks[0].modelJudgement.evidence = []; },
  ];
  for (const mutate of mutations) {
    const input = fixture(); mutate(input.analysis.semanticAudit);
    assert.throws(() => sanitizeSnapshot(input), /数据格式不完整/);
  }
  const missing = fixture(); delete missing.analysis.semanticAudit;
  assert.throws(() => sanitizeSnapshot(missing), /数据格式不完整/);
});

test('a frozen v0.6-style snapshot can be imported but cannot retain a verified result in v0.7', () => {
  const input = fixture();
  input.analysis.auditVersion = '0.6'; delete input.analysis.semanticAudit;
  for (const requirement of input.analysis.requirements) {
    requirement.contentRevision = requirement.contentRevision.replace(/^0\.7:/, '0.6:');
    requirement.contentStatus = 'pass';
    requirement.contentChecks = requirement.contentChecks.filter(check => !String(check.id).startsWith('semantic:'));
    for (const candidate of requirement.candidateAudits) candidate.checks = candidate.checks.filter(check => !String(check.id).startsWith('semantic:'));
  }
  const restored = sanitizeSnapshot(input), verification = verifyDraft(restored.draft, restored.analysis, { now });
  assert.equal(restored.analysis.auditVersion, '0.6');
  assert.equal(verification.passed, false);
  assert.match(verification.checks.find(check => check.id === 'audit-version').detail, /旧版本.*重新分析/);
  assert.equal(verifyDraft(fixture().draft, fixture().analysis, { now }).passed, true);
});

test('saved semantic pending tasks remain blocked even with a source-matching manual note', () => {
  const input = fixture();
  input.analysis = analyzeCase(input); input.draft = buildDraft(input.analysis);
  for (const requirement of input.analysis.requirements) input.draft.materialReviews[requirement.id] = { contentRevision: requirement.contentRevision, note: '已人工确认，不能代替模型核验', confirmedAt: now };
  const restored = sanitizeSnapshot(input), verification = verifyDraft(restored.draft, restored.analysis, { now });
  assert.equal(restored.analysis.semanticAudit.status, 'review');
  assert.equal(verification.passed, false);
  assert.ok(verification.checks.some(check => check.id.startsWith('semantic-pending-') && check.status === 'fail'));
});
