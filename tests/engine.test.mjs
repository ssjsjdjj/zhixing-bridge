import test from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_NOTICE, SAMPLE_DOCUMENTS, analyzeCase, buildDraft, verifyDraft, finalizeContentAudit } from '../dist/engine.mjs';
import { buildSemanticTasks, validateSemanticResponse, applySemanticAudit } from '../dist/semantic-audit.mjs';

const completeProofText = '在读证明\n兹证明林知远为示例大学在读研究生。\n学号：2027000123';
const completeApplicationText = SAMPLE_DOCUMENTS[0].text.replace('个人信息', '报名表');
const beforeDeadline = '2027-01-01T00:00:00+08:00';
// Complete only the known sample project's semantic checks with an explicit mock so
// phone/deadline/field tests remain independent of provider inference availability.
const sample = extra => {
  const input = { notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS, now: beforeDeadline, ...extra };
  const analysis = analyzeCase(input), catalog = buildSemanticTasks(analysis, input);
  const judgments = catalog.tasks.map(task => {
    assert.equal(input.documents.find(document => document.id === task.documentId).text, SAMPLE_DOCUMENTS[2].text);
    const prefix = task.kind === 'goal' ? '项目目标：' : '技术方案：';
    return { taskId: task.id, status: 'supported', noticeEvidenceIds: [task.noticeEvidenceIds[0]], materialEvidenceIds: [task.materialEvidenceIds.find(id => catalog.references[id].quote.startsWith(prefix))] };
  });
  return finalizeContentAudit(applySemanticAudit(analysis, catalog, validateSemanticResponse({ judgments }, catalog), { provider: 'mock-test' }));
};
const reviewedDraft = analysis => { const draft = buildDraft(analysis); for (const requirement of analysis.requirements.filter(item => item.contentStatus === 'review')) draft.materialReviews[requirement.id] = { contentRevision: requirement.contentRevision, note: '测试人员已对照原件核对内容', confirmedAt: beforeDeadline }; return draft; };
const verifyAt = (draft, analysis, now = beforeDeadline) => verifyDraft(draft, analysis, { now });
test('empty notice is not reported as successful analysis', () => {
  const result = analyzeCase({ notice: '', documents: [] });
  assert.equal(result.validInput, false);
  assert.ok(result.findings.some(finding => finding.title === '尚未提供通知'));
  assert.throws(() => buildDraft(result), /有效/);
});
test('sample detects missing proof and conflicting phone with traceable lines', () => {
  const result = sample();
  assert.equal(result.requirements.find(item => item.label === '在读证明').status, 'missing');
  assert.deepEqual(result.conflicts.find(item => item.field === 'phone').values, ['13800000001', '13900000002']);
  assert.equal(result.profile.name, '林知远');
  assert.ok(result.fieldEvidence.phone.every(item => item.source && item.line > 0 && item.quote.includes('联系电话')));
  assert.equal(verifyAt(buildDraft(result), result).passed, false);
});
test('different notice extracts different materials and required fields', () => {
  const result = analyzeCase({ notice: '科研夏令营通知\n截止日期：2027-06-01\n必填信息：姓名、邮箱。\n材料要求：\n1. 个人简历\n2. 成绩单\n3. 推荐信（可选）', documents: [{ id: 'a', name: '个人简历.txt', text: '姓名：陈新\n邮箱：new@example.org' }, { id: 'b', name: '成绩单.txt', text: '成绩单\n平均成绩：90' }], now: beforeDeadline });
  assert.deepEqual(result.requirements.map(item => item.label), ['个人简历', '成绩单']);
  assert.deepEqual(result.requiredFields, ['name', 'email']);
  assert.equal(result.profile.name, '陈新');
  assert.equal(verifyAt(buildDraft(result), result).passed, false, 'unsupported materials need explicit content review');
  assert.equal(verifyAt(reviewedDraft(result), result).passed, true);
});
test('proof upload and explicit manual conflict resolution close the workflow', () => {
  const result = sample({ documents: [...SAMPLE_DOCUMENTS, { id: 'proof', name: '在读证明.txt', text: completeProofText }] });
  const unresolved = verifyAt(buildDraft(result), result);
  assert.equal(unresolved.passed, false);
  assert.ok(unresolved.checks.some(check => check.id === 'conflict-phone' && check.status === 'fail'));
  const draft = buildDraft(result, { phone: '13800000001' });
  assert.equal(verifyAt(draft, result).passed, true);
  assert.ok(draft.manualOverrides.includes('phone'));
});

test('obviously invalid manually entered phone numbers cannot pass draft verification', () => {
  const result = sample({ documents: [...SAMPLE_DOCUMENTS, { id: 'proof', name: '在读证明.txt', text: completeProofText }] });
  for (const phone of ['完全错误', 'abc', '123', '---()', '138OOOOOOO1', '13800000001abc', '+1+2025550143']) {
    const draft = buildDraft(result, { phone: '13800000001' });
    draft.fields.phone = phone;
    const verification = verifyAt(draft, result);
    assert.equal(verification.passed, false, phone);
    assert.equal(verification.checks.find(check => check.id === 'format-phone').status, 'fail', phone);
  }
});

