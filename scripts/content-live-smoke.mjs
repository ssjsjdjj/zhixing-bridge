/** Real HTTP + Ollama content-audit smoke test. Synthetic text; no mocked model. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildDraft, hasMaterialReview } from '../dist/engine.mjs';

function localBase(value) {
  const url = new URL(value || 'http://127.0.0.1:4173');
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) throw new Error('ZHIXING_LOCAL_URL 必须是无认证、路径、查询参数的本机 loopback HTTP 地址。');
  return url.origin;
}
const app = localBase(process.env.ZHIXING_LOCAL_URL);
const output = new URL('../tmp/content-live-smoke-result.json', import.meta.url);
const deadlineYear = new Date().getUTCFullYear() + 2;
const report = { startedAt: new Date().toISOString(), app, dataKind: 'synthetic', scope: '真实HTTP本地模型文本分析与材料内容核验集成；不包含OCR，也不鉴定印章真伪。', mockProvider: false, timeoutMs: 200000, checks: [] };

async function request(endpoint, body, timeoutMs = 200000) {
  const response = await fetch(new URL(endpoint, app), { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json', Origin: app } : {}, ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  let result;
  try { result = await response.json(); } catch { throw new Error(`${endpoint} 未返回JSON（HTTP ${response.status}）。`); }
  if (!response.ok) throw new Error(`${endpoint} HTTP ${response.status} ${result.code || ''} ${result.error || ''}`.trim());
  return result;
}

function evidenceCheck(analysis, input) {
  const sources = new Map([['通知原文', input.notice], ...input.documents.map(document => [document.name, document.text])]);
  const references = new Map();
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    if (typeof value.source === 'string' && typeof value.quote === 'string' && Object.hasOwn(value, 'line')) references.set(JSON.stringify([value.source, value.line, value.quote]), value);
    for (const nested of Object.values(value)) if (nested && typeof nested === 'object') walk(nested);
  };
  walk(analysis);
  assert.ok(references.size > 0, '没有返回可验证的原文依据');
  for (const reference of references.values()) {
    const source = sources.get(reference.source);
    assert.equal(typeof source, 'string', `引用来源不存在：${reference.source}`);
    assert.ok(Number.isInteger(reference.line) && reference.line > 0, '引用行号不是有效的1基整数');
    const line = source.split(/\r?\n/)[reference.line - 1];
    assert.ok(typeof line === 'string' && reference.quote.trim() && line.includes(reference.quote.trim()), `引用不在指定原文行：${reference.source}:${reference.line}`);
  }
  return { total: references.size, valid: references.size, allValid: true };
}

async function analyze(input) {
  assert.equal(report.checks.find(value => value.id === 'health')?.status, 'pass', '尚未确认本机Ollama配置，未发送材料分析请求。');
  const analysis = await request('/api/analyze', input);
  assert.equal(analysis.engine, 'hybrid', `未完成真实模型增强：${analysis.modelErrorCode || analysis.engine}`);
  assert.equal(analysis.provider, 'ollama', '实际模型提供方不是本地Ollama');
  assert.ok(Number(analysis.modelUsage?.total_tokens) > 0, '缺少真实模型token用量');
  assert.ok(Number(analysis.modelLatencyMs) > 0, '缺少真实模型推理耗时');
  assert.ok(analysis.modelEvidence?.length > 0, '模型没有返回原文证据');
  assert.equal(analysis.auditVersion, '0.6', '服务端没有运行v0.6内容核验');
  return { analysis, evidence: evidenceCheck(analysis, input) };
}

function summary(analysis, evidence) {
  return { engine: analysis.engine, provider: analysis.provider, model: analysis.model, modelUsage: analysis.modelUsage, modelLatencyMs: analysis.modelLatencyMs, modelEvidenceCount: analysis.modelEvidence.length, evidence, auditVersion: analysis.auditVersion, auditSummary: analysis.auditSummary, contentStates: analysis.requirements.map(item => ({ id: item.id, label: item.label, contentStatus: item.contentStatus, contentRevision: item.contentRevision })), modelSummary: analysis.modelSummary };
}

function confirmFieldsAndReviews(draft, analysis) {
  draft.manualOverrides = [...new Set([...(draft.manualOverrides || []), ...Object.keys(draft.fields).filter(key => String(draft.fields[key] ?? '').trim())])];
  draft.pendingConfirmations = [];
  draft.materialReviews ||= {};
  draft.materialReviewNotes ||= {};
  let approvals = 0;
  for (const requirement of analysis.requirements.filter(item => item.contentStatus === 'review')) {
    const note = '合成测试：已对照测试原件核对明确要求';
    draft.materialReviews[requirement.id] = { contentRevision: requirement.contentRevision, confirmedAt: new Date().toISOString(), note };
    draft.materialReviewNotes[requirement.id] = note;
    assert.ok(hasMaterialReview(draft, requirement), '压力测试未生成合法的人工复核记录');
    approvals++;
  }
  return approvals;
}

async function check(id, name, action) {
  const started = performance.now();
  try {
    const detail = await action();
    const result = { id, name, status: 'pass', elapsedMs: Math.round(performance.now() - started), ...detail };
    report.checks.push(result); console.log(JSON.stringify(result));
  } catch (error) {
    const result = { id, name, status: 'fail', elapsedMs: Math.round(performance.now() - started), error: String(error.message || error).slice(0, 1000) };
    report.checks.push(result); console.log(JSON.stringify(result));
  }
}

const notice = (title, extra = '') => `${title}（合成集成测试）\n报名截止日期：${deadlineYear}年12月31日18:00。\n必填信息：姓名、学号、学校。\n必须提交的材料：\n1. 报名表（填写完整）。\n2. 在读证明（须载明姓名、学号、学校及当前在读状态${extra}）。\n3. 项目说明书（必须写明项目目标与技术方案）。`;
const doc = (id, name, text) => ({ id, name, text });
const application = (name, studentId, school) => `报名表\n姓名：${name}\n学号：${studentId}\n学校：${school}\n联系电话：13977000001\n电子邮箱：integration@example.org\n队名：集成核验队`;
const enrollment = (name, studentId, school) => `在读证明\n姓名：${name}\n学号：${studentId}\n学校：${school}\n学籍状态：在读硕士研究生\n兹证明该生目前在本校注册学习。\n出具单位：${school}研究生管理处`;
const project = '项目说明书\n项目名称：实验室设备预约助手\n项目目标：减少重复预约并提醒设备维护。\n技术方案：采集预约日志，构建时间冲突检查模块，并通过历史记录验证。';
function task(id, title, name, studentId, school) {
  return { notice: notice(title), goal: '按通知核对材料正文，生成可核验的报名草稿。', documents: [doc(`${id}-app`, '报名表.txt', application(name, studentId, school)), doc(`${id}-proof`, '在读证明.txt', enrollment(name, studentId, school)), doc(`${id}-project`, '项目说明书.txt', project)] };
}

await check('health', '本机HTTP服务与免Key模型配置', async () => {
  const health = await request('/api/health', undefined, 10000);
  assert.equal(health.ok, true); assert.equal(health.localAvailable, true); assert.equal(health.modelConfigured, true); assert.equal(health.provider, 'ollama');
  return { provider: health.provider, model: health.model, localAvailable: health.localAvailable };
});

const full = task('full', '科研设备预约创意申报', '梁清淮', 'QH26019', '桐港大学');
const receipt = task('receipt', '开放实验周报名', '傅云舟', 'YZ26027', '临岳技术大学');
receipt.documents[1].text = '付款收据\n姓名：傅云舟\n学号：YZ26027\n学校：临岳技术大学\n收款项目：实验耗材费\n金额：36元\n本收据仅用于财务核销，不证明学籍或在读状态。';
const conflict = task('conflict', '研究生实践训练报名', '易南音', 'NY26038', '鹤汀理工学院');
conflict.documents[1].text = enrollment('易南吟', 'NY26083', '鹤汀理工学院');
const missing = task('missing', '低功耗创新方案征集', '陶知远', 'ZY26049', '霖溪大学');
missing.documents[2].text = '项目说明书\n项目名称：低功耗值守系统\n项目目标：减少实验室夜间空载耗电。\n技术方案：待补充';

for (const item of [
  { id: 'complete', name: '完整材料真实模型分析与核验', input: full, expected: true },
  { id: 'receipt-spoof', name: '含真实格式身份的收据冒充证明仍被阻止', input: receipt, expected: false },
  { id: 'identity-conflict', name: '跨文件姓名及学号冲突不能通过草稿确认消除', input: conflict, expected: false },
  { id: 'missing-plan', name: '必需技术方案占位符不能用备注豁免', input: missing, expected: false },
]) await check(item.id, item.name, async () => {
  const { analysis, evidence } = await analyze(item.input);
  const draft = buildDraft(analysis);
  const verification = await request('/api/verify', { draft, analysis });
  assert.equal(verification.passed, item.expected, `初次核验与预期不符：${verification.summary}`);
  let waiver = null;
  if (!item.expected) {
    assert.ok(analysis.requirements.some(requirement => requirement.contentStatus === 'fail'), '危险材料没有产生硬失败');
    const approvals = confirmFieldsAndReviews(draft, analysis);
    const forced = await request('/api/verify', { draft, analysis });
    assert.equal(forced.passed, false, '合法备注或字段确认绕过了危险材料内容问题');
    waiver = { approvals, explicitlyConfirmedFields: draft.manualOverrides, passedAfterConfirmation: forced.passed, checks: forced.checks.filter(value => value.status === 'fail') };
  }
  return { ...summary(analysis, evidence), expectedPass: item.expected, actualPass: verification.passed, verificationSummary: verification.summary, waiver, input: item.input };
});

await check('legitimate-review-and-invalidation', '公章真实性需人工复核，源文变化使旧记录失效', async () => {
  const input = task('review', '研究生设备维护实践登记', '季望辰', 'WC26061', '桥南工学院');
  input.notice = notice('研究生设备维护实践登记', '，并须人工复核公章真实性');
  input.documents[1].text += '\n学校公章';
  const original = await analyze(input);
  const requirement = original.analysis.requirements.find(value => value.label === '在读证明');
  assert.equal(requirement?.contentStatus, 'review', '公章真实性不应由文字自动判定');
  const draft = buildDraft(original.analysis);
  const automatic = await request('/api/verify', { draft, analysis: original.analysis });
  assert.equal(automatic.passed, false, '没有人工记录时不应自动通过');
  const approvals = confirmFieldsAndReviews(draft, original.analysis);
  assert.ok(approvals > 0, '没有真正的待复核项可供测试');
  const reviewed = await request('/api/verify', { draft, analysis: original.analysis });
  assert.equal(reviewed.passed, true, `合法人工记录未生效：${reviewed.summary}`);
  const revisedInput = structuredClone(input);
  revisedInput.documents[1].text += '\n附注：本次证明用于设备预约实践申请。';
  const revised = await analyze(revisedInput);
  const revisedRequirement = revised.analysis.requirements.find(value => value.id === requirement.id);
  assert.equal(revisedRequirement.contentStatus, 'review');
  assert.notEqual(revisedRequirement.contentRevision, requirement.contentRevision, '源文变化未更新复核revision');
  const revisedDraft = buildDraft(revised.analysis);
  revisedDraft.materialReviews = structuredClone(draft.materialReviews);
  assert.equal(hasMaterialReview(revisedDraft, revisedRequirement), false, '旧备注仍被判为当前有效');
  const stale = await request('/api/verify', { draft: revisedDraft, analysis: revised.analysis });
  assert.equal(stale.passed, false, '旧备注在来源变化后仍绕过核验');
  return { original: summary(original.analysis, original.evidence), revised: summary(revised.analysis, revised.evidence), automaticPass: automatic.passed, legalReviewPass: reviewed.passed, oldReviewAfterSourceChangePass: stale.passed, legalReviewRecords: approvals, oldRevision: requirement.contentRevision, revisedRevision: revisedRequirement.contentRevision, note: '这里只验证人工记录机制，不由脚本鉴定公章真伪。', input, revisedInput };
});

report.finishedAt = new Date().toISOString();
report.passed = report.checks.length === 6 && report.checks.every(value => value.status === 'pass');
report.realInference = report.checks.filter(value => ['complete', 'receipt-spoof', 'identity-conflict', 'missing-plan'].includes(value.id)).every(value => value.status === 'pass' && value.engine === 'hybrid' && value.provider === 'ollama' && value.modelUsage.total_tokens > 0) && report.checks.some(value => value.id === 'legitimate-review-and-invalidation' && value.status === 'pass');
await mkdir(new URL('../tmp/', import.meta.url), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: report.passed, realInference: report.realInference, checks: report.checks.length, output: fileURLToPath(output) }));
if (!report.passed || !report.realInference) process.exitCode = 1;
