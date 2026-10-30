import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCase } from '../dist/engine.mjs';
import { enhanceAnalysis, parseSessionConfig } from '../lib/model.mjs';

const config = parseSessionConfig({ provider: 'ollama' }, { allowLocalModels: true });
const completeInput = () => ({
  notice: '研究生研创实践报名\n截止日期：2032年11月12日\n必填信息：姓名、学号、学校。\n必须提交材料：\n1. 报名表\n2. 在读证明（须包含姓名、学号、学校和在读状态）\n3. 项目说明书（必须包含项目目标、技术方案）',
  documents: [
    { id: 'a', name: '报名表.txt', text: '报名表\n姓名：周清禾\n学号：ZX3271\n学校：映川大学' },
    { id: 'b', name: '在读证明.txt', text: '在读证明\n姓名：周清禾\n学号：ZX3271\n学校：映川大学\n兹证明该生现为本校注册在读研究生。' },
    { id: 'c', name: '项目说明书.txt', text: '项目说明书\n项目目标：帮助实验人员及时发现设备空转。\n技术方案：读取传感器信号并按设备时段计算空转时长。' },
  ],
});
const reply = value => new Response(JSON.stringify({ message: { content: JSON.stringify(value) }, done: true, done_reason: 'stop', prompt_eval_count: 80, eval_count: 20 }));

test('complete local tasks have no invented optional missing fields or compulsory advice', async () => {
  const input = completeInput();
  const rules = analyzeCase(input);
  assert.equal(rules.findings.length, 0);
  const result = await enhanceAnalysis(input, rules, config, async (_url, options) => {
    const request = JSON.parse(options.body), task = JSON.parse(request.messages[1].content);
    assert.deepEqual(task.requiredFields, ['name', 'studentId', 'school']);
    assert.deepEqual(task.missingFields, []);
    assert.equal(request.format.properties.fields, undefined);
    assert.equal(request.format.properties.summary, undefined);
    assert.deepEqual(task.issues, []);
    return reply({ issueIds: [], sourceEvidenceIds: ['D1L5', 'D2L3'] });
  });
  assert.equal(result.engine, 'hybrid');
  assert.equal(result.modelUsage.total_tokens, 100);
  assert.deepEqual(result.modelSuggestions, []);
  assert.doesNotMatch(result.modelSummary, /专业|major|缺少姓名|缺少学号/);
  assert.equal(result.modelEvidence[0].line, 5);
  assert.equal(result.modelEvidence[0].quote, input.documents[1].text.split('\n')[4]);
  assert.deepEqual(result.auditSummary, { pass: 3, fail: 0, review: 0, missing: 0 });
});

test('local issue selection only orders existing findings and cannot hide content failure', async () => {
  const input = completeInput();
  input.documents[1].text = input.documents[1].text.replace('周清禾', '周晴禾').replace('ZX3271', 'ZX3721');
  const rules = analyzeCase(input);
  const result = await enhanceAnalysis(input, rules, config, async (_url, options) => {
    const task = JSON.parse(JSON.parse(options.body).messages[1].content);
    const one = task.issues.find(issue => issue.title === '学号存在冲突');
    return reply({ issueIds: [one.id], sourceEvidenceIds: ['D0L3', 'D1L3'] });
  });
  assert.equal(result.engine, 'hybrid');
  assert.deepEqual(result.findings, rules.findings);
  assert.ok(result.requirements.some(item => item.contentStatus === 'fail'));
  assert.equal(result.modelSuggestions.length, 1);
  assert.equal(result.modelSuggestions[0], `${rules.findings.find(item => item.title === '学号存在冲突').title}：${rules.findings.find(item => item.title === '学号存在冲突').detail}`);
  assert.match(result.modelSummary, /姓名存在冲突/);
  assert.match(result.modelSummary, /学号存在冲突/);
});

test('local invented issues, free summaries, unsupported optional fields and fabricated source IDs still fail', async () => {
  const input = completeInput(), rules = analyzeCase(input);
  for (const response of [
    { issueIds: ['I999'], sourceEvidenceIds: ['D0L2'] },
    { issueIds: [], sourceEvidenceIds: ['D0L2'], summary: '必须补专业' },
    { issueIds: [], sourceEvidenceIds: ['D0L2'], fields: [{ field: 'major', value: '未提供', evidenceIds: ['N3'] }] },
    { issueIds: [], sourceEvidenceIds: ['D99L2'] },
    { issueIds: [], sourceEvidenceIds: [] },
  ]) {
    let calls = 0;
    const result = await enhanceAnalysis(input, rules, config, async () => { calls++; return reply(response); });
    assert.equal(calls, 1, 'invalid output must never trigger an automatic retry');
    assert.equal(result.engine, 'rules');
    assert.equal(result.modelErrorCode, 'MODEL_EVIDENCE_INVALID');
    assert.equal(result.modelSummary, undefined);
    assert.deepEqual(result.findings, rules.findings);
  }
});
