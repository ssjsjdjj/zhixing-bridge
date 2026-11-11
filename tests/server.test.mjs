import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer } from '../server.mjs';
import { buildDraft } from '../dist/engine.mjs';
import { createApiHandler } from '../lib/api.mjs';

const input = {
  notice: '2027校园AI应用挑战赛（演示）\n截止日期：2027年6月30日\n报名材料：报名表、在读证明、项目说明书\n报名表填写：姓名、学号、手机号、邮箱。',
  goal: '准备报名草稿',
  documents: [
    { id: 'a', name: '报名表.txt', text: '姓名：李明\n学号：20260001\n手机号：13800138000\n邮箱：li@example.com\n学校：演示大学\n专业：计算机\n队名：知行队' },
    { id: 'b', name: '在读证明.txt', text: '兹证明李明，学号20260001，是在读研究生。' },
    { id: 'c', name: '项目说明书.txt', text: '项目名称：知行桥\n项目目标：辅助校园报名。' },
  ],
};

async function fixture(options = {}) {
  const server = createServer(options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}

function post(base, body, headers = {}) {
  return fetch(`${base}/api/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

test('health shows configured status without exposing secrets; no key means no external request', async () => {
  let calls = 0;
  const f = await fixture({ env: {}, fetchImpl: async () => { calls++; throw new Error('should not call'); } });
  try {
    const health = await (await fetch(`${f.base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.modelConfigured, false);
    assert.equal(health.model, null);
    assert.equal(health.configSource, 'none');
    const response = await post(f.base, input);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).engine, 'rules');
    assert.equal(calls, 0);
  } finally { await f.close(); }
});

test('local health and discovery expose only the validated configured loopback origin', async () => {
  const requests = [];
  const f = await fixture({ env: { LLM_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://127.0.0.1:11435/v1', OLLAMA_MODEL: 'test-local' }, fetchImpl: async (url) => {
    requests.push(url);
    return new Response(JSON.stringify(url.endsWith('/api/tags') ? { models: [{ name: 'test-local' }] } : url.endsWith('/api/version') ? { version: 'test-runtime' } : { capabilities: ['completion'] }));
  } });
  try {
    const health = await (await fetch(`${f.base}/api/health`)).json();
    assert.equal(health.localBaseURL, 'http://127.0.0.1:11435');
    assert.equal(health.modelConfigured, true);
    assert.equal(requests.length, 0, 'health returns validated configuration without probing inference');
    const discovery = await (await fetch(`${f.base}/api/local/models`)).json();
    assert.equal(discovery.baseURL, health.localBaseURL);
    assert.equal(discovery.runtimeAvailable, true);
    assert.equal(requests.length, 3);
    assert.ok(requests.every(url => url.startsWith('http://127.0.0.1:11435/api/')));
  } finally { await f.close(); }
});

