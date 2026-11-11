import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiHandler } from '../lib/api.mjs';
import { completion, environmentConfig, parseSessionConfig, validateLocalBase } from '../lib/model.mjs';
import { SAMPLE_NOTICE, SAMPLE_DOCUMENTS } from '../dist/engine.mjs';

const secret = 'local-test-session-secret-at-least-32-characters';
const env = { SESSION_SECRET: secret, LLM_PROVIDER: 'ollama', OLLAMA_MODEL: 'qwen3.5:4b' };
// These tests isolate v0.6 issue ordering / field extraction. Semantic judgments have dedicated tests.
const fieldNotice = SAMPLE_NOTICE.replace('（介绍项目目标与技术方案）', '（提交完整正文）');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jxIoAAAAASUVORK5CYII=';
const reply = (text, extra = {}) => new Response(JSON.stringify({ message: { role: 'assistant', content: text }, done: true, done_reason: 'stop', prompt_eval_count: 20, eval_count: 8, ...extra }));
const post = (path, body, cookie) => new Request(`http://127.0.0.1:4173${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const localOutput = (body, { issueIds = [], sourceEvidenceIds = ['D0L4'], fields = [] } = {}) => ({ issueIds, sourceEvidenceIds, ...(body.format.properties.fields ? { fields } : {}) });

test('Ollama configuration is keyless only under trusted local capability', () => {
  assert.throws(() => parseSessionConfig({ provider: 'ollama' }), e => e.code === 'LOCAL_ONLY');
  const config = parseSessionConfig({ provider: 'ollama' }, { allowLocalModels: true });
  assert.equal(config.key, ''); assert.equal(config.base, 'http://127.0.0.1:11434');
  assert.equal(config.model, 'qwen3.5:4b'); assert.equal(config.runtime, 'local');
  assert.equal(environmentConfig(env), null);
  assert.equal(environmentConfig(env, { allowLocalModels: true }).source, 'server');
  assert.equal(environmentConfig({ LLM_BASE_URL: 'http://127.0.0.1:11434/v1', LLM_API_KEY: 'not-real', LLM_MODEL: 'qwen' }), null);
});

test('local endpoint accepts exact loopback roots and refuses proxy or LAN destinations', () => {
  for (const value of ['http://localhost:11434', 'http://127.0.0.1:11434/v1', 'http://[::1]:11434/']) assert.ok(validateLocalBase(value).startsWith('http://'));
  for (const value of ['https://localhost:11434', 'http://127.1:11434', 'http://127.0.0.1.nip.io:11434', 'http://192.168.1.3:11434', 'http://10.0.0.2:11434', 'http://api.example', 'http://user:pass@localhost:11434', 'http://localhost:11434/api/chat', 'http://localhost:11434/?x=1']) assert.throws(() => validateLocalBase(value), value);
});

test('native local completion sends no bearer key and sets bounded inference options', async () => {
  let sent;
  const config = environmentConfig(env, { allowLocalModels: true });
  const result = await completion(config, [{ role: 'user', content: '你好' }], { fetchImpl: async (url, options) => { sent = { url, ...options, body: JSON.parse(options.body) }; return reply('你好，知行桥。'); } });
  assert.equal(sent.url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(sent.headers.Authorization, undefined); assert.equal(sent.body.think, false); assert.equal(sent.body.stream, false);
  assert.equal(sent.body.options.num_ctx, 4096); assert.equal(sent.body.options.num_predict, 2000); assert.equal(sent.body.keep_alive, '15m');
  assert.equal(sent.body.options.temperature, 0); assert.equal(sent.body.options.presence_penalty, 0); assert.equal(sent.body.options.repeat_penalty, 1);
  assert.equal(result.text, '你好，知行桥。'); assert.equal(result.usage.total_tokens, 28);
});

test('local session works without API Key and cannot be replayed against hosted handler', async () => {
  let calls = 0;
  const local = createApiHandler({ env: { SESSION_SECRET: secret }, allowLocalModels: true, fetchImpl: async () => { calls++; return reply('ZHIXING_OK'); } });
  const connected = await local(post('/api/model/connect', { provider: 'ollama' }));
  assert.equal(connected.status, 200); assert.equal(calls, 1);
  const cookie = connected.headers.get('set-cookie').split(';')[0];
  assert.ok(!cookie.includes('qwen3.5')); assert.match(connected.headers.get('set-cookie'), /HttpOnly/);
  const health = await (await local(new Request('http://127.0.0.1:4173/api/health', { headers: { cookie } }))).json();
  assert.equal(health.modelConfigured, true); assert.equal(health.localAvailable, true); assert.equal(health.modelRuntime, 'local');
  const hosted = createApiHandler({ env: { ...env, LOCAL_MODELS: 'true' }, fetchImpl: async () => { throw new Error('must not access loopback'); } });
  const blocked = await hosted(post('/api/model/connect', { provider: 'ollama' })); assert.equal(blocked.status, 403);
  const replay = await (await hosted(new Request('https://site.example/api/health', { headers: { cookie } }))).json();
  assert.equal(replay.modelConfigured, false); assert.equal(replay.localAvailable, false);
});

test('local discovery reads installed models and real capability metadata without pulling', async () => {
  const requests = [];
  const api = createApiHandler({ env, allowLocalModels: true, fetchImpl: async (url, options) => {
    requests.push({ url, body: options.body });
    return new Response(JSON.stringify(url.endsWith('/api/tags') ? { models: [{ name: 'qwen3.5:4b', size: 4000000000, digest: 'test-digest' }] } : url.endsWith('/api/version') ? { version: '0.40.12' } : { capabilities: ['completion', 'vision', 'thinking'] }));
  } });
  const result = await (await api(new Request('http://127.0.0.1:4173/api/local/models'))).json();
  assert.equal(result.runtimeAvailable, true); assert.equal(result.version, '0.40.12'); assert.deepEqual(result.models[0].capabilities, ['completion', 'vision', 'thinking']);
  assert.equal(requests.length, 3); assert.ok(requests.every(r => !r.url.includes('pull')));
  const cloud = createApiHandler({ env: { SESSION_SECRET: secret } });
  assert.equal((await cloud(new Request('https://site.example/api/local/models'))).status, 403);
});

test('local vision proxy transforms uploaded image data to native Ollama images array', async () => {
  let outgoing;
  const api = createApiHandler({ env, allowLocalModels: true, fetchImpl: async (url, options) => { outgoing = { url, body: JSON.parse(options.body), headers: options.headers }; return reply('在读证明\n姓名：林知远'); } });
  const response = await api(post('/api/ocr', { name: '证明.png', pages: [{ page: 1, imageDataUrl: png }] }));
  assert.equal(response.status, 200); assert.equal(outgoing.headers.Authorization, undefined);
  assert.deepEqual(outgoing.body.messages[1].images, [png.split(',')[1]]); assert.equal(typeof outgoing.body.messages[1].content, 'string');
  assert.equal((await response.json()).pages[0].text, '在读证明\n姓名：林知远');
});

test('local analysis requests JSON and retains grounded evidence plus existing conflicts', async () => {
  let outgoing;
  const api = createApiHandler({ env, allowLocalModels: true, fetchImpl: async (_url, options) => {
    outgoing = JSON.parse(options.body);
    const issues = JSON.parse(outgoing.messages[1].content).issues;
    return reply(JSON.stringify(localOutput(outgoing, { issueIds: [issues.find(issue => issue.title.includes('联系电话')).id] })));
  } });
  const result = await (await api(post('/api/analyze', { notice: fieldNotice, documents: SAMPLE_DOCUMENTS, goal: '准备报名' }))).json();
  assert.equal(outgoing.format.type, 'object'); assert.equal(outgoing.format.additionalProperties, false); assert.equal(outgoing.format.properties.fields, undefined); assert.ok(outgoing.format.properties.issueIds.maxItems <= 3);
  assert.ok(outgoing.format.properties.sourceEvidenceIds.items.enum.includes('D0L4'));
  const userInput = JSON.parse(outgoing.messages[1].content);
  assert.deepEqual(userInput.missingFields, []); assert.equal(userInput.sources[1].lines.D0L4, '联系电话：13800000001'); assert.equal(userInput.ruleFindings, undefined);
  assert.equal(result.engine, 'hybrid'); assert.equal(result.provider, 'ollama');
  assert.ok(result.conflicts.some(c => c.field === 'phone')); assert.equal(result.modelEvidence[0].quote, '联系电话：13800000001');
});

test('unknown evidence IDs and existing-field rewrites fail without weakening original evidence checks', async () => {
  for (const output of [
    { issueIds: [], sourceEvidenceIds: ['UNKNOWN_ID'] },
    { issueIds: [], sourceEvidenceIds: ['D0L4'], fields: [{ field: 'phone', value: '13900000002', evidenceIds: ['D1L4'] }] },
  ]) {
    const api = createApiHandler({ env, allowLocalModels: true, fetchImpl: async () => reply(JSON.stringify(output)) });
    const result = await (await api(post('/api/analyze', { notice: fieldNotice, documents: SAMPLE_DOCUMENTS }))).json();
    assert.equal(result.engine, 'rules'); assert.equal(result.modelErrorCode, 'MODEL_EVIDENCE_INVALID'); assert.ok(result.conflicts.some(c => c.field === 'phone'));
  }
});

test('local evidence IDs retain exact repeated-line locations and complete long source lines', async () => {
  const longLine = 'source-content-'.repeat(100);
  const input = { notice: '报名通知\n截止日期：2027年8月1日', documents: [{ name: '材料.txt', text: `姓名：林知远\n姓名：林知远\n${longLine}` }] };
  let sent;
  const api = createApiHandler({ env, allowLocalModels: true, fetchImpl: async (_url, options) => {
    sent = JSON.parse(options.body);
    return reply(JSON.stringify(localOutput(sent, { sourceEvidenceIds: ['D0L2'] })));
  } });
  const result = await (await api(post('/api/analyze', input))).json();
  assert.equal(result.engine, 'hybrid'); assert.equal(result.modelEvidence[0].line, 2); assert.equal(result.modelEvidence[0].quote, '姓名：林知远');
  const catalog = JSON.parse(sent.messages[1].content);
  const pieces = Object.entries(catalog.sources[1].lines).filter(([id]) => id.startsWith('D0L3')).map(([, text]) => text);
  assert.equal(pieces.join(''), longLine);
});

test('local missing-field enhancement still requires the field value inside its original material quote', async () => {
  const input = { notice: '报名通知\n必填信息：姓名\n截止日期：2027年8月1日', documents: [{ name: '资料.txt', text: '申请人是林知远。' }] };
  for (const [name, expectedEngine] of [['林知远', 'hybrid'], ['不存在的姓名', 'rules']]) {
    const api = createApiHandler({ env, allowLocalModels: true, fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.ok(body.format.properties.fields.items.properties.field.enum.includes('name'));
      const missingName = JSON.parse(body.messages[1].content).issues.find(issue => issue.title === '缺少姓名');
      return reply(JSON.stringify(localOutput(body, { sourceEvidenceIds: ['D0L1'], issueIds: missingName ? [missingName.id] : [], fields: [{ field: 'name', value: name, evidenceIds: ['D0L1'] }] })));
    } });
    const result = await (await api(post('/api/analyze', input))).json();
    assert.equal(result.engine, expectedEngine);
    if (expectedEngine === 'hybrid') { assert.equal(result.profile.name, name); assert.equal(result.fieldEvidence.name[0].quote, '申请人是林知远。'); assert.doesNotMatch(result.modelSummary, /缺少姓名/); assert.ok(!result.modelSuggestions.some(text => text.includes('缺少姓名'))); }
    else { assert.equal(result.modelErrorCode, 'MODEL_EVIDENCE_INVALID'); assert.equal(result.profile.name, ''); }
  }
});

test('unavailable and absent local models are classified; long materials are never silently truncated', async () => {
  const config = environmentConfig(env, { allowLocalModels: true });
  await assert.rejects(() => completion(config, [{ role: 'user', content: '你好' }], { fetchImpl: async () => { throw new Error('private internals'); } }), e => e.code === 'LOCAL_RUNTIME_UNAVAILABLE' && !e.message.includes('private'));
  await assert.rejects(() => completion(config, [], { fetchImpl: async () => new Response('{}', { status: 404 }) }), e => e.code === 'LOCAL_MODEL_NOT_FOUND');
  let sent = false;
  await assert.rejects(() => completion(config, [{ role: 'user', content: '过长材料'.repeat(2000) }], { fetchImpl: async () => { sent = true; return reply('bad'); } }), e => e.code === 'LOCAL_CONTEXT_LIMIT');
  assert.equal(sent, false);
  const api = createApiHandler({ env, allowLocalModels: true, fetchImpl: async () => { throw new Error('not started'); } });
  const fallback = await (await api(post('/api/analyze', { notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS }))).json();
  assert.equal(fallback.engine, 'rules'); assert.equal(fallback.modelErrorCode, 'LOCAL_RUNTIME_UNAVAILABLE');
});
