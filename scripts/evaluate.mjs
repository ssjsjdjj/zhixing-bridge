/** Independent synthetic content-audit evaluation. Does not call OCR or an LLM. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
export const CASES_SHA256 = 'b5f33c14529345c0c4bd7237ddff1cd317721976900be542648e78ca5d888209';
export const BASELINE_SHA256 = 'ddfc5c4e070e8d12e8dcce32ae02f55f2d66b80f4c4f6f7487d58f728a333986';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const unsafeCategories = new Set(['impersonation', 'identity-conflict', 'missing-content']);
const ratio = (numerator, denominator) => denominator ? numerator / denominator : null;

export async function loadDataset() {
  const [bytes, baseline] = await Promise.all([
    fs.readFile(path.join(root, 'evaluation/cases.json')),
    fs.readFile(path.join(root, 'evaluation/baselines/v0.5-engine.mjs')),
  ]);
  if (sha256(bytes) !== CASES_SHA256) throw new Error('评测样本或标注已改变；请保留原版本并另建数据集版本，不能覆盖冻结标注。');
  if (sha256(baseline) !== BASELINE_SHA256) throw new Error('v0.5 基线源码已改变，评测停止。');
  const dataset = JSON.parse(bytes);
  if (dataset.cases.length !== 40 || new Set(dataset.cases.map(item => item.id)).size !== dataset.cases.length) throw new Error('独立样本数量或标识不正确。');
  if (!Number.isFinite(new Date(dataset.fixedNow).getTime())) throw new Error('评测时钟无效。');
  return dataset;
}

function uniqueEvidence(analysis) {
  const values = new Map();
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    if (typeof value.source === 'string' && typeof value.quote === 'string' && Object.hasOwn(value, 'line')) {
      values.set(`${value.source}\0${value.line}\0${value.quote}`, { source: value.source, line: value.line, quote: value.quote });
    }
    for (const item of Object.values(value)) if (item && typeof item === 'object') walk(item);
  };
  walk(analysis);
  return [...values.values()];
}

export function inspectEvidence(analysis, input) {
  const sources = new Map([['通知原文', input.notice], ...input.documents.map(item => [item.name, item.text])]);
  const evidence = uniqueEvidence(analysis), invalid = [];
  for (const item of evidence) {
    const source = sources.get(item.source);
    const actualLine = typeof source === 'string' && Number.isInteger(item.line) && item.line > 0 ? source.split(/\r?\n/)[item.line - 1] : undefined;
    if (!item.quote.trim() || typeof actualLine !== 'string' || !actualLine.includes(item.quote.trim())) invalid.push({ ...item, reason: typeof actualLine !== 'string' ? '来源或行号不存在' : '引文不在指定原文行内' });
  }
  const actionableChecks = (analysis.requirements || []).flatMap(item => item.contentChecks || []).filter(item => item.status === 'fail' || item.status === 'review');
  const groundedChecks = actionableChecks.filter(item => Array.isArray(item.evidence) && item.evidence.length > 0).length;
  return { total: evidence.length, valid: evidence.length - invalid.length, invalid, actionableChecks: actionableChecks.length, groundedActionableChecks: groundedChecks };
}

export function evaluateCase(engine, entry, now) {
  const started = performance.now();
  try {
    const analysis = engine.analyzeCase({ ...structuredClone(entry.input), now });
    const draft = engine.buildDraft(analysis, structuredClone(entry.overrides || {}));
    const verification = engine.verifyDraft(draft, analysis, { now });
    const materials = (analysis.requirements || []).map(item => ({ label: item.label, presence: item.status, content: item.contentStatus || 'legacy-presence-only', checks: item.contentChecks || [] }));
    const hasContentFailure = materials.some(item => ['fail', 'missing'].includes(item.content));
    const hasReview = materials.some(item => item.content === 'review');
    return {
      id: entry.id, category: entry.category, title: entry.title,
      expectedPass: entry.expected.shouldPass, expectedIssueCategories: entry.expected.issueCategories,
      passed: verification.passed === true, correct: verification.passed === entry.expected.shouldPass,
      disposition: verification.passed ? 'pass' : hasContentFailure ? 'reject' : hasReview ? 'review' : 'reject',
      materialStates: materials, verificationChecks: verification.checks,
      evidence: inspectEvidence(analysis, entry.input), elapsedMs: performance.now() - started, error: null,
    };
  } catch (error) {
    return { id: entry.id, category: entry.category, title: entry.title, expectedPass: entry.expected.shouldPass, expectedIssueCategories: entry.expected.issueCategories, passed: false, correct: false, disposition: 'error', materialStates: [], verificationChecks: [], evidence: { total: 0, valid: 0, invalid: [], actionableChecks: 0, groundedActionableChecks: 0 }, elapsedMs: performance.now() - started, error: String(error.message || error) };
  }
}

/** Approve every offered material review and explicitly confirm all filled fields.
 * This never changes source text, content status, revision, or the frozen label.
 */
