import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiHandler } from '../lib/api.mjs';
import { completion, environmentConfig, validatePublicBase } from '../lib/model.mjs';
import { SAMPLE_NOTICE, SAMPLE_DOCUMENTS } from '../dist/engine.mjs';

const secret = 'example-session-protection-secret-for-tests-only';
const fakeKey = 'unit-test-only-secret-key';
const baseEnv = { SESSION_SECRET: secret };
const providerEnv = { ...baseEnv, DASHSCOPE_API_KEY: fakeKey };
// Isolate the legacy cloud field/evidence adapter from the dedicated v0.7 semantic path.
const fieldNotice = SAMPLE_NOTICE.replace('（介绍项目目标与技术方案）', '（提交完整正文）');
const input = { notice: fieldNotice, documents: SAMPLE_DOCUMENTS, goal: '准备演示报名材料' };
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jxIoAAAAASUVORK5CYII=';
const reply = (text, status = 200, usage = undefined) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: text } }], usage }), { status });
function req(route, value, { cookie, origin } = {}) {
  return new Request(`https://app.example${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) }, body: JSON.stringify(value) });
}
const connectBody = { provider: 'qwen', apiKey: fakeKey, model: 'qwen3-vl-plus', visionModel: 'qwen3-vl-plus' };

test('session connection performs a provider call and stores only an encrypted HttpOnly cookie', async () => {
  let calls = 0; let sent;
  const api = createApiHandler({ env: baseEnv, fetchImpl: async (url, options) => { calls++; sent = { url, options }; return reply('ZHIXING_OK'); } });
  const connected = await api(req('/api/model/connect', connectBody));
  assert.equal(connected.status, 200); assert.equal(calls, 1);
  const payload = await connected.json(); assert.equal(payload.ok, true); assert.equal(payload.provider, 'qwen');
  const cookie = connected.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/); assert.match(cookie, /Secure/); assert.match(cookie, /Max-Age=28800/);
  assert.ok(!cookie.includes(fakeKey)); assert.ok(!JSON.stringify(payload).includes(fakeKey));
  assert.equal(sent.url, 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
  assert.equal(sent.options.redirect, 'error'); assert.equal(sent.options.headers.Authorization, `Bearer ${fakeKey}`);
  const health = await (await api(new Request('https://app.example/api/health', { headers: { cookie: cookie.split(';')[0] } }))).json();
  assert.equal(health.modelConfigured, true); assert.equal(health.configSource, 'session'); assert.equal(health.visionModel, 'qwen3-vl-plus');
  const tampered = cookie.split(';')[0].slice(0, -7) + 'invalid';
  const other = await (await api(new Request('https://app.example/api/health', { headers: { cookie: tampered } }))).json();
  assert.equal(other.modelConfigured, false);
  const disconnected = await api(req('/api/model/disconnect', {})); assert.match(disconnected.headers.get('set-cookie'), /Max-Age=0/);
});

test('failed model authentication never stores credentials or echoes provider messages', async () => {
  const api = createApiHandler({ env: baseEnv, fetchImpl: async () => new Response(`provider echoed ${fakeKey}`, { status: 401 }) });
  const response = await api(req('/api/model/connect', connectBody));
  assert.equal(response.status, 401); assert.equal(response.headers.get('set-cookie'), null);
  const body = await response.json(); assert.equal(body.code, 'MODEL_AUTH_FAILED'); assert.ok(!JSON.stringify(body).includes(fakeKey));
});

test('session configuration rejects loopback, private IPs, unsafe protocols and URL credentials before network calls', async () => {
  let calls = 0; const api = createApiHandler({ env: baseEnv, fetchImpl: async () => { calls++; return reply('ZHIXING_OK'); } });
  for (const baseURL of ['http://api.example/v1', 'https://localhost/v1', 'https://127.0.0.1/v1', 'https://10.0.0.3/v1', 'https://[::1]/v1', 'https://api.local/v1', 'https://user:pass@api.example/v1', 'https://api.example/v1?token=x', 'https://127.0.0.1.nip.io/v1']) {
    const response = await api(req('/api/model/connect', { ...connectBody, provider: 'custom', baseURL }));
    assert.equal(response.status, 400, baseURL);
  }
  assert.equal(calls, 0);
  assert.equal(validatePublicBase('https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'), 'https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');
});

test('DASHSCOPE key alias supplies Qwen defaults and session connection requires a server secret', async () => {
  const config = environmentConfig({ DASHSCOPE_API_KEY: fakeKey });
  assert.equal(config.model, 'qwen3-vl-plus'); assert.equal(config.provider, 'qwen');
  let calls = 0; const api = createApiHandler({ env: {}, fetchImpl: async () => { calls++; return reply('ZHIXING_OK'); } });
  const response = await api(req('/api/model/connect', connectBody)); assert.equal(response.status, 503); assert.equal((await response.json()).code, 'SESSION_NOT_CONFIGURED'); assert.equal(calls, 0);
});

test('OCR proxy sends actual image_url payload to the vision model and returns recognized page text', async () => {
  const calls = []; const api = createApiHandler({ env: { ...providerEnv, LLM_VISION_MODEL: 'vision-test-model' }, fetchImpl: async (url, options) => { calls.push({ url, options, body: JSON.parse(options.body) }); return reply('在读证明\n姓名：林知远\n学号：2027000123', 200, { prompt_tokens: 20, completion_tokens: 12, total_tokens: 32 }); } });
  const response = await api(req('/api/ocr', { name: '在读证明.png', pages: [{ page: 3, imageDataUrl: png }] }));
  assert.equal(response.status, 200); const result = await response.json();
  assert.equal(result.pages[0].page, 3); assert.equal(result.pages[0].method, 'vision'); assert.match(result.pages[0].text, /2027000123/);
  assert.equal(calls[0].body.model, 'vision-test-model'); assert.equal(calls[0].body.messages[1].content[1].type, 'image_url');
  assert.equal(calls[0].body.messages[1].content[1].image_url.url, png); assert.equal(calls[0].options.redirect, 'error');
  assert.ok(!JSON.stringify(result).includes(fakeKey)); assert.equal(result.usage[0].total_tokens, 32);
});

test('OCR rejects no configuration, corrupt image signatures, duplicate pages and empty/refusal output', async () => {
  const noModel = createApiHandler({ env: baseEnv });
  const missing = await noModel(req('/api/ocr', { name: 'x.png', pages: [{ page: 1, imageDataUrl: png }] }));
  assert.equal(missing.status, 503); assert.equal((await missing.json()).code, 'MODEL_NOT_CONFIGURED');
  let mode = ''; let calls = 0; const api = createApiHandler({ env: providerEnv, fetchImpl: async () => { calls++; return reply(mode); } });
  const corrupt = await api(req('/api/ocr', { name: 'x.png', pages: [{ page: 1, imageDataUrl: 'data:image/png;base64,aGVsbG8gd29ybGQgaGVsbG8=' }] }));
  assert.equal(corrupt.status, 400); assert.equal(calls, 0);
  const duplicate = await api(req('/api/ocr', { name: 'x.png', pages: [{ page: 1, imageDataUrl: png }, { page: 1, imageDataUrl: png }] }));
  assert.equal(duplicate.status, 400); assert.equal(calls, 0);
  for (mode of ['', '[无可读文字]', '抱歉，我无法识别图片']) {
    const response = await api(req('/api/ocr', { name: 'x.png', pages: [{ page: 1, imageDataUrl: png }] }));
    assert.ok([422, 502].includes(response.status));
    assert.ok((await response.json()).code.startsWith('OCR_') || mode === '');
  }
});

test('model field enhancement is source bound and cannot erase existing rule conflicts', async () => {
  const api = createApiHandler({ env: providerEnv, fetchImpl: async () => reply(JSON.stringify({
    summary: '材料中联系电话不一致。', suggestions: [{ text: '核对联系电话。', evidence: [{ source: '个人信息.txt', quote: '联系电话：13800000001' }] }],
    fields: [{ field: 'phone', value: '13800000001', evidence: [{ source: '个人信息.txt', quote: '联系电话：13800000001' }] }],
  }), 200, { total_tokens: 100 }) });
  const result = await (await api(req('/api/analyze', input))).json();
  assert.equal(result.engine, 'hybrid'); assert.ok(result.conflicts.some(c => c.field === 'phone'));
  assert.ok(result.findings.some(f => f.type === 'conflict' && f.field === 'phone'));
  assert.equal(result.modelEvidence[0].line, 4); assert.equal(result.modelUsage.total_tokens, 100);
});

test('fabricated semantic fields force honest rule fallback with a safe error code', async () => {
  const api = createApiHandler({ env: providerEnv, fetchImpl: async () => reply(JSON.stringify({ summary: '任意', suggestions: [], fields: [{ field: 'name', value: '不存在的人', evidence: [{ source: '个人信息.txt', quote: '姓名：林知远' }] }] })) });
  const result = await (await api(req('/api/analyze', input))).json();
  assert.equal(result.engine, 'rules'); assert.equal(result.modelErrorCode, 'MODEL_EVIDENCE_INVALID'); assert.equal(result.profile.name, '林知远');
});

test('API enforces same-origin and bounds oversized OCR JSON before provider calls', async () => {
  let calls = 0; const api = createApiHandler({ env: providerEnv, fetchImpl: async () => { calls++; return reply('not called'); } });
  const cross = await api(req('/api/model/connect', connectBody, { origin: 'https://attacker.example' })); assert.equal(cross.status, 403);
  const oversized = new Request('https://app.example/api/ocr', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': String(13 * 1024 * 1024) }, body: '{}' });
  const rejected = await api(oversized); assert.equal(rejected.status, 413); assert.equal(calls, 0);
});

test('provider quota errors and timeouts use safe classifications', async () => {
  const config = environmentConfig(providerEnv);
  await assert.rejects(() => completion(config, [], { fetchImpl: async () => new Response(JSON.stringify({ error: { code: 'insufficient_quota', message: fakeKey } }), { status: 429 }) }), e => e.code === 'MODEL_QUOTA_EXCEEDED' && !e.message.includes(fakeKey));
  await assert.rejects(() => completion(config, [], { timeoutMs: 10, fetchImpl: async (_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error(fakeKey)))) }), e => e.code === 'MODEL_TIMEOUT' && !e.message.includes(fakeKey));
});
