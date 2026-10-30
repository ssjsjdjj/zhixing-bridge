/** Real local inference smoke test. No mock provider, API key or cloud request. */
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { SAMPLE_NOTICE, SAMPLE_DOCUMENTS, SAMPLE_GOAL } from '../dist/engine.mjs';
import { loadLocalConfig } from './local-config.mjs';

const { appURL: app, baseURL: runtime, model, visionModel, baseSource } = await loadLocalConfig();
const resultPath = new URL('../tmp/local-smoke-result.json', import.meta.url);
const result = { startedAt: new Date().toISOString(), app, runtime, model, visionModel, baseSource, checks: [], realInference: false, visionVerified: false };

async function json(url, body, timeoutMs = 200_000) {
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  let output;
  try { output = await response.json(); } catch { throw new Error(`接口返回非JSON：${new URL(url).pathname} (${response.status})`); }
  if (!response.ok) throw new Error(`接口失败：${new URL(url).pathname} (${response.status}; ${String(output.code || 'UNKNOWN')})`);
  return output;
}
async function check(name, run, required = true) {
  const start = performance.now();
  try {
    const detail = await run();
    const entry = { name, required, status: 'pass', elapsedMs: Math.round(performance.now() - start), ...detail };
    result.checks.push(entry); console.log(JSON.stringify(entry)); return entry;
  } catch (error) {
    // All prompts are bundled synthetic examples; do not reflect arbitrary provider bodies.
    const entry = { name, required, status: 'fail', elapsedMs: Math.round(performance.now() - start), error: error instanceof assert.AssertionError ? error.message : String(error.message || '接口请求失败').slice(0, 400) };
    result.checks.push(entry); console.log(JSON.stringify(entry)); return entry;
  }
}
function skipCheck(name, reason) {
  const entry = { name, required: true, status: 'skip', reason };
  result.checks.push(entry); console.log(JSON.stringify(entry));
}

const appHealth = await check('本地应用与免Key模型配置', async () => {
  const health = await json(`${app}/api/health`, undefined, 10_000);
  assert.equal(health.ok, true, '应用health未成功');
  assert.equal(health.localAvailable, true, '应用不是允许本机模型的本地服务');
  assert.equal(health.modelConfigured, true, '本地模型尚未配置');
  assert.equal(health.provider, 'ollama', '当前实际配置不是Ollama');
  assert.equal(health.model, model, '应用文本模型与选定配置不一致');
  assert.equal(health.visionModel, visionModel, '应用视觉模型与选定配置不一致');
  return { provider: health.provider, model: health.model, visionConfigured: health.visionConfigured, localAvailable: health.localAvailable, configSource: health.configSource };
});

await check('Ollama真实运行时与模型能力', async () => {
  const [version, activeBefore, show] = await Promise.all([
    json(`${runtime}/api/version`, undefined, 10_000),
    json(`${runtime}/api/ps`, undefined, 10_000),
    json(`${runtime}/api/show`, { model }, 15_000),
  ]);
  assert.ok(typeof version.version === 'string', '运行时没有返回版本');
  assert.ok(Array.isArray(show.capabilities), '模型未返回能力信息');
  assert.ok(show.capabilities.includes('completion'), '模型不支持文本补全');
  return { version: version.version, capabilities: show.capabilities, details: show.details || null, activeBefore: (activeBefore.models || []).map(({ name, size, size_vram }) => ({ name, size, size_vram })) };
});

if (appHealth.status === 'pass') await check('真实千问材料分析与证据保留', async () => {
  const analysis = await json(`${app}/api/analyze`, { notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS, goal: SAMPLE_GOAL });
  assert.equal(analysis.engine, 'hybrid', `没有使用真实模型增强：${analysis.modelErrorCode || analysis.engine}`);
  assert.equal(analysis.provider, 'ollama', '结果并非来自本地Ollama');
  assert.ok(analysis.modelSummary || analysis.modelSuggestions?.length, '模型没有返回实际分析内容');
  assert.ok(analysis.modelUsage && Number(analysis.modelUsage.total_tokens) > 0, '缺少真实推理token计数');
  assert.ok(Number(analysis.modelLatencyMs) > 0, '缺少真实模型调用耗时');
  assert.ok(analysis.conflicts?.some(item => item.field === 'phone'), '既有联系电话冲突被丢失');
  assert.ok(analysis.requirements?.some(item => item.label === '在读证明' && item.status === 'missing'), '缺失证明检查被丢失');
  const sources = new Map([['通知原文', SAMPLE_NOTICE], ['通知', SAMPLE_NOTICE], ...SAMPLE_DOCUMENTS.map(d => [d.name, d.text])]);
  for (const evidence of analysis.modelEvidence || []) assert.ok(sources.get(evidence.source)?.includes(evidence.quote), '模型证据没有在输入原文中出现');
  result.realInference = true;
  return { provider: analysis.provider, model: analysis.model, modelUsage: analysis.modelUsage, modelLatencyMs: analysis.modelLatencyMs, modelEvidenceCount: analysis.modelEvidence?.length || 0, summary: analysis.modelSummary, ruleIssuesPreserved: true };
});
else skipCheck('真实千问材料分析与证据保留', '未确认应用使用选定的本地Ollama模型，未发送材料分析请求。');

const fixture = new URL('../tmp/fixtures/在读证明_图片.png', import.meta.url);
let image;
try { image = await readFile(fixture); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  result.checks.push({ name: '真实千问视觉转写', required: false, status: 'skip', reason: '缺少合成图片测试文件；没有把视觉能力标记为通过。' });
  console.log(JSON.stringify(result.checks.at(-1)));
}
if (image && appHealth.status === 'pass') await check('真实千问视觉转写', async () => {
  const ocr = await json(`${app}/api/ocr`, { name: '在读证明_图片.png', pages: [{ page: 1, imageDataUrl: `data:image/png;base64,${image.toString('base64')}` }] });
  assert.equal(ocr.provider, 'ollama', 'OCR并非本地Ollama推理');
  const page = ocr.pages?.find(item => item.page === 1);
  assert.equal(page?.method, 'vision', 'OCR结果没有标记视觉模型来源');
  const normalized = String(page?.text || '').replace(/\s+/g, '');
  for (const expected of ['林知远', '2027000123', '13800000001']) assert.ok(normalized.includes(expected), `视觉结果未正确识别测试字段：${expected}`);
  result.visionVerified = true;
  return { provider: ocr.provider, model: ocr.model, recognizedText: page.text, usage: ocr.usage || null, expectedFieldsPresent: true };
});
else if (image) skipCheck('真实千问视觉转写', '未确认应用使用选定的本地Ollama模型，未发送图片转写请求。');

await check('实际模型驻留与GPU信息', async () => {
  const state = await json(`${runtime}/api/ps`, undefined, 10_000);
  const active = (state.models || []).map(({ name, model, size, size_vram, context_length }) => ({ name, model, size, size_vram, context_length }));
  assert.ok(active.length, '推理结束后没有检测到实际驻留模型');
  return { active };
});

result.finishedAt = new Date().toISOString();
result.passed = result.checks.every(item => !item.required || item.status === 'pass');
await mkdir(new URL('../tmp/', import.meta.url), { recursive: true });
await writeFile(resultPath, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ passed: result.passed, realInference: result.realInference, visionVerified: result.visionVerified, resultPath: fileURLToPath(resultPath) }));
if (!result.passed) process.exitCode = 1;