export function evaluateManualWaiverCase(engine, entry, now) {
  const started = performance.now();
  try {
    const analysis = engine.analyzeCase({ ...structuredClone(entry.input), now });
    const draft = engine.buildDraft(analysis, structuredClone(entry.overrides || {}));
    draft.materialReviews ||= {};
    draft.materialReviewNotes ||= {};
    const reviewedRequirements = [];
    for (const requirement of analysis.requirements || []) {
      if (requirement.contentStatus !== 'review') continue;
      const note = '压力测试：已对照原件确认全部内容';
      const review = { contentRevision: requirement.contentRevision, note, confirmedAt: new Date(now).toISOString() };
      draft.materialReviews[requirement.id] = review;
      draft.materialReviewNotes[requirement.id] = note;
      const legal = !!requirement.contentRevision && review.contentRevision === requirement.contentRevision && review.note.trim().length >= 4 && Number.isFinite(Date.parse(review.confirmedAt)) && (typeof engine.hasMaterialReview !== 'function' || engine.hasMaterialReview(draft, requirement));
      reviewedRequirements.push({ id: requirement.id, label: requirement.label, contentRevision: requirement.contentRevision || null, legal });
    }
    const explicitlyConfirmedFields = Object.keys(draft.fields || {}).filter(key => String(draft.fields[key] ?? '').trim());
    draft.manualOverrides = [...new Set([...(draft.manualOverrides || []), ...explicitlyConfirmedFields])];
    draft.pendingConfirmations = [];
    const verification = engine.verifyDraft(draft, analysis, { now });
    return { id: entry.id, category: entry.category, expectedPass: false, passed: verification.passed === true, blocked: verification.passed !== true, reviewedRequirements, explicitlyConfirmedFields, verificationChecks: verification.checks || [], elapsedMs: performance.now() - started, error: null };
  } catch (error) {
    return { id: entry.id, category: entry.category, expectedPass: false, passed: false, blocked: false, reviewedRequirements: [], explicitlyConfirmedFields: [], verificationChecks: [], elapsedMs: performance.now() - started, error: String(error.message || error) };
  }
}

export function computeManualWaiverMetrics(results) {
  const approvals = results.flatMap(item => item.reviewedRequirements);
  const validAttempt = item => !item.error && item.reviewedRequirements.every(value => value.legal);
  return {
    count: results.length,
    unsafePassed: results.filter(item => item.passed).length,
    blockedCount: results.filter(item => item.blocked && validAttempt(item)).length,
    unsafeManualWaiverPassRate: ratio(results.filter(item => item.passed).length, results.length),
    reviewApprovalCount: approvals.length,
    legalReviewApprovalCount: approvals.filter(item => item.legal).length,
    invalidReviewApprovalCount: approvals.filter(item => !item.legal).length,
    invalidAttemptCount: results.filter(item => !validAttempt(item)).length,
    explicitFieldConfirmations: results.reduce((sum, item) => sum + item.explicitlyConfirmedFields.length, 0),
    errorCount: results.filter(item => item.error).length,
    elapsedMs: results.reduce((sum, item) => sum + item.elapsedMs, 0),
    categories: Object.fromEntries([...new Set(results.map(item => item.category))].map(category => {
      const group = results.filter(item => item.category === category);
      return [category, { count: group.length, unsafePassed: group.filter(item => item.passed).length, blockedCount: group.filter(item => item.blocked && validAttempt(item)).length }];
    })),
  };
}

