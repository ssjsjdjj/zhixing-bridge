import { analyzeCase, verifyDraft } from '../dist/engine.mjs';
import { ModelError, environmentConfig, parseSessionConfig, completion, enhanceAnalysis, recognizePages, localModels, validateLocalBase } from './model.mjs';

const COOKIE_NAME = 'zhixing_model_session';
const MAX_AGE = 8 * 60 * 60;
const encoder = new TextEncoder();
export class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
function json(status, body, headers = {}) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...headers } }); }

function bytesToBase64(bytes) { let output = ''; for (const byte of bytes) output += String.fromCharCode(byte); return btoa(output).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function base64ToBytes(value) { const normalized = value.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(normalized + '='.repeat((4 - normalized.length % 4) % 4)), c => c.charCodeAt(0)); }
async function sessionKey(secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new ApiError(503, 'SESSION_NOT_CONFIGURED', '服务端会话保护尚未配置，请联系部署者配置 SESSION_SECRET。');
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function seal(config, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = encoder.encode(JSON.stringify({ config, expiresAt: Date.now() + MAX_AGE * 1000 }));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sessionKey(secret), payload));
  const all = new Uint8Array(iv.length + encrypted.length); all.set(iv); all.set(encrypted, iv.length); return bytesToBase64(all);
}
async function unseal(value, secret, allowLocalModels) {
  try {
    if (!value || value.length > 3500) return null;
    const all = base64ToBytes(value), key = await sessionKey(secret);
    const payload = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0,12) }, key, all.subarray(12))));
    if (!payload.expiresAt || payload.expiresAt < Date.now()) return null;
    // Revalidate URLs and bounded values rather than trusting stale encrypted data.
    const c = payload.config; return parseSessionConfig({ provider: c.provider, apiKey: c.key, baseURL: c.base, model: c.model, visionModel: c.visionModel }, { allowLocalModels });
  } catch { return null; }
}
function cookie(request, value, maxAge = MAX_AGE) { return `${COOKIE_NAME}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Strict${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`; }
async function getConfig(request, env, allowLocalModels) {
  const raw = request.headers.get('cookie') || '';
  const value = raw.split(';').map(p => p.trim()).find(p => p.startsWith(`${COOKIE_NAME}=`))?.slice(COOKIE_NAME.length + 1);
  const session = value ? await unseal(value, env.SESSION_SECRET, allowLocalModels) : null;
  return session || environmentConfig(env, { allowLocalModels });
}
async function readJson(request, limit) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) throw new ApiError(415, 'CONTENT_TYPE_REQUIRED', '请使用 application/json。');
  if (Number(request.headers.get('content-length')) > limit) throw new ApiError(413, 'BODY_TOO_LARGE', '请求内容超过接口大小限制。');
  let bytes = 0; const chunks = []; const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'INVALID_JSON', '请求正文为空。');
  try {
    while (true) { const { value, done } = await reader.read(); if (done) break; bytes += value.byteLength; if (bytes > limit) { await reader.cancel(); throw new ApiError(413, 'BODY_TOO_LARGE', '请求内容超过接口大小限制。'); } chunks.push(value); }
  } finally { reader.releaseLock(); }
  const data = new Uint8Array(bytes); let position = 0; for (const chunk of chunks) { data.set(chunk, position); position += chunk.length; }
  let body;
  try { body = JSON.parse(new TextDecoder().decode(data)); } catch { throw new ApiError(400, 'INVALID_JSON', 'JSON 格式不正确。'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'INVALID_JSON', '请求内容必须是对象。'); return body;
}
function validateCase(body) {
  if (typeof body.notice !== 'string' || body.notice.length > 150000 || !body.notice.trim()) throw new ApiError(400, 'INVALID_INPUT', '请提供不超过150000字的通知正文。');
  if (body.goal !== undefined && (typeof body.goal !== 'string' || body.goal.length > 10000)) throw new ApiError(400, 'INVALID_INPUT', '任务目标格式不正确或过长。');
  if (!Array.isArray(body.documents) || body.documents.length > 40) throw new ApiError(400, 'INVALID_INPUT', '材料应为数组，最多40份。');
  let total = body.notice.length;
  const names = new Set();
  const documents = [];
  for (const doc of body.documents) {
    if (!doc || typeof doc.name !== 'string' || !doc.name.trim() || doc.name.length > 300 || typeof doc.text !== 'string' || doc.text.length > 150000) throw new ApiError(400, 'INVALID_INPUT', '材料名称或正文不正确。');
    total += doc.text.length;
    if (names.has(doc.name) || ['通知', '通知原文', '竞赛通知'].includes(doc.name)) throw new ApiError(400, 'AMBIGUOUS_SOURCE', '材料名称须唯一，且不能使用通知保留名称，请重命名后重试。');
    names.add(doc.name);
    if (doc.id !== undefined && (typeof doc.id !== 'string' || !doc.id || doc.id.length > 200)) throw new ApiError(400, 'INVALID_INPUT', '材料标识格式不正确。');
    if (doc.quality !== undefined && (!doc.quality || typeof doc.quality !== 'object' || !['low', 'unknown', 'manual'].includes(doc.quality.status))) throw new ApiError(400, 'INVALID_INPUT', '材料识别质量标记不正确。');
    documents.push({ ...(doc.id ? { id: doc.id } : {}), name: doc.name, text: doc.text, ...(doc.quality ? { quality: { status: doc.quality.status } } : {}) });
  }
  if (total > 500000) throw new ApiError(413, 'TEXT_TOO_LARGE', '材料总文本超过500000字。');
  return { notice: body.notice, documents, goal: body.goal || '' };
}