test('health never exposes cloud endpoints or credentials and hosted mode hides loopback configuration', async () => {
  const secret = 'test-health-credential-not-real', cloudBase = 'https://private-cloud-provider.example/tenant-route';
  const f = await fixture({ env: { LLM_PROVIDER: 'qwen', LLM_BASE_URL: cloudBase, LLM_MODEL: 'test-cloud', LLM_API_KEY: secret }, fetchImpl: async () => { throw new Error('health must not contact provider'); } });
  try {
    const health = await (await fetch(`${f.base}/api/health`)).json();
    assert.equal(health.modelConfigured, true);
    assert.equal(health.localBaseURL, null);
    assert.ok(!JSON.stringify(health).includes(cloudBase));
    assert.ok(!JSON.stringify(health).includes(secret));
  } finally { await f.close(); }
  const hosted = createApiHandler({ env: { LLM_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://127.0.0.1:11435' } });
  const health = await (await hosted(new Request('https://app.example/api/health'))).json();
  assert.equal(health.localAvailable, false);
  assert.equal(health.localBaseURL, null);
  assert.ok(!JSON.stringify(health).includes('11435'));
});

test('unsafe local addresses never appear in health or reach discovery requests', async () => {
  for (const baseURL of ['http://192.168.1.8:11435', 'http://user:secret@127.0.0.1:11435', 'http://127.0.0.1:11435/?key=secret']) {
    let calls = 0;
    const api = createApiHandler({ env: { LLM_PROVIDER: 'ollama', OLLAMA_BASE_URL: baseURL }, allowLocalModels: true, fetchImpl: async () => { calls++; throw new Error('unsafe address must not be used'); } });
    const health = await (await api(new Request('http://127.0.0.1:4173/api/health'))).json();
    assert.equal(health.localBaseURL, null);
    assert.equal(health.modelConfigured, false);
    assert.ok(!JSON.stringify(health).includes(baseURL));
    const discovery = await api(new Request('http://127.0.0.1:4173/api/local/models'));
    assert.equal(discovery.status, 400);
    assert.equal((await discovery.json()).code, 'INVALID_LOCAL_CONFIG');
    assert.equal(calls, 0);
  }
});

test('session-selected local port overrides server defaults consistently in health and discovery', async () => {
  const requests = [];
  const f = await fixture({ env: { SESSION_SECRET: 'test-session-protection-secret-32-characters', LLM_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://127.0.0.1:11435', OLLAMA_MODEL: 'test-local' }, fetchImpl: async url => {
    requests.push(url);
    return new Response(JSON.stringify(url.endsWith('/api/chat') ? { message: { content: 'ZHIXING_OK' }, done: true } : url.endsWith('/api/tags') ? { models: [] } : { version: 'test-runtime' }));
  } });
  try {
    const connected = await fetch(`${f.base}/api/model/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'ollama', baseURL: 'http://127.0.0.1:11436', model: 'test-local' }) });
    assert.equal(connected.status, 200);
    const cookie = connected.headers.get('set-cookie').split(';')[0];
    const health = await (await fetch(`${f.base}/api/health`, { headers: { cookie } })).json();
    assert.equal(health.localBaseURL, 'http://127.0.0.1:11436');
    assert.equal(health.configSource, 'session');
    const discovery = await (await fetch(`${f.base}/api/local/models`, { headers: { cookie } })).json();
    assert.equal(discovery.baseURL, health.localBaseURL);
    assert.ok(requests.every(url => url.startsWith('http://127.0.0.1:11436/api/')));
  } finally { await f.close(); }
});

test('actual HTTP requests reject malformed, oversized, cross-origin and untrusted-host input', async () => {
  const f = await fixture({ env: {} });
  try {
    assert.equal((await post(f.base, { ...input, notice: '' })).status, 400);
    assert.equal((await post(f.base, { ...input, documents: 'wrong' })).status, 400);
    assert.equal((await post(f.base, input, { Origin: 'https://unrelated.example' })).status, 403);
    assert.equal((await fetch(`${f.base}/api/analyze`, { method: 'POST', body: 'hello' })).status, 415);
    assert.equal((await fetch(`${f.base}/api/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken' })).status, 400);
    assert.equal((await post(f.base, { ...input, notice: 'x'.repeat(2 * 1024 * 1024) })).status, 413);
    const port = Number(new URL(f.base).port);
    const status = await new Promise((resolve, reject) => {
      const request = http.get({ hostname: '127.0.0.1', port, path: '/api/health', headers: { Host: 'attacker.example' } }, response => { response.resume(); resolve(response.statusCode); });
      request.on('error', reject);
    });
    assert.equal(status, 403);
  } finally { await f.close(); }
});

test('static source traversal and private files stay inaccessible', async () => {
  const f = await fixture({ env: {} });
  try {
    for (const route of ['/%2e%2e%2fserver.mjs', '/%2eenv', '/%5c..%5cserver.mjs', '/unknown-file.txt']) {
      const response = await fetch(f.base + route);
      assert.ok([403, 404].includes(response.status), `${route}: ${response.status}`);
      assert.ok(!(await response.text()).includes('LLM_API_KEY='));
    }
    const response = await fetch(`${f.base}/engine.mjs`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /javascript/);
  } finally { await f.close(); }
});

test('valid model advice retains rule fields and binds suggestions to real evidence', async () => {
  const secret = 'not-a-real-key-for-test';
  let outgoing;
  const f = await fixture({
    env: { LLM_BASE_URL: 'https://provider.example/v1', LLM_MODEL: 'test-model', LLM_API_KEY: secret },
    fetchImpl: async (url, options) => {
      outgoing = { url, options };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        summary: '请核对报名材料。',
        suggestions: [{ text: '请保留在读证明。', evidence: [{ source: '通知', quote: '报名材料：报名表、在读证明、项目说明书' }] }],
      }) } }] }), { status: 200 });
    },
  });
  try {
    const response = await post(f.base, input);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.engine, 'hybrid');
    assert.equal(result.modelSuggestions[0], '请保留在读证明。');
    assert.equal(result.modelEvidence[0].line, 3);
    assert.ok(result.profile);
    assert.equal(outgoing.url, 'https://provider.example/v1/chat/completions');
    assert.equal(outgoing.options.headers.Authorization, `Bearer ${secret}`);
    assert.ok(!JSON.stringify(result).includes(secret));
    const health = await (await fetch(`${f.base}/api/health`)).json();
    assert.equal(health.modelConfigured, true);
    assert.ok(!JSON.stringify(health).includes(secret));
  } finally { await f.close(); }
});

