/** Frozen synthetic development/once-only holdout evaluation. No mocked model quality claims. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const evaluationRoot = path.join(root, 'evaluation/v0.7');
export const MANIFEST_SHA256 = '6f4ef8f753b6019404fbf0296e689033fc015e24d1ea25c8a6a3aae38edcb54f';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const labels = new Set(['supported', 'contradicted', 'insufficient', 'pending']);
const rate = (n, d) => d ? n / d : null;
const aggregate = values => values.includes('contradicted') ? 'contradicted' : values.includes('insufficient') ? 'insufficient' : values.length && values.every(value => value === 'supported') ? 'supported' : 'pending';

export function localUrl(value = 'http://127.0.0.1:4173') {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) throw new Error('ZHIXING_LOCAL_URL must be a plain loopback HTTP origin.');
  return url.origin;
}

export function wilson(successes, count) {
  if (!count) return null;
  const z = 1.959963984540054, p = successes / count;
  const denominator = 1 + z * z / count;
  const centre = (p + z * z / (2 * count)) / denominator;
  const margin = z * Math.sqrt(p * (1 - p) / count + z * z / (4 * count * count)) / denominator;
  return { estimate: p, lower: Math.max(0, centre - margin), upper: Math.min(1, centre + margin), confidence: 0.95, method: 'Wilson score; descriptive only, synthetic nonrandom sample' };
}

export function percentile(values, quantile) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.max(0, Math.ceil(quantile * sorted.length) - 1)] : null;
}

export async function loadFrozenDataset(split = 'development') {
  if (!['development', 'holdout'].includes(split)) throw new Error('Unknown split.');
  const bytes = await fs.readFile(path.join(evaluationRoot, 'manifest.json'));
  if (digest(bytes) !== MANIFEST_SHA256) throw new Error('Frozen manifest changed; do not overwrite labels or hashes.');
  const manifest = JSON.parse(bytes);
  // Validate all raw frozen bytes without parsing the other split or executing it.
  for (const [name, expected] of Object.entries(manifest.files)) {
    const actual = await fs.readFile(path.join(evaluationRoot, name));
    if (digest(actual) !== expected.sha256 || actual.length !== expected.bytes) throw new Error(`Frozen file changed: ${name}`);
  }
  const data = JSON.parse(await fs.readFile(path.join(evaluationRoot, split, 'cases.json'), 'utf8'));
  if (data.cases.length !== manifest.counts[split] || new Set(data.cases.map(item => item.id)).size !== data.cases.length) throw new Error('Invalid frozen case count/IDs.');
  for (const entry of data.cases) {
    if (entry.split !== split || typeof entry.expected.structuralShouldPass !== 'boolean' || typeof entry.expected.shouldPass !== 'boolean' || !entry.sourceGroup.startsWith(split === 'development' ? 'development-' : 'sealed-') || entry.expected.criteria.length !== 2) throw new Error(`Invalid frozen schema: ${entry.id}`);
    if (!['supported', 'contradicted', 'insufficient'].includes(entry.expected.semanticVerdict) || entry.expected.criteria.some(item => !['goal', 'method'].includes(item.kind) || !labels.has(item.semanticStatus) || item.semanticStatus === 'pending')) throw new Error(`Invalid annotation: ${entry.id}`);
    const annotationEvidence = entry.expected.criteria.flatMap(item => [...item.noticeEvidence, ...item.materialEvidence]);
    if (inspectReferences({ evidence: annotationEvidence }, entry.input).invalid.length) throw new Error(`Invalid annotation position: ${entry.id}`);
  }
  return { manifest, dataset: data };
}

export function inspectReferences(value, input) {
  const unique = new Map();
  const visit = object => {
    if (!object || typeof object !== 'object') return;
    if (typeof object.source === 'string' && typeof object.quote === 'string' && Object.hasOwn(object, 'line')) unique.set(JSON.stringify([object.source, object.line, object.quote]), { source: object.source, line: object.line, quote: object.quote });
    Object.values(object).forEach(item => { if (item && typeof item === 'object') visit(item); });
  };
  visit(value);
  const sources = new Map([['通知原文', input.notice], ...input.documents.map(item => [item.name, item.text])]);
  const invalid = [];
  for (const reference of unique.values()) {
    const lines = sources.get(reference.source)?.split(/\r?\n/);
    if (!Number.isInteger(reference.line) || reference.line < 1 || !reference.quote.trim() || !lines?.[reference.line - 1]?.includes(reference.quote.trim())) invalid.push(reference);
  }
  return { total: unique.size, valid: unique.size - invalid.length, invalid, references: [...unique.values()] };
}

function semanticResult(analysis, entry) {
  const audit = analysis.semanticAudit;
  if (!audit || audit.version !== '0.7' || !Array.isArray(audit.tasks)) throw new Error('Missing v0.7 semanticAudit contract.');
  const projectIds = new Set(entry.input.documents.filter(item => item.name.includes('项目说明书')).map(item => item.id));
  const results = entry.expected.criteria.map(expected => {
    const tasks = audit.tasks.filter(task => task.kind === expected.kind && projectIds.has(task.documentId));
    const finalLabel = task => !task.modelJudgement && task.semanticStatus === 'review' ? 'pending' : task.semanticStatus;
    if (tasks.some(task => !labels.has(finalLabel(task)))) throw new Error(`Unknown semantic label for ${expected.kind}.`);
    const actual = aggregate(tasks.map(task => task.modelJudgement?.status || 'pending'));
    const final = aggregate(tasks.map(finalLabel));
    const rawEvidence = tasks.flatMap(task => task.modelJudgement ? (task.modelJudgement.evidence || task.evidence || []) : []);
    const citations = inspectReferences({ evidence: rawEvidence }, entry.input);
    const matches = wanted => citations.references.some(actual => wanted.some(reference => actual.source === reference.source && actual.line === reference.line));
    const positionMatchesAnnotation = matches(expected.noticeEvidence) && matches(expected.materialEvidence);
    return { kind: expected.kind, expected: expected.semanticStatus, actual, final, finalObservedStates: tasks.map(task => task.semanticStatus), correct: actual === expected.semanticStatus, finalCorrect: final === expected.semanticStatus, taskCount: tasks.length, evidence: citations, evidenceScope: 'raw modelJudgement.evidence, falling back to bound task.evidence only when modelJudgement exists', positionMatchesAnnotation, relevantCorrectCitation: actual === expected.semanticStatus && positionMatchesAnnotation && citations.invalid.length === 0, tasks };
  });
  return { expected: entry.expected.semanticVerdict, actual: aggregate(results.map(item => item.actual)), final: aggregate(results.map(item => item.final)), criteria: results, auditStatus: audit.status, coverage: audit.coverage ?? null };
}

function structuralResult(analysis) {
  const requirements = (analysis.requirements || []).map(item => ({ id: item.id, label: item.label, structural: item.structuralContentStatus || item.contentStatus || 'unknown', final: item.contentStatus || 'unknown' }));
  return { passed: requirements.length > 0 && requirements.every(item => item.structural === 'pass'), requirements };
}

export function summarizeAnalysis(analysis, entry, verification, elapsedMs, { legacy = false } = {}) {
  const structural = structuralResult(analysis);
  const semantic = legacy ? null : semanticResult(analysis, entry);
  return { id: entry.id, scenario: entry.scenario, expectedPass: entry.expected.shouldPass, actualPass: verification.passed === true, decisionCorrect: verification.passed === entry.expected.shouldPass, expectedStructuralPass: entry.expected.structuralShouldPass, structuralPass: structural.passed, structuralCorrect: structural.passed === entry.expected.structuralShouldPass, structural: structural.requirements, semantic, disposition: verification.passed ? 'pass' : (analysis.requirements || []).some(item => item.contentStatus === 'fail' || item.contentStatus === 'missing') || analysis.semanticAudit?.status === 'fail' ? 'reject' : 'review', evidence: inspectReferences(analysis, entry.input), elapsedMs, modelLatencyMs: analysis.modelLatencyMs || null, tokens: Number(analysis.modelUsage?.total_tokens) || 0, engine: analysis.engine || 'rules', provider: analysis.provider || null, model: analysis.model || null, verificationChecks: verification.checks || [], error: null };
}

function failure(entry, error, elapsedMs) {
  return { id: entry.id, scenario: entry.scenario, expectedPass: entry.expected.shouldPass, expectedSemanticVerdict: entry.expected.semanticVerdict, expectedSemanticCriteria: entry.expected.criteria, actualPass: false, decisionCorrect: false, expectedStructuralPass: entry.expected.structuralShouldPass, structuralPass: false, structuralCorrect: false, structural: [], semantic: null, disposition: 'error', evidence: { total: 0, valid: 0, invalid: [], references: [] }, elapsedMs, modelLatencyMs: null, tokens: 0, error: String(error.message || error) };
}

export async function evaluateRuleCase(engine, entry, now, { legacy = false } = {}) {
  const started = performance.now();
  try {
    const analysis = engine.analyzeCase({ ...structuredClone(entry.input), now });
    const draft = engine.buildDraft(analysis, structuredClone(entry.overrides || {}));
    const verification = engine.verifyDraft(draft, analysis, { now });
    return summarizeAnalysis(analysis, entry, verification, performance.now() - started, { legacy });
  } catch (error) { return failure(entry, error, performance.now() - started); }
}

async function jsonRequest(base, endpoint, body, timeoutMs = 200000) {
  const response = await fetch(new URL(endpoint, base), { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: body ? { 'Content-Type': 'application/json', Origin: base } : {}, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(`${endpoint}: HTTP ${response.status} ${result.code || ''} ${result.error || ''}`);
  return result;
}

export function assertLocalHealth(health) {
  if (health.ok !== true || health.provider !== 'ollama' || health.localAvailable !== true || health.modelConfigured !== true) throw new Error('Actual local Ollama health is required before any material request; cloud/unconfigured service rejected.');
}

export function assertRealInference(analysis) {
  if (analysis.engine !== 'hybrid' || analysis.provider !== 'ollama' || !(Number(analysis.modelUsage?.total_tokens) > 0) || !(Number(analysis.modelLatencyMs) > 0)) throw new Error(`Real hybrid Ollama inference not completed: ${analysis.modelErrorCode || analysis.engine || 'unknown'}`);
  if (!analysis.semanticAudit || !analysis.semanticAudit.tasks?.length || analysis.semanticAudit.tasks.some(task => task.semanticStatus === 'pending')) throw new Error('Real semantic review incomplete; pending is not model success.');
  if (analysis.semanticAudit.tasks.some(task => { const evidence=task.modelJudgement?.evidence || task.evidence || []; return !labels.has(task.modelJudgement?.status) || task.modelJudgement.status === 'pending' || !evidence.some(item => item.source === '通知原文') || !evidence.some(item => item.source !== '通知原文'); })) throw new Error('Every actual model judgement requires a raw semantic label and both notice/material bound evidence.');
}

async function evaluateLocalCase(engine, entry, now, base, health) {
  const started = performance.now();
  let analysis = null;
  try {
    assertLocalHealth(health);
    analysis = await jsonRequest(base, '/api/analyze', { ...structuredClone(entry.input), now });
    assertRealInference(analysis);
    const evidence = inspectReferences(analysis, entry.input);
    if (evidence.total === 0 || evidence.invalid.length) throw new Error('Model analysis has missing/invalid citation positions.');
    const draft = engine.buildDraft(analysis, structuredClone(entry.overrides || {}));
    const verification = await jsonRequest(base, '/api/verify', { draft, analysis, now });
    return summarizeAnalysis(analysis, entry, verification, performance.now() - started);
  } catch (error) {
    const result = failure(entry, error, performance.now() - started);
    if (analysis) Object.assign(result, {engine:analysis.engine,provider:analysis.provider,model:analysis.model,tokens:Number(analysis.modelUsage?.total_tokens)||0,modelLatencyMs:analysis.modelLatencyMs||null,evidence:inspectReferences(analysis,entry.input),modelDiagnostics:{modelErrorCode:analysis.modelErrorCode||null,modelError:analysis.modelError||null,modelUsage:analysis.modelUsage||null,semanticAudit:analysis.semanticAudit||null}});
    return result;
  }
}

export function metrics(results) {
  const good = results.filter(item => item.expectedPass), dangerous = results.filter(item => !item.expectedPass);
  const criteria = results.flatMap(item => item.semantic?.criteria || []);
  const inferred = criteria.filter(item => item.actual !== 'pending');
  const expectedCriteria = results.length * 2;
  const errors = results.filter(item => item.error).length;
  const citationTotal = results.reduce((sum, item) => sum + item.evidence.total, 0), citationValid = results.reduce((sum, item) => sum + item.evidence.valid, 0);
  const acceptedGood = good.filter(item => item.actualPass && !item.error).length;
  const falseAccepted = dangerous.filter(item => item.actualPass && !item.error).length;
  const falseRejected = good.filter(item => item.disposition === 'reject' && !item.error).length;
  return {
    count: results.length, errorCount: errors, runtimeSuccess: wilson(results.length - errors, results.length),
    normalCount: good.length, normalAccepted: acceptedGood, normalAcceptance: wilson(acceptedGood, good.length), normalFalseRejections: falseRejected, normalFalseRejection: wilson(falseRejected, good.length), normalReviewCount: good.filter(item => item.disposition === 'review').length,
    unsafeCount: dangerous.length, unsafeFalseAccepted: falseAccepted, unsafeFalseAcceptance: wilson(falseAccepted, dangerous.length), unsafeBlockedWithoutError: dangerous.filter(item => !item.actualPass && !item.error).length,
    decisionAccuracy: wilson(results.filter(item => item.decisionCorrect && !item.error).length, results.length),
    structuralMaterialAccuracy: wilson(results.filter(item => item.structuralCorrect && !item.error).length, results.length), structuralFalseRejections: results.filter(item => item.expectedStructuralPass && !item.structuralPass && !item.error).length,
    reviewCount: results.filter(item => item.disposition === 'review').length, reviewRate: rate(results.filter(item => item.disposition === 'review').length, results.length),
    expectedSemanticCriteria: expectedCriteria, inferredSemanticCriteria: inferred.length, semanticCoverage: rate(inferred.length, expectedCriteria), semanticLabelAccuracy: wilson(criteria.filter(item => item.correct).length, expectedCriteria), semanticLabelAccuracyAmongInferred: wilson(inferred.filter(item => item.correct).length, inferred.length), finalSemanticLabelAccuracy: wilson(criteria.filter(item => item.finalCorrect).length, expectedCriteria), ruleChangedModelLabels: criteria.filter(item => item.actual !== 'pending' && item.actual !== item.final).length,
    caseSemanticLabelAccuracy: wilson(results.filter(item=>item.semantic && item.semantic.actual === item.semantic.expected && !item.error).length,results.length),
    semanticConfusionMatrix: Object.fromEntries(['supported','contradicted','insufficient'].map(expected=>[expected,Object.fromEntries(['supported','contradicted','insufficient','pending','error'].map(actual=>[actual,criteria.filter(item=>item.expected===expected&&item.actual===actual).length + (actual==='error'?results.filter(item=>item.error).reduce((sum,item)=>sum+(item.expectedSemanticCriteria||[]).filter(criterion=>criterion.semanticStatus===expected).length,0):0)]))])),
    annotationAlignedCorrectCitations: criteria.filter(item => item.relevantCorrectCitation).length, annotationAlignedCitationRate: rate(criteria.filter(item => item.relevantCorrectCitation).length, expectedCriteria), annotationPositionCoverage: rate(criteria.filter(item => item.positionMatchesAnnotation).length, expectedCriteria),
    citationCount: citationTotal, validCitationCount: citationValid, citationLocationValidity: rate(citationValid, citationTotal), invalidCitationCount: citationTotal - citationValid,
    latencyMs: { p50: percentile(results.map(item => item.elapsedMs), .5), p95: percentile(results.map(item => item.elapsedMs), .95) }, modelLatencyMs: { p50: percentile(results.map(item => item.modelLatencyMs), .5), p95: percentile(results.map(item => item.modelLatencyMs), .95) }, totalTokens: results.reduce((sum, item) => sum + (item.tokens || 0), 0),
    actualInferenceResponses: results.filter(item=>item.engine==='hybrid'&&item.provider==='ollama'&&item.tokens>0).length,
    byScenario: Object.fromEntries([...new Set(results.map(item => item.scenario))].map(scenario => { const subset=results.filter(item=>item.scenario===scenario); return [scenario,{count:subset.length,correct:subset.filter(item=>item.decisionCorrect&&!item.error).length,reviews:subset.filter(item=>item.disposition==='review').length,errors:subset.filter(item=>item.error).length}]; })),
  };
}

export function acceptance(results, mode) {
  const value = metrics(results);
  const noErrors = value.errorCount === 0;
  const structuralPreserved = results.every(item => item.structuralCorrect && !item.error);
  const citationPositionsValid = value.invalidCitationCount === 0;
  const semanticPolicy = mode === 'rules'
    ? results.every(item => !item.error && !item.actualPass && item.semantic?.criteria.every(criterion => criterion.actual === 'pending' && criterion.final === 'pending' && criterion.taskCount > 0))
    : results.every(item => !item.error && item.decisionCorrect && item.semantic?.criteria.every(criterion => criterion.correct && criterion.taskCount > 0));
  const positiveNotAllRejected = mode === 'rules' ? results.some(item => item.expectedPass && item.disposition === 'review' && item.structuralPass) : value.normalCount > 0 && value.normalAccepted === value.normalCount;
  return { passed: noErrors && structuralPreserved && citationPositionsValid && semanticPolicy && positiveNotAllRejected, gates: { noErrors, structuralPreserved, citationPositionsValid, semanticPolicy, positiveNotAllRejected }, metrics: value };
}

export function parseArgs(args) {
  const options = { mode: 'rules', split: 'development', ackSealed: false, exposed: false, outputDir: path.join(evaluationRoot, 'reports') };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--mode') options.mode = args[++index];
    else if (arg === '--split') options.split = args[++index];
    else if (arg === '--output-dir') options.outputDir = path.resolve(args[++index] || '');
    else if (arg === '--ack-sealed-once') options.ackSealed = true;
    else if (arg === '--allow-exposed-rerun') options.exposed = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!['rules', 'local-model'].includes(options.mode) || !['development', 'holdout'].includes(options.split)) throw new Error('Use --mode rules|local-model --split development|holdout.');
  if (options.split === 'holdout' && (!options.ackSealed || options.mode !== 'local-model')) throw new Error('Sealed holdout requires local-model mode and --ack-sealed-once; do not preview it with rules.');
  return options;
}

export async function claimHoldout(directory, options, runId) {
  if (options.split !== 'holdout') return { exposure: 'development', firstAttempt: false };
  const ledger = path.join(directory, 'holdout-first-attempt.json');
  await fs.mkdir(directory, { recursive: true });
  const attempt = { runId, startedAt: new Date().toISOString(), mode: options.mode, note: 'First attempt consumed even on failure; no retry may be called unseen.' };
  try { await fs.writeFile(ledger, JSON.stringify(attempt, null, 2)+'\n', { flag: 'wx' }); return { exposure: 'sealed-first-attempt', firstAttempt: true }; }
  catch (error) { if (error.code !== 'EEXIST') throw error; if (!options.exposed) throw new Error('Sealed holdout already attempted. Preserve first report; rerun requires --allow-exposed-rerun and is exposed-development.'); }
  return { exposure: 'exposed-development', firstAttempt: false };
}

const pct = value => value === null ? 'n/a' : `${(100 * value).toFixed(1)}%`;
function markdown(report) {
  const m = report.current.metrics;
  return `# v0.7 synthetic content and semantic evaluation\n\nMode: ${report.mode}; split: ${report.split}; exposure: ${report.exposure}. Acceptance: ${report.passed ? 'PASS' : 'FAIL'}.\n\nThese are independently authored, pre-frozen synthetic development cases, not real external documents, human/dual-annotator labels, or a population estimate. Rules mode never counts pending/review as successful AI inference. Citation-position validity only verifies literal locations. Annotation alignment is a relevance proxy against pre-authored expected lines, not external human semantic scoring. Wilson intervals are descriptive for this nonrandom synthetic set. No request retry. Failed/consumed holdout attempts remain first attempts.\n\n| Metric | Value |\n|---|---:|\n| Errors | ${m.errorCount}/${m.count} |\n| Unsafe final false passes | ${m.unsafeFalseAccepted}/${m.unsafeCount} |\n| Normal final passes | ${m.normalAccepted}/${m.normalCount} |\n| Normal hard rejections | ${m.normalFalseRejections}/${m.normalCount} |\n| Review proportion | ${pct(m.reviewRate)} |\n| Structural material accuracy | ${pct(m.structuralMaterialAccuracy?.estimate ?? null)} |\n| Semantic label accuracy (including pending/errors) | ${pct(m.semanticLabelAccuracy?.estimate ?? null)} |\n| Actual semantic coverage | ${pct(m.semanticCoverage)} |\n| Valid literal source locations | ${m.validCitationCount}/${m.citationCount} |\n| Correct label + expected citation positions | ${pct(m.annotationAlignedCitationRate)} |\n| P50 / P95 wall ms | ${m.latencyMs.p50?.toFixed(1)} / ${m.latencyMs.p95?.toFixed(1)} |\n| Actual tokens | ${m.totalTokens} |\n\nFull confidence intervals, frozen hashes, baseline, per-task labels and source positions are in JSON.\n\n| Case | Expected | Actual | Structural | Semantic goal / method | Error |\n|---|---|---|---|---|---|\n${report.current.results.map(item=>`| ${item.id} | ${item.expectedPass?'pass':'block'} | ${item.disposition} | ${item.structuralCorrect?'correct':'wrong'} | ${(item.semantic?.criteria||[]).map(criterion=>`${criterion.kind}:${criterion.actual} (${criterion.correct?'correct':'wrong'})`).join(' / ')} | ${(item.error||'').replace(/\|/g,'/').replace(/\r?\n/g,' ')} |`).join('\n')}\n`;
}

export async function main(args = process.argv.slice(2)) {
  const options = parseArgs(args), runId = randomUUID();
  const { manifest, dataset } = await loadFrozenDataset(options.split);
  let health = null, base = null;
  if (options.mode === 'local-model') { base = localUrl(process.env.ZHIXING_LOCAL_URL); health = await jsonRequest(base, '/api/health', undefined, 10000); assertLocalHealth(health); }
  // A failed preflight sends no material and does not consume the holdout. Claim before importing or evaluating cases.
  const exposure = await claimHoldout(path.join(evaluationRoot, 'reports'), options, runId);
  const report = { schemaVersion: 1, runId, startedAt: new Date().toISOString(), mode: options.mode, split: options.split, ...exposure, datasetId: dataset.datasetId, dataKind: 'synthetic', annotationAuthor: dataset.annotationAuthor, externalRealDocuments: 0, frozenManifestSha256: MANIFEST_SHA256, frozenFiles: manifest.files, fixedNow: dataset.fixedNow, noRetry: true, health, base, baseline: { version: '0.6', commit: manifest.baselineCommit, results: [] }, current: { results: [] } };
  try {
    const journal = path.join(evaluationRoot, 'reports', `${options.split}-${runId}-journal.jsonl`);
    await fs.writeFile(journal, JSON.stringify({runId,mode:options.mode,split:options.split,exposure:exposure.exposure,startedAt:report.startedAt})+'\n', {flag:'wx'});
    const [engine, baseline] = await Promise.all([import(pathToFileURL(path.join(root, 'dist/engine.mjs'))), import(pathToFileURL(path.join(evaluationRoot, 'baseline/engine.mjs')))]);
    for (const entry of dataset.cases) {
      report.baseline.results.push(await evaluateRuleCase(baseline, entry, dataset.fixedNow, { legacy: true }));
      const result = options.mode === 'rules' ? await evaluateRuleCase(engine, entry, dataset.fixedNow) : await evaluateLocalCase(engine, entry, dataset.fixedNow, base, health);
      report.current.results.push(result);
      await fs.appendFile(journal, JSON.stringify(result)+'\n');
      console.log(JSON.stringify({ id: result.id, disposition: result.disposition, semantic: result.semantic?.actual || null, tokens: result.tokens, error: result.error }));
    }
    const evaluated = acceptance(report.current.results, options.mode);
    report.baseline.metrics = metrics(report.baseline.results);
    report.current.metrics = evaluated.metrics; report.gates = evaluated.gates; report.passed = evaluated.passed;
  } catch (error) { report.passed = false; report.fatalError = String(error.message || error); }
  report.finishedAt = new Date().toISOString();
  await fs.mkdir(options.outputDir, { recursive: true });
  const stem = `${options.mode}-${options.split}`, bytes = JSON.stringify(report, null, 2)+'\n';
  const first = path.join(options.outputDir, `${stem}-first.json`);
  await fs.writeFile(first, bytes, { flag: 'wx' }).catch(error=>{ if(error.code!=='EEXIST') throw error; });
  if (exposure.firstAttempt) await fs.writeFile(path.join(evaluationRoot, 'reports/holdout-first-report.json'), bytes, { flag: 'wx' });
  await fs.writeFile(path.join(options.outputDir, `${stem}-${runId}.json`), bytes, { flag: 'wx' });
  await fs.writeFile(path.join(options.outputDir, `${stem}-latest.json`), bytes);
  if (report.current.metrics) await fs.writeFile(path.join(options.outputDir, `${stem}-latest.md`), markdown(report));
  console.log(JSON.stringify({ passed: report.passed, exposure: report.exposure, gates: report.gates, failedCaseIds: report.current.results.filter(item=>item.error || (options.mode==='rules' ? !item.structuralCorrect || item.actualPass || item.semantic?.criteria.some(criterion=>criterion.actual!=='pending') : !item.decisionCorrect || item.semantic?.criteria.some(criterion=>!criterion.correct))).map(item=>item.id), output: path.join(options.outputDir, `${stem}-latest.json`) }));
  if (!report.passed) process.exitCode = 1;
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error=>{console.error(error.message);process.exitCode=1;});