test('formatted mainland mobile numbers are normalized and pass the phone format check', () => {
  const result = sample({ documents: [...SAMPLE_DOCUMENTS, { id: 'proof', name: '在读证明.txt', text: completeProofText }] });
  for (const [phone, normalized] of [['138 0000 0001', '13800000001'], ['+86 (138) 0000-0001', '+8613800000001'], ['＋８６（１３８）００００—０００１', '+8613800000001']]) {
    const draft = buildDraft(result, { phone });
    const verification = verifyAt(draft, result);
    assert.equal(draft.fields.phone, normalized);
    assert.equal(verification.passed, true, phone);
    assert.equal(verification.checks.find(check => check.id === 'format-phone').status, 'pass', phone);
  }
});

test('plausible international and landline numbers remain available for manual review', () => {
  const result = sample({ documents: [...SAMPLE_DOCUMENTS, { id: 'proof', name: '在读证明.txt', text: completeProofText }] });
  for (const phone of ['+1 (202) 555-0143', '+44 (0)20 7946 0958', '+39 06 6988 3229', '011 44 20 7946 0958', '010-12345678 转123', '+1 202 555 0143 ext. 123', '5550123']) {
    const verification = verifyAt(buildDraft(result, { phone }), result);
    assert.equal(verification.passed, true, phone);
    assert.equal(verification.checks.find(check => check.id === 'format-phone').status, 'warning', phone);
  }
});

test('invalid phone text extracted from source material is reported as a format error', () => {
  const result = sample({ documents: [
    { ...SAMPLE_DOCUMENTS[0], text: SAMPLE_DOCUMENTS[0].text.replace('13800000001', '完全错误') },
    { id: 'application', name: '报名表.txt', text: '报名表' },
    SAMPLE_DOCUMENTS[2], { id: 'proof', name: '在读证明.txt', text: completeProofText },
  ] });
  assert.ok(result.findings.some(finding => finding.type === 'format' && finding.field === 'phone' && finding.severity === 'error'));
  assert.equal(verifyAt(buildDraft(result), result).passed, false);
});
test('tampered attachment status cannot replace a missing source document', () => {
  const result = sample();
  const draft = buildDraft(result, { phone: '13800000001' });
  draft.attachments.forEach(item => { item.status = 'ready'; });
  assert.equal(verifyAt(draft, result).passed, false);
});
test('unrecorded field mutation is rejected', () => {
  const result = sample({ documents: [...SAMPLE_DOCUMENTS.filter(document => document.id !== 'sample-application'), { id: 'application', name: '报名表.txt', text: completeApplicationText }, { id: 'proof', name: '在读证明.txt', text: completeProofText }] });
  const draft = buildDraft(result);
  assert.equal(verifyAt(draft, result).passed, true);
  draft.fields.email = 'attacker@example.org';
  const verified = verifyAt(draft, result);
  assert.equal(verified.passed, false);
  assert.ok(verified.checks.some(check => check.id === 'source-email' && check.status === 'fail'));
});

test('changed source candidates require renewed manual confirmation even when the retained value still matches', () => {
  const proof = { id: 'proof', name: '在读证明.txt', text: completeProofText };
  const original = sample({ documents: [...SAMPLE_DOCUMENTS, proof] });
  const oldDraft = buildDraft(original, { phone: '13800000001' });
  assert.equal(original.conflicts.find(conflict => conflict.field === 'phone').values.length, 2);
  const revised = sample({ documents: [
    ...SAMPLE_DOCUMENTS.filter(document => document.id !== 'sample-application'),
    { id: 'application', name: '报名表.txt', text: completeApplicationText }, proof,
  ] });
  assert.equal(revised.conflicts.some(conflict => conflict.field === 'phone'), false);
  assert.equal(revised.profile.phone, oldDraft.fields.phone);
  const draft = buildDraft(revised);
  draft.fields.phone = oldDraft.fields.phone;
  draft.pendingConfirmations = ['phone'];
  const pending = verifyAt(draft, revised);
  assert.equal(pending.passed, false);
  assert.equal(pending.checks.find(check => check.id === 'manual-confirmation-phone').status, 'fail');
  draft.manualOverrides = ['phone'];
  assert.equal(verifyAt(draft, revised).passed, false, 'an override cannot bypass a pending confirmation');
  draft.pendingConfirmations = [];
  assert.equal(verifyAt(draft, revised).passed, true);
});

test('deadline respects Beijing time and passed deadline blocks verification', () => {
  const result = sample({ now: '2027-05-30T18:00:01+08:00' });
  assert.equal(result.deadline, '2027-05-30 18:00');
  assert.equal(result.deadlineExpired, true);
  assert.ok(verifyAt(buildDraft(result), result, '2027-05-30T18:00:01+08:00').checks.some(check => check.id === 'deadline' && check.status === 'fail'));
});