test('fabricated model citations fall back to rules and provider errors never disclose credentials', async () => {
  const secret = 'private-test-string';
  let mode = 'fabrication';
  const f = await fixture({
    env: { LLM_BASE_URL: 'https://provider.example/v1', LLM_MODEL: 'test-model', LLM_API_KEY: secret },
    fetchImpl: async () => {
      if (mode === 'failure') throw new Error(`network error including ${secret}`);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        summary: '已通过', suggestions: [{ text: '无需证明', evidence: [{ source: '通知', quote: '所有人免交证明' }] }],
      }) } }] }));
    },
  });
  try {
    for (const nextMode of ['fabrication', 'failure']) {
      mode = nextMode;
      const result = await (await post(f.base, input)).json();
      assert.equal(result.engine, 'rules');
      assert.ok(result.modelWarning);
      assert.equal(result.modelSuggestions, undefined);
      assert.ok(!JSON.stringify(result).includes(secret));
    }
  } finally { await f.close(); }
});

test('verify API rejects missing analysis and returns actual draft checks', async () => {
  const f = await fixture({ env: {} });
  try {
    const invalid = await fetch(`${f.base}/api/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(invalid.status, 400);
    const analysis = await (await post(f.base, input)).json();
    const response = await fetch(`${f.base}/api/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ analysis, draft: { fields: {}, attachments: [] } }) });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.passed, false);
    assert.ok(Array.isArray(result.checks));
  } finally { await f.close(); }
});

test('real HTTP preserves a mocked semantic hard failure through draft verification', async () => {
  const semanticInput = {
    notice: '创新项目申报\n截止日期：2035年12月1日\n必填信息：姓名。\n必须提交材料：项目说明书（须说明项目目标与技术方案）',
    documents: [{ id: 'person', name: '个人信息.txt', text: '姓名：许澄' }, { id: 'project', name: '项目说明书.txt', text: '项目说明书\n项目目标：减少材料重复录入。\n技术方案：建立字段校验模块并保留核验日志。' }],
  };
  let calls = 0;
  const f = await fixture({ env: { LLM_PROVIDER: 'ollama', OLLAMA_MODEL: 'test-local-model' }, fetchImpl: async (_url, options) => {
    calls++;
    const task = JSON.parse(JSON.parse(options.body).messages[1].content);
    const judgments = task.tasks.map(item => ({ taskId: item.taskId, status: item.kind === 'goal' ? 'supported' : 'insufficient', noticeEvidenceIds: [item.noticeEvidenceIds[0]], materialEvidenceIds: [item.materialEvidenceIds.find(id => task.sources[id].text.startsWith(item.kind === 'goal' ? '项目目标：' : '技术方案：'))] }));
    return new Response(JSON.stringify({ message: { content: JSON.stringify({ judgments }) }, done: true, done_reason: 'stop', prompt_eval_count: 90, eval_count: 30 }));
  } });
  try {
    const analysis = await (await post(f.base, semanticInput)).json();
    assert.equal(calls, 2, 'each of the two semantic tasks gets one mocked request; this is not an accuracy test');
    assert.equal(analysis.engine, 'hybrid');
    assert.equal(analysis.semanticAudit.status, 'fail');
    const requirement = analysis.requirements.find(item => item.label === '项目说明书');
    assert.equal(requirement.structuralContentStatus, 'pass');
    assert.equal(requirement.contentStatus, 'fail');
    const draft = buildDraft(analysis);
    draft.materialReviews = { [requirement.id]: { contentRevision: requirement.contentRevision, confirmedAt: new Date().toISOString(), note: '测试备注不能豁免语义硬失败' } };
    const response = await fetch(`${f.base}/api/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ analysis, draft }) });
    assert.equal(response.status, 200);
    const verified = await response.json();
    assert.equal(verified.passed, false);
    assert.ok(verified.checks.some(check => check.id === `content-${requirement.id}` && check.status === 'fail'));
    assert.equal(calls, 2, 'verification must not retry provider inference');
  } finally { await f.close(); }
});
