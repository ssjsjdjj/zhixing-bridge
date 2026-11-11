/** Contract/security tests with explicit model mocks. These do not measure AI accuracy. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCase, buildDraft, verifyDraft } from '../dist/engine.mjs';
import { completion, enhanceAnalysis, parseSessionConfig } from '../lib/model.mjs';

const local = parseSessionConfig({ provider: 'ollama' }, { allowLocalModels: true });
const fakeKey = 'semantic-contract-test-key-not-real';
const cloud = parseSessionConfig({ provider: 'qwen', apiKey: fakeKey, model: 'qwen-test' });
function inputFixture() {
  return {
    notice: '实验设备维护创意申报\n截止日期：2035年11月10日\n必填信息：姓名、学号、学校。\n必须提交材料：\n1. 报名表\n2. 在读证明（含姓名、学号、学校、当前在读状态）\n3. 项目说明书（须说明项目目标与技术方案）',
    documents: [
      { id: 'form', name: '报名表.txt', text: '报名表\n姓名：苏映舟\n学号：SYZ3501\n学校：澄明大学' },
      { id: 'proof', name: '在读证明.txt', text: '在读证明\n姓名：苏映舟\n学号：SYZ3501\n学校：澄明大学\n兹证明该生现为本校注册在读硕士研究生。' },
      { id: 'project', name: '项目说明书.txt', text: '项目说明书\n项目目标：减少实验仪器空转并及时提醒维护。\n技术方案：采集仪器电流信号，以异常检测模型判断空转状态并记录日志。' },
    ],
  };
}
function reply(value, provider = 'ollama') {
  const text = JSON.stringify(value);
  return new Response(JSON.stringify(provider === 'ollama'
    ? { message: { content: text }, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 40 }
    : { choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 } }));
}
// Test authors specify the semantic status for these known synthetic inputs explicitly.
// Source selection is limited to each task's corresponding body section, never all sources.
function mockJudgments(request, statuses) {
  const body = JSON.parse(request.messages[1].content);
  return { judgments: body.tasks.map(task => {
    const label = task.kind === 'goal' ? '项目目标：' : '技术方案：';
    const id = task.materialEvidenceIds.find(id => body.sources[id].text.startsWith(label));
    assert.ok(id, `fixture requires an explicit ${task.kind} body`);
    assert.ok(['supported', 'contradicted', 'insufficient'].includes(statuses[task.kind]));
    return { taskId: task.taskId, status: statuses[task.kind], noticeEvidenceIds: [task.noticeEvidenceIds[0]], materialEvidenceIds: [id] };
  }) };
}
function addReviewNotes(analysis) {
  const draft = buildDraft(analysis);
  draft.manualOverrides = Object.keys(draft.fields);
  draft.pendingConfirmations = [];
  draft.materialReviews = Object.fromEntries(analysis.requirements.map(requirement => [requirement.id, { contentRevision: requirement.contentRevision, confirmedAt: new Date().toISOString(), note: '测试人工备注：已经确认全部材料' }]));
  return draft;
}

test('mocked local semantics use one serial bounded request per task with all relevant sources', async () => {
  const input = inputFixture();
  input.documents[2].text = input.documents[2].text.replace('项目说明书\n', `项目说明书\n附加技术记录：${'signal-field,  '.repeat(85)}\n`);
  input.documents.push({ id: 'private', name: '其他资料.txt', text: 'UNRELATED_PRIVATE_RECORD_'.repeat(300) });
  const requests = []; let active = 0, maxActive = 0;
  const result = await enhanceAnalysis(input, analyzeCase(input), local, async (_url, options) => {
    active++; maxActive = Math.max(maxActive, active);
    const sent = JSON.parse(options.body); requests.push(sent);
    await new Promise(resolve => setTimeout(resolve, 3));
    active--;
    return reply(mockJudgments(sent, { goal: 'supported', method: 'supported' }));
  });
  assert.equal(requests.length, 2);
  assert.equal(maxActive, 1, 'task calls must be serial');
  assert.equal(result.engine, 'hybrid');
  assert.equal(result.modelRole, 'source-bound-semantic-judgement');
  assert.equal(result.semanticModelVerified, true, 'indicates verified binding, not an accuracy score');
  assert.deepEqual(result.modelUsage, { prompt_tokens: 200, completion_tokens: 80, total_tokens: 280 });
  assert.equal(result.modelRequestCount, 2);
  assert.ok(result.modelLatencyMs >= 0);
  const payloads = requests.map(sent => JSON.parse(sent.messages[1].content));
  assert.deepEqual(payloads.map(payload => payload.tasks[0].kind), ['goal', 'method']);
  assert.equal(requests[0].messages[0].content, requests[1].messages[0].content, 'restored shared system keeps task separation in the per-task payload');
  for (const [index, sent] of requests.entries()) {
    assert.equal(sent.options.num_predict, 656);
    assert.equal(payloads[index].tasks.length, 1);
    assert.equal(sent.format.properties.judgments.minItems, 1);
    assert.equal(sent.format.properties.judgments.maxItems, 1);
    assert.deepEqual(sent.format.properties.judgments.items.properties.taskId.enum, [payloads[index].tasks[0].taskId]);
    assert.equal(sent.format.properties.issueIds, undefined);
    assert.ok(payloads[index].tasks[0].sectionBody.length > 0);
    assert.ok(payloads[index].tasks[0].sectionBody.every(row => row.text === payloads[index].sources[row.id].text));
  }
  assert.deepEqual(payloads[0].sources, payloads[1].sources, 'each task retains the full related sources');
  const payload = payloads[0];
  assert.ok(!JSON.stringify(payload).includes('苏映舟'));
  assert.ok(!JSON.stringify(payload).includes('UNRELATED_PRIVATE_RECORD_'));
  assert.ok(!Object.keys(payload.sources).some(id => /^D[013]L/.test(id)));
  for (const [name, text] of [['通知原文', input.notice], ['项目说明书.txt', input.documents[2].text]]) {
    text.split('\n').forEach((line, index) => {
      const completeLine = Object.values(payload.sources).filter(source => source.source === name && source.line === index + 1).map(source => source.text).join('');
      assert.equal(completeLine, line, `${name}:${index + 1} must not be silently truncated`);
    });
  }
  assert.equal(result.semanticAudit.status, 'pass');
  assert.equal(verifyDraft(buildDraft(result), result).passed, true);
});

test('invalid, wrong-task or title-only mocked semantic references preserve review with no automatic retry', async () => {
  const base = inputFixture();
  base.documents.push({ id: 'project-b', name: '项目说明书补充.txt', text: '项目说明书\n项目目标：减少设备闲置。\n技术方案：处理设备日志并计算闲置时长。' });
  const cases = [
    value => { value.judgments[0].materialEvidenceIds = ['DOES_NOT_EXIST']; },
    value => { value.judgments[0].materialEvidenceIds = ['D3L2']; },
    value => { value.judgments[0].materialEvidenceIds = ['D2L1']; },
    value => { value.judgments[0].noticeEvidenceIds = ['N1']; },
    value => { value.judgments.pop(); },
    value => { value.judgments[0].status = 'pass'; },
    value => { value.judgments[0].quote = '编造的实现内容'; },
    () => ({ issueIds: [], sourceEvidenceIds: ['N7'] }),
  ];
  for (const mutate of cases) {
    let calls = 0;
    const result = await enhanceAnalysis(base, analyzeCase(base), local, async (_url, options) => {
      calls++;
      const value = mockJudgments(JSON.parse(options.body), { goal: 'supported', method: 'supported' });
      return reply(mutate(value) || value);
    });
    assert.equal(calls, 1, 'invalid first task must stop before later tasks without retry');
    assert.equal(result.engine, 'rules');
    assert.equal(result.modelErrorCode, 'SEMANTIC_EVIDENCE_INVALID');
    assert.equal(result.semanticAudit.status, 'review');
    assert.equal(result.semanticModelVerified, undefined);
    assert.equal(verifyDraft(addReviewNotes(result), result).passed, false, 'notes cannot replace an uncompleted semantic check');
  }
});

test('mocked model support cannot clear critical source identity failures or manual-confirm them away', async () => {
  for (const conflictSource of ['proof', 'project']) {
    const input = inputFixture();
    if (conflictSource === 'proof') input.documents[1].text = input.documents[1].text.replace('苏映舟', '苏映州');
    else input.documents[2].text += '\n姓名：苏映州';
    const result = await enhanceAnalysis(input, analyzeCase(input), local, async (_url, options) => reply(mockJudgments(JSON.parse(options.body), { goal: 'supported', method: 'supported' })));
    assert.equal(result.engine, 'hybrid');
    assert.ok(result.conflicts.some(conflict => conflict.field === 'name'));
    const requirement = result.requirements.find(requirement => requirement.label === (conflictSource === 'proof' ? '在读证明' : '项目说明书'));
    assert.equal(requirement.structuralContentStatus || requirement.contentStatus, 'fail');
    assert.equal(requirement.contentStatus, 'fail');
    const verified = verifyDraft(addReviewNotes(result), result);
    assert.equal(verified.passed, false);
    assert.ok(verified.checks.some(check => check.id === 'identity-name' && check.status === 'fail'));
  }
});

test('valid mocked contradicted or insufficient judgments are hard failures even with review records', async () => {
  for (const status of ['contradicted', 'insufficient']) {
    const input = inputFixture();
    const result = await enhanceAnalysis(input, analyzeCase(input), local, async (_url, options) => reply(mockJudgments(JSON.parse(options.body), { goal: 'supported', method: status })));
    assert.equal(result.engine, 'hybrid');
    assert.equal(result.semanticAudit.status, 'fail');
    const project = result.requirements.find(requirement => requirement.label === '项目说明书');
    assert.equal(project.structuralContentStatus, 'pass');
    assert.equal(project.contentStatus, 'fail');
    assert.ok(project.contentChecks.some(check => check.semanticStatus === status && check.status === 'fail' && check.hardBlock));
    assert.equal(verifyDraft(addReviewNotes(result), result).passed, false);
  }
});

test('mocked cloud semantic contract uses the same judgments, preserves evidence and never exposes credentials', async () => {
  for (const mode of ['valid', 'invalid-id', 'provider-error']) {
    const input = inputFixture(); let calls = 0, sent;
    const result = await enhanceAnalysis(input, analyzeCase(input), cloud, async (_url, options) => {
      calls++; sent = { ...options, body: JSON.parse(options.body) };
      if (mode === 'provider-error') throw new Error(`private provider detail ${fakeKey}`);
      const value = mockJudgments(sent.body, { goal: 'supported', method: 'insufficient' });
      if (mode === 'invalid-id') value.judgments[0].materialEvidenceIds = ['FABRICATED'];
      return reply(value, 'qwen');
    });
    assert.equal(calls, mode === 'valid' ? 2 : 1);
    assert.equal(sent.headers.Authorization, `Bearer ${fakeKey}`);
    assert.ok(!JSON.stringify(result).includes(fakeKey));
    if (mode === 'valid') {
      assert.equal(result.engine, 'hybrid');
      assert.equal(result.semanticAudit.provider, 'qwen');
      assert.equal(result.semanticAudit.status, 'fail');
      assert.equal(result.modelEvidence[0].source, '通知原文');
      assert.equal(result.modelUsage.total_tokens, 280);
    } else {
      assert.equal(result.engine, 'rules');
      assert.equal(result.semanticAudit.status, 'review');
      assert.equal(result.modelErrorCode, mode === 'invalid-id' ? 'SEMANTIC_EVIDENCE_INVALID' : 'MODEL_UNAVAILABLE');
    }
  }
});

test('too-long relevant semantic inputs never send a truncated request or consume retry calls', async () => {
  for (const repetitions of [700, 2500]) {
    const input = inputFixture(); input.documents[2].text += `\n附录：${'仪器数据记录。'.repeat(repetitions)}`;
    let calls = 0;
    const result = await enhanceAnalysis(input, analyzeCase(input), local, async () => { calls++; throw new Error('must not send truncated input'); });
    assert.equal(calls, 0);
    assert.equal(result.engine, 'rules');
    assert.ok(['LOCAL_CONTEXT_LIMIT', 'SEMANTIC_COVERAGE_INCOMPLETE'].includes(result.modelErrorCode));
    assert.equal(result.semanticAudit.status, 'review');
    assert.equal(verifyDraft(addReviewNotes(result), result).passed, false);
  }
});

test('later task failure discards earlier supported judgments and never retries either task', async () => {
  for (const mode of ['invalid-evidence', 'transport-error']) {
    const input = inputFixture(); let calls = 0;
    const result = await enhanceAnalysis(input, analyzeCase(input), local, async (_url, options) => {
      calls++;
      const value = mockJudgments(JSON.parse(options.body), { goal: 'supported', method: 'supported' });
      if (calls === 2) {
        if (mode === 'transport-error') throw new Error('private transport detail');
        value.judgments[0].materialEvidenceIds = ['INVALID_SECOND_TASK_SOURCE'];
      }
      return reply(value);
    });
    assert.equal(calls, 2);
    assert.equal(result.modelRequestCount, 2);
    assert.equal(result.engine, 'rules');
    assert.equal(result.modelErrorCode, mode === 'invalid-evidence' ? 'SEMANTIC_EVIDENCE_INVALID' : 'LOCAL_RUNTIME_UNAVAILABLE');
    assert.equal(result.semanticAudit.status, 'review');
    assert.ok(result.semanticAudit.tasks.every(task => task.semanticStatus === 'review' && task.modelJudgement === null), 'no first-task success may be partially applied');
    assert.equal(result.modelEvidence, undefined);
    assert.equal(result.modelSummary, undefined);
    assert.equal(result.modelUsage.total_tokens, mode === 'invalid-evidence' ? 280 : 140, 'known consumed tokens remain visible even when judgments are rejected');
  }
});

test('overall local and cloud time budgets stop before later tasks without retry or partial adoption', async () => {
  for (const [config, budget] of [[local, 180000], [cloud, 40000]]) {
    const input = inputFixture(), rules = analyzeCase(input), realNow = Date.now;
    let simulatedNow = realNow(), calls = 0, result;
    try {
      Date.now = () => simulatedNow;
      result = await enhanceAnalysis(input, rules, config, async (_url, options) => {
        calls++;
        simulatedNow += budget + 1;
        return reply(mockJudgments(JSON.parse(options.body), { goal: 'supported', method: 'supported' }), config.provider);
      });
    } finally { Date.now = realNow; }
    assert.equal(calls, 1);
    assert.equal(result.modelErrorCode, 'MODEL_TIMEOUT');
    assert.equal(result.modelRequestCount, 1);
    assert.equal(result.semanticAudit.status, 'review');
    assert.ok(result.semanticAudit.tasks.every(task => task.modelJudgement === null));
    assert.equal(result.modelLatencyMs, budget + 1);
  }
});

test('a later task context overflow prevents even an earlier fitting local request from being sent', async () => {
  const input = inputFixture(); input.documents[2].text += 'data,'.repeat(500);
  const plans = [];
  const captured = await enhanceAnalysis(input, analyzeCase(input), cloud, async (_url, options) => {
    const request = JSON.parse(options.body); plans.push(request.messages);
    return reply(mockJudgments(request, { goal: 'supported', method: 'supported' }), 'qwen');
  });
  assert.equal(captured.engine, 'hybrid');
  assert.equal(plans.length, 2);
  let individualCalls = 0;
  await completion(local, plans[0], { maxOutputTokens: 656, fetchImpl: async () => { individualCalls++; return reply({ supported: true }); } });
  await assert.rejects(() => completion(local, plans[1], { maxOutputTokens: 656, fetchImpl: async () => { individualCalls++; throw new Error('overflowing request must not be sent'); } }), error => error.code === 'LOCAL_CONTEXT_LIMIT');
  assert.equal(individualCalls, 1, 'the goal request itself fits, but the method request does not');
  let combinedCalls = 0;
  const result = await enhanceAnalysis(input, analyzeCase(input), local, async () => { combinedCalls++; throw new Error('all plans must be checked before any request'); });
  assert.equal(combinedCalls, 0);
  assert.equal(result.modelErrorCode, 'LOCAL_CONTEXT_LIMIT');
  assert.equal(result.semanticAudit.status, 'review');
});