test('verification rechecks the current time after restoring a pre-deadline analysis', () => {
  const result = analyzeCase({
    notice: '科研报名通知\n截止日期：2027年5月30日 18:00\n必填信息：姓名、邮箱\n材料要求：个人简历',
    documents: [{ id: 'cv', name: '个人简历.txt', text: '个人简历\n姓名：陈新\n邮箱：new@example.org' }],
    now: '2027-05-30T17:00:00+08:00',
  });
  const restored = JSON.parse(JSON.stringify(result));
  const draft = reviewedDraft(restored);
  assert.equal(restored.deadlineExpired, false);
  const before = verifyAt(draft, restored, '2027-05-30T17:59:59+08:00');
  assert.equal(before.passed, true);
  assert.equal(before.checks.find(check => check.id === 'deadline').status, 'pass');
  const after = verifyAt(draft, restored, '2027-05-30T18:00:01+08:00');
  assert.equal(after.passed, false);
  assert.equal(after.checks.find(check => check.id === 'deadline').status, 'fail');
  assert.equal(restored.deadlineExpired, false, 'verification must not rewrite the saved analysis');
});

test('two-argument verification uses the current clock instead of the saved expiration flag', () => {
  const result = analyzeCase({
    notice: '科研报名通知\n截止日期：2020年1月1日\n必填信息：姓名、邮箱\n材料要求：个人简历',
    documents: [{ id: 'cv', name: '个人简历.txt', text: '个人简历\n姓名：陈新\n邮箱：new@example.org' }],
    now: '2019-12-31T00:00:00+08:00',
  });
  assert.equal(result.deadlineExpired, false);
  const verification = verifyDraft(buildDraft(result), result);
  assert.equal(verification.passed, false);
  assert.equal(verification.checks.find(check => check.id === 'deadline').status, 'fail');
});

test('missing or unparseable saved deadlines still require manual review', () => {
  const result = analyzeCase({
    notice: '科研报名通知\n必填信息：姓名、邮箱\n材料要求：个人简历',
    documents: [{ id: 'cv', name: '个人简历.txt', text: '个人简历\n姓名：陈新\n邮箱：new@example.org' }],
    now: beforeDeadline,
  });
  const draft = reviewedDraft(result);
  const verification = verifyAt(draft, result);
  assert.equal(verification.passed, true);
  assert.deepEqual(verification.checks.find(check => check.id === 'deadline'), { id: 'deadline', label: '截止时间检查', status: 'warning', detail: '未提取到明确截止日期，请人工核对。' });
  const legacy = verifyAt(draft, { ...result, deadline: '2027-05-30', deadlineISO: '', deadlineExpired: false });
  assert.equal(legacy.checks.find(check => check.id === 'deadline').status, 'warning');
  const invalid = verifyAt(draft, { ...result, deadline: '2027-05-30', deadlineISO: 'invalid', deadlineExpired: false });
  assert.equal(invalid.checks.find(check => check.id === 'deadline').status, 'warning');
});
test('invalid date is flagged and empty documents cannot satisfy attachments', () => {
  const result = analyzeCase({ notice: '测试通知\n截止日期：2027年2月30日\n材料要求：报名表', documents: [{ name: '报名表.txt', text: '  ' }], now: beforeDeadline });
  assert.equal(result.deadline, '');
  assert.ok(result.findings.some(finding => finding.title === '截止日期格式异常'));
  assert.equal(result.requirements[0].status, 'missing');
});
test('JSON profile and multiple labelled fields remain evidence backed', () => {
  const result = analyzeCase({ notice: '报名通知\n必填信息：姓名、手机、邮箱\n截止日期：2027/8/1', documents: [{ id: 'j', name: '资料.json', text: JSON.stringify({ name: '张三', phone: '13800000001', email: 'TEST@example.com' }) }], now: beforeDeadline });
  assert.equal(result.profile.name, '张三');
  assert.equal(result.profile.phone, '13800000001');
  assert.equal(result.profile.email, 'test@example.com');
  assert.equal(result.conflicts.length, 0);
});

test('PDF page markers preserve titles and OCR spacing does not invent identity conflicts', () => {
  const result = analyzeCase({
    notice: '[第 1 页]\n报名通知\n必填信息：姓名、学号、联系电话、学校\n截止日期：2027年8月1日\n材料要求：在读证明',
    documents: [
      { name: '扫描件.png', text: '[第 1 页]\n在读证明\n姓 名 : 林 知 远\n学 号 : 2027000123\n联系 电话 : 13800000001\n学 校 : 示例 大 学' },
      { name: '资料.txt', text: '姓名：林知远\n学号：2027000123\n联系电话：13800000001\n学校：示例大学' },
    ], now: beforeDeadline,
  });
  assert.equal(result.title, '报名通知');
  assert.equal(result.profile.name, '林知远');
  assert.equal(result.profile.studentId, '2027000123');
  assert.equal(result.profile.school, '示例大学');
  assert.equal(result.profile.phone, '13800000001');
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.requirements[0].status, 'ready');
  assert.equal(result.fieldEvidence.name[0].quote, '姓 名 : 林 知 远');
});