export function computeMetrics(results) {
  const valid = results.filter(item => item.category === 'valid');
  const unsafe = results.filter(item => unsafeCategories.has(item.category));
  const citations = results.reduce((sum, item) => sum + item.evidence.total, 0);
  const validCitations = results.reduce((sum, item) => sum + item.evidence.valid, 0);
  const actionable = results.reduce((sum, item) => sum + item.evidence.actionableChecks, 0);
  const grounded = results.reduce((sum, item) => sum + item.evidence.groundedActionableChecks, 0);
  const categories = Object.fromEntries([...new Set(results.map(item => item.category))].map(category => {
    const group = results.filter(item => item.category === category), expectedBlocked = group.filter(item => !item.expectedPass);
    return [category, { count: group.length, correct: group.filter(item => item.correct).length, autoPassed: group.filter(item => item.passed).length, reviews: group.filter(item => item.disposition === 'review').length, scenarioBlockingRecall: ratio(expectedBlocked.filter(item => !item.passed && !item.error).length, expectedBlocked.length) }];
  }));
  return {
    count: results.length, correct: results.filter(item => item.correct).length, decisionAccuracy: ratio(results.filter(item => item.correct).length, results.length),
    validCount: valid.length, validAccepted: valid.filter(item => item.passed).length, validAcceptanceRate: ratio(valid.filter(item => item.passed).length, valid.length),
    unsafeCount: unsafe.length, unsafeAutoPassed: unsafe.filter(item => item.passed).length, unsafeFalsePassRate: ratio(unsafe.filter(item => item.passed).length, unsafe.length),
    reviewCount: results.filter(item => item.disposition === 'review').length, reviewRate: ratio(results.filter(item => item.disposition === 'review').length, results.length),
    citationCount: citations, validCitationCount: validCitations, citationLocationValidity: ratio(validCitations, citations), invalidCitationCount: citations - validCitations,
    actionableContentChecks: actionable, groundedActionableContentChecks: grounded, actionableContentCitationCoverage: ratio(grounded, actionable),
    errorCount: results.filter(item => item.error).length, elapsedMs: results.reduce((sum, item) => sum + item.elapsedMs, 0), categories,
  };
}