/** API entry point shared by Cloudflare Worker and the local Node server. */
export function createApiHandler({ env = {}, fetchImpl = globalThis.fetch, allowLocalModels = false } = {}) {
  return async function handleApi(request) {
    try {
      const url = new URL(request.url);
      if (!url.pathname.startsWith('/api/')) return json(404, { error: '接口不存在。', code: 'NOT_FOUND' });
      if (request.method === 'POST') {
        if (request.headers.get('origin') && request.headers.get('origin') !== url.origin || request.headers.get('sec-fetch-site') === 'cross-site') throw new ApiError(403, 'ORIGIN_REJECTED', '只接受同源请求。');
      }
      const config = await getConfig(request, env, allowLocalModels);
      if (request.method === 'GET' && url.pathname === '/api/health') return json(200, { ok: true, modelConfigured: Boolean(config), model: config?.model || null, provider: config?.provider || null, visionConfigured: Boolean(config?.visionModel), visionModel: config?.visionModel || null, configSource: config?.source || 'none', modelRuntime: config?.runtime || (config ? 'cloud' : null), localAvailable: allowLocalModels === true, localBaseURL: allowLocalModels && config?.provider === 'ollama' ? validateLocalBase(config.base) : null, visionCapabilityVerified: false, sessionAvailable: typeof env.SESSION_SECRET === 'string' && env.SESSION_SECRET.length >= 32 });
      if (request.method === 'GET' && url.pathname === '/api/local/models') {
        if (!allowLocalModels) throw new ApiError(403, 'LOCAL_ONLY', '本地模型发现仅在本机运行的知行桥中可用。');
        const baseURL = validateLocalBase(config?.provider === 'ollama' ? config.base : env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434');
        return json(200, { ...await localModels({ base: baseURL, fetchImpl }), baseURL });
      }
      if (request.method === 'POST' && url.pathname === '/api/model/connect') {
        // Validate the session protection before spending any provider tokens.
        await sessionKey(env.SESSION_SECRET);
        const supplied = parseSessionConfig(await readJson(request, 16 * 1024), { allowLocalModels });
        const test = await completion(supplied, [{ role: 'user', content: 'Reply with exactly ZHIXING_OK and nothing else.' }], { fetchImpl, timeoutMs: supplied.provider === 'ollama' ? 120_000 : 20_000 });
        if (test.text !== 'ZHIXING_OK') throw new ModelError('MODEL_RESPONSE_INVALID', '连接请求成功，但模型未返回预期测试结果，请核对模型设置。');
        return json(200, { ok: true, provider: supplied.provider, model: supplied.model, visionModel: supplied.visionModel, modelRuntime: supplied.runtime || 'cloud', latencyMs: test.latencyMs, message: '文本连接已验证；图像能力将在实际识别时验证。' }, { 'Set-Cookie': cookie(request, await seal(supplied, env.SESSION_SECRET)) });
      }
      if (request.method === 'POST' && url.pathname === '/api/model/disconnect') { await readJson(request, 1024); return json(200, { ok: true }, { 'Set-Cookie': cookie(request, '', 0) }); }
      if (request.method === 'POST' && url.pathname === '/api/analyze') {
        const input = validateCase(await readJson(request, 2 * 1024 * 1024));
        const rules = analyzeCase(input); return json(200, config ? await enhanceAnalysis(input, rules, config, fetchImpl) : rules);
      }
      if (request.method === 'POST' && url.pathname === '/api/ocr') {
        if (!config) throw new ApiError(503, 'MODEL_NOT_CONFIGURED', '请先连接支持图像输入的模型，再使用视觉识别。');
        return json(200, await recognizePages(await readJson(request, 12 * 1024 * 1024), config, fetchImpl));
      }
      if (request.method === 'POST' && url.pathname === '/api/verify') {
        const body = await readJson(request, 2 * 1024 * 1024);
        if (!body.draft || typeof body.draft !== 'object' || !body.analysis || typeof body.analysis !== 'object' || !Array.isArray(body.analysis.requirements)) throw new ApiError(400, 'INVALID_INPUT', '请提供草稿和分析结果。');
        return json(200, verifyDraft(body.draft, body.analysis));
      }
      throw new ApiError(404, 'NOT_FOUND', '接口不存在。');
    } catch (error) {
      if (error instanceof ApiError || error instanceof ModelError) return json(error.status, { error: error.message, code: error.code });
      return json(500, { error: '处理失败，请检查输入后重试。', code: 'INTERNAL_ERROR' });
    }
  };
}