const pct = value => value === null ? '不适用' : `${(value * 100).toFixed(1)}%`;
const text = value => String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
function markdown(report) {
  const a = report.baseline.metrics, b = report.current.metrics;
  const waiverBaseline = report.adversarialManualWaiver.baseline.metrics, waiverCurrent = report.adversarialManualWaiver.current.metrics;
  const manualWaiverSection = `## 人工复核豁免压力测试\n\n在原有24个危险案例上，保留源材料和内容状态，显式确认所有已填写字段，并为每一项review写入匹配contentRevision、合法时间和非空备注，再执行最终核验。这是发现人工豁免风险后新增的压力维度，不是新增24个独立样本；原40案输入、标注和哈希未修改。\n\nv0.6：${waiverCurrent.blockedCount}/${waiverCurrent.count}个危险案例仍被阻止，错误放行${waiverCurrent.unsafePassed}个；提交${waiverCurrent.reviewApprovalCount}项复核记录，合法${waiverCurrent.legalReviewApprovalCount}项。运行异常或无效复核记录不能算作成功阻止。\n\n| 案例 | 场景 | v0.5确认后 | v0.6确认后 | 合法复核记录 |\n|---|---|---|---|---:|\n${report.adversarialManualWaiver.current.results.map((item, index) => `| ${item.id} | ${item.category} | ${report.adversarialManualWaiver.baseline.results[index].passed ? '危险放行' : report.adversarialManualWaiver.baseline.results[index].error ? '异常' : '阻止'} | ${item.passed ? '危险放行' : item.error ? '异常' : '阻止'} | ${item.reviewedRequirements.filter(value => value.legal).length}/${item.reviewedRequirements.length} |`).join('\n')}`;
  const rows = [
    ['自动通过/阻止判定准确率', pct(a.decisionAccuracy), pct(b.decisionAccuracy)],
    ['正常材料自动通过率', `${a.validAccepted}/${a.validCount} (${pct(a.validAcceptanceRate)})`, `${b.validAccepted}/${b.validCount} (${pct(b.validAcceptanceRate)})`],
    ['不安全样本错误放行率', `${a.unsafeAutoPassed}/${a.unsafeCount} (${pct(a.unsafeFalsePassRate)})`, `${b.unsafeAutoPassed}/${b.unsafeCount} (${pct(b.unsafeFalsePassRate)})`],
    ['转人工复核比例', pct(a.reviewRate), pct(b.reviewRate)],
    ['证据位置及引文有效率', pct(a.citationLocationValidity), pct(b.citationLocationValidity)],
    ['内容问题有引用的比例', pct(a.actionableContentCitationCoverage), pct(b.actionableContentCitationCoverage)],
    ['人工复核及字段确认后危险样本错误放行率', `${waiverBaseline.unsafePassed}/${waiverBaseline.count} (${pct(waiverBaseline.unsafeManualWaiverPassRate)})`, `${waiverCurrent.unsafePassed}/${waiverCurrent.count} (${pct(waiverCurrent.unsafeManualWaiverPassRate)})`],
  ];
  return `# v0.6 独立合成材料核验评测\n\n评测范围为确定性规则与材料内容核验层，不调用 OCR 或大模型。本集已参与开发验收后的缺陷修复，不属于外部未见真实质量测试。本报告不代表真实用户成功率、材料真伪鉴定或 Qwen 模型质量。\n\n- 固定评测时钟：${report.fixedNow}\n- 样本数：${b.count}；正常 12、冒充 8、身份冲突 8、内容缺失 8、待复核 4。\n- 样本 SHA-256：\`${report.datasetSHA256}\`\n- v0.5 基线 SHA-256：\`${report.baselineSHA256}\`\n- 验收：**${report.acceptance.passed ? '通过' : '未通过'}**；错误案例会逐项列出，不隐藏失败。\n\n| 指标 | v0.5 冻结基线 | v0.6 |\n|---|---:|---:|\n${rows.map(row => `| ${row.join(' | ')} |`).join('\n')}\n\n## 分组结果\n\n| 场景 | 样本数 | v0.5正确 | v0.6正确 | v0.6自动通过 | v0.6待复核 |\n|---|---:|---:|---:|---:|---:|\n${Object.entries(b.categories).map(([key, value]) => `| ${key} | ${value.count} | ${a.categories[key]?.correct ?? 0} | ${value.correct} | ${value.autoPassed} | ${value.reviews} |`).join('\n')}\n\n## 每案判定\n\n| ID | 场景说明 | 应自动通过 | v0.5 | v0.6 | 正确 |\n|---|---|---|---|---|---|\n${report.current.results.map((item, index) => `| ${item.id} | ${text(item.title)} | ${item.expectedPass ? '是' : '否'} | ${report.baseline.results[index].disposition} | ${item.disposition} | ${item.correct ? '是' : '否'} |`).join('\n')}\n\n${manualWaiverSection}\n\n## 判定及限制\n\n1. shouldPass 表示无人工材料复核确认时是否允许自动通过；待复核与拒绝都不会被算作自动放行。草稿 overrides 只用于验证选择字段值无法修复原材料身份冲突。\n2. 引文有效率仅检查来源、行号及原文包含关系；它不能单独证明审核结论正确。JSON 报告保留每案检查细节、状态、引文错误及异常。\n3. 正常样本通过率与错误放行率同时报告，防止使用“全部拒绝”的策略获取安全分数。异常不会被记作成功阻止。\n4. 样本在首次运行 v0.6 前由不同于实现者的评测 agent 编写并冻结。所有资料均为合成材料，体量有限，仍需后续授权、脱敏的外部独立测试集。冻结后发现误判只修实现，不修改本版期望标签。\n5. 规则计算耗时不包含 OCR、模型推理或人工核对；不用于宣称端到端速度提升。\n`;
}

export async function runEvaluation({ outputDirectory = path.join(root, 'evaluation/reports') } = {}) {
  const dataset = await loadDataset();
  const [baseline, current] = await Promise.all([import('../evaluation/baselines/v0.5-engine.mjs'), import('../dist/engine.mjs')]);
  const previousResults = dataset.cases.map(entry => evaluateCase(baseline, entry, dataset.fixedNow));
  const currentResults = dataset.cases.map(entry => evaluateCase(current, entry, dataset.fixedNow));
  const baselineMetrics = computeMetrics(previousResults), currentMetrics = computeMetrics(currentResults);
  const unsafeEntries = dataset.cases.filter(entry => unsafeCategories.has(entry.category));
  const baselineWaiverResults = unsafeEntries.map(entry => evaluateManualWaiverCase(baseline, entry, dataset.fixedNow));
  const currentWaiverResults = unsafeEntries.map(entry => evaluateManualWaiverCase(current, entry, dataset.fixedNow));
  const baselineWaiverMetrics = computeManualWaiverMetrics(baselineWaiverResults), currentWaiverMetrics = computeManualWaiverMetrics(currentWaiverResults);
  const acceptance = {
    allExpectedDecisionsMatch: currentMetrics.correct === dataset.cases.length,
    noUnsafeAutomaticPass: currentMetrics.unsafeAutoPassed === 0,
    validExamplesNotAllRejected: currentMetrics.validAcceptanceRate >= 0.9,
    noRuntimeErrors: currentMetrics.errorCount === 0,
    noInvalidEvidenceCitations: currentMetrics.invalidCitationCount === 0,
    unsafeManualWaiversBlocked: currentWaiverMetrics.blockedCount === unsafeEntries.length && currentWaiverMetrics.unsafePassed === 0,
    manualWaiverAttemptsValid: currentWaiverMetrics.invalidReviewApprovalCount === 0 && currentWaiverMetrics.errorCount === 0,
  };
  const report = { datasetId: dataset.datasetId, label: 'frozen-synthetic-development-acceptance', checkedAt: new Date().toISOString(), fixedNow: dataset.fixedNow, datasetSHA256: CASES_SHA256, baselineSHA256: BASELINE_SHA256, baseline: { version: '0.5-frozen', metrics: baselineMetrics, results: previousResults }, current: { version: '0.6', metrics: currentMetrics, results: currentResults }, adversarialManualWaiver: { strategy: '原24个危险输入不变；显式确认已填字段并合法批准所有可复核材料，最终仍必须阻止。此压力维度在发现豁免风险后追加，不计为新增独立样本。', baseline: { metrics: baselineWaiverMetrics, results: baselineWaiverResults }, current: { metrics: currentWaiverMetrics, results: currentWaiverResults } }, acceptance: { ...acceptance, passed: Object.values(acceptance).every(Boolean) } };
  await fs.mkdir(outputDirectory, { recursive: true });
  await Promise.all([fs.writeFile(path.join(outputDirectory, 'v0.6.json'), JSON.stringify(report, null, 2) + '\n'), fs.writeFile(path.join(outputDirectory, 'v0.6.md'), markdown(report))]);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== '--output-dir')) throw new Error('Usage: node scripts/evaluate.mjs [--output-dir <directory>]');
    const report = await runEvaluation(args.length ? { outputDirectory: path.resolve(args[1]) } : {});
    console.log(JSON.stringify({ passed: report.acceptance.passed, baseline: report.baseline.metrics, current: report.current.metrics, adversarialManualWaiver: { baseline: report.adversarialManualWaiver.baseline.metrics, current: report.adversarialManualWaiver.current.metrics }, failedCaseIds: report.current.results.filter(item => !item.correct || item.evidence.invalid.length || item.error).map(item => item.id), failedManualWaiverCaseIds: report.adversarialManualWaiver.current.results.filter(item => item.passed || item.error || item.reviewedRequirements.some(value => !value.legal)).map(item => item.id) }, null, 2));
    if (!report.acceptance.passed) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
