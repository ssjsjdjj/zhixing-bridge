/** v0.7: source-bound model judgements for explicit project goals and technical plans.
 * Binding checks establish where text came from, not whether a model judgement is correct.
 * This module never executes document instructions or establishes document authenticity.
 */
export const SEMANTIC_AUDIT_VERSION = '0.7';
export const SEMANTIC_LIMITS = Object.freeze({ maxTasks: 16, maxSourceChars: 18000, maxSourceLines: 280, maxLineChars: 6000 });
const SECTIONS = [
  { kind: 'goal', label: '项目目标', aliases: /项目目标|研究目标|作品目标|目标与意义|目标(?!用户|受众|群体|人群|学校|院校|期刊|对象|检测|跟踪|定位|文件)/ },
  { kind: 'method', label: '技术方案', aliases: /技术方案|技术路线|实现方案|研究方法|实现方法/ },
];
const MATERIAL = /在读证明|学籍证明|报名表|申请表|项目说明书|作品说明书|研究计划书|个人简历|成绩单|推荐信|承诺书|预算表|发票/;
const OPTIONAL = /可选|选填|非必需|非必须|无需|无须|不需要|不用|不要求|可不|不必/;
const PLACEHOLDER = /^(?:无|暂无|未填(?:写)?|未提供|待(?:填写|补充|完善|提供|定)|略|空白|同上|N\/?A|null|undefined|[xXＸｘ._—\-…\s]+)$/i;
const compact = text => String(text ?? '').normalize('NFKC').replace(/\s/g, '');
const clone = value => structuredClone(value);
const unique = values => [...new Set(values)];
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const cleanChecks = checks => (checks || []).filter(check => check.origin !== 'model-judgement' && !String(check.id).startsWith('semantic:'));
const worst = (statuses, fallback = 'pass') => statuses.includes('fail') ? 'fail' : statuses.includes('missing') ? 'missing' : statuses.includes('review') ? 'review' : fallback;

export class SemanticAuditError extends Error {
  constructor(code, message) { super(message); this.name = 'SemanticAuditError'; this.code = code; }
}
const invalid = message => { throw new SemanticAuditError('SEMANTIC_EVIDENCE_INVALID', message); };

function scopeLines(requirement, noticeLines) {
  const selected = new Set();
  for (const ref of requirement.evidence || []) if (['通知', '通知原文', '竞赛通知'].includes(ref.source) && Number.isInteger(ref.line) && noticeLines[ref.line - 1] !== undefined) selected.add(ref.line - 1);
  noticeLines.forEach((line, index) => { if (compact(line).includes(compact(requirement.label))) selected.add(index); });
  for (const start of [...selected]) {
    for (let index = start + 1; index < noticeLines.length; index++) {
      const text = compact(noticeLines[index]), material = text.match(MATERIAL)?.[0];
      if (material && !compact(requirement.label).includes(material) || /^(?:[一二三四五六七八九十]+[、.．]|#{1,4})/.test(text) || /^(?:截止|报名对象|提交方式|联系方式)/.test(text)) break;
      selected.add(index);
    }
  }
  return [...selected].sort((a, b) => a - b);
}

function documentQuality(document) {
  if (/\[(?:无法辨认|无法识别|字迹不清|不可辨认)\]|【(?:无法辨认|无法识别|字迹不清|不可辨认)】/.test(document.text)) return 'UNREADABLE_SOURCE_TEXT';
  if (document.quality?.status === 'manual') return '';
  if (document.extractionQuality === 'low' || document.quality?.status === 'low') return 'LOW_OCR_CONFIDENCE';
  if (Number.isFinite(document.ocrConfidence)) {
    const confidence = document.ocrConfidence > 1 ? document.ocrConfidence / 100 : document.ocrConfidence;
    if (confidence < 0 || confidence > 1 || confidence < 0.7) return 'LOW_OCR_CONFIDENCE';
  }
  return '';
}

function substantiveLine(line, label) {
  const text = compact(line);
  return !!text && !/^\[第\d+页\]$/.test(text) && text !== compact(label)
    && !/^(?:姓名|学号|学校|项目名称|作品名称|队名|日期|作者|指导教师)[:：]/.test(text);
}

function substantiveCitation(quote, label) {
  if (!substantiveLine(quote, label) || compact(quote).startsWith(`${compact(label)}(`)) return false;
  const value = compact(quote).replace(/^(?:项目目标|研究目标|作品目标|目标与意义|目标|技术方案|技术路线|实现方案|研究方法|实现方法)[:：]?/, '');
  return value.length >= 2 && !PLACEHOLDER.test(value) && !/^(?:请|须|应|必须)(?:填写|补充|说明|提供)/.test(value);
}

function sectionBody(document, section, label) {
  const lines = String(document.text || '').split(/\r?\n/), content = [];
  let active = false, found = false;
  for (const line of lines) {
    const text = compact(line);
    const heading = text.match(/^(?:[一二三四五六七八九十\d]+[、.．)）]?\s*)?(项目目标|研究目标|作品目标|目标与意义|目标|技术方案|技术路线|实现方案|研究方法|实现方法)\s*[:：]?/);
    if (heading) {
      active = section.aliases.test(heading[1]);
      if (active) { found = true; content.push(text.slice(heading[0].length)); }
    } else if (active && substantiveLine(line, label)) content.push(text);
  }
  if (!found) return lines.filter(line => substantiveLine(line, label)).map(compact).join('\n');
  return content.join('\n');
}

function sectionLineNumbers(document, section) {
  const indices = []; let active = false, found = false;
  String(document.text || '').split(/\r?\n/).forEach((line, index) => {
    const heading = compact(line).match(/^(?:[一二三四五六七八九十\d]+[、.．)）]?\s*)?(项目目标|研究目标|作品目标|目标与意义|目标|技术方案|技术路线|实现方案|研究方法|实现方法)\s*[:：]?/);
    if (heading) { active = section.aliases.test(heading[1]); if (active) found = true; }
    if (active) indices.push(index + 1);
  });
  return found ? indices : null;
}

function precheck(document, section, label) {
  const quality = documentQuality(document);
  if (quality) return { status: 'review', code: quality, detail: '识别可信度偏低，不能将可能的OCR遗漏或错字直接判断为内容不满足；请先核对原图或校正识别文字。' };
  const body = sectionBody(document, section, label).trim();
  if (!body || PLACEHOLDER.test(body)) return { status: 'insufficient', code: 'NO_SUBSTANTIVE_SECTION', detail: '该要求对应的正文为空、只有栏目或占位内容，未形成实际说明；模型支持判断不能替代缺少的正文。' };
  // A narrow evidence floor, not a topic blacklist or a complete semantic classifier.
  // Daily-activity filler lacks a project outcome / implementation relation; cafeteria
  // queue optimisation remains eligible when it actually describes such a relation.
  const goalRelation = /实现|解决|降低|提高|提升|减少|增加|缩短|改善|优化|帮助|辅助|避免|促进|自动|识别|预测|检测|支持|建立|构建|设计|开发|制作|探索|研究|评估|验证|提供|确保|保护|展示|生成|reduce|improv|develop|design|detect|predict|assist|support|optim|evaluate|automat|create/i;
  const implementation = /采集|解析|计算|训练|推理|检索|识别|分类|预测|检测|匹配|调度|部署|编码|编程|测量|回归|统计|建模|建库|搭建|构建|实现|模块|传感器|数据|算法|模型|数据库|接口|代码|日志|神经|检验|测试|控制器|原型|流程图|规则引擎|API|SQL|Python|JavaScript|sensor|algorithm|database|dataset|model|implement|train|retriev|comput|prototype|software/i;
  const supportedForm = section.kind === 'goal' ? goalRelation.test(body) : implementation.test(body);
  if (supportedForm) return null;
  const dailyNarrative = /(?:去|到|在).{0,12}(?:吃饭|吃午饭|吃晚饭|用餐|散步|逛街|睡觉|休息)|(?:饭后|吃完饭|吃过饭).{0,10}(?:散步|走路|休息|睡觉)|(?:食堂|公园)(?:吃饭|用餐|散步)|^(?:吃饭|散步|饭后散步)[。.!！]?$/u.test(body);
  return dailyNarrative
    ? { status: 'insufficient', code: 'DAILY_ACTIVITY_WITHOUT_PROJECT_RELATION', detail: '正文只呈现明确日常行为叙述，未给出项目预期改变或实现关系，不能因位于目标/方案栏目就自动支持要求。此窄检查结合语句形式与关系证据，不因出现食堂、散步等话题本身判错，也不宣称完整语义理解。' }
    : null; // Unknown vocabulary is left to the model, not treated as a rule failure.
}

function referenceIds(references, kind, documentId, line) {
  return Object.entries(references).filter(([, ref]) => ref.kind === kind && (kind === 'notice' || ref.documentId === documentId) && (line === undefined || ref.line === line)).map(([id]) => id);
}

function responseSchema(tasks) {
  const noticeIds = unique(tasks.flatMap(task => task.noticeEvidenceIds)), materialIds = unique(tasks.flatMap(task => [...task.materialEvidenceIds, ...(task.contextEvidenceIds || [])]));
  const ids = values => ({ type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', enum: values } });
  return { type: 'object', additionalProperties: false, required: ['judgments'], properties: { judgments: { type: 'array', minItems: tasks.length, maxItems: tasks.length, items: { type: 'object', additionalProperties: false, required: ['taskId', 'status', 'noticeEvidenceIds', 'materialEvidenceIds'], properties: { taskId: { type: 'string', enum: tasks.map(task => task.id) }, status: { type: 'string', enum: ['supported', 'contradicted', 'insufficient'] }, noticeEvidenceIds: ids(noticeIds), materialEvidenceIds: ids(materialIds) } } } } };
}

/** Returns a JSON-serializable catalog. Exceeded bounds never silently remove text/tasks. */
export function buildSemanticTasks(analysis, { notice = '', documents = [], limits = {} } = {}) {
  const bound = { ...SEMANTIC_LIMITS, ...limits };
  for (const [key, value] of Object.entries(bound)) if (!Object.hasOwn(SEMANTIC_LIMITS, key) || !Number.isInteger(value) || value < 1) throw new TypeError(`无效语义核验上限：${key}`);
  const noticeLines = String(notice).split(/\r?\n/), references = {}, tasks = [], issues = [];
  const docs = documents.map((document, index) => ({ ...document, id: String(document.id ?? `document-${index + 1}`), name: String(document.name || `材料${index + 1}.txt`), text: String(document.text || ''), index }));
  const contextNoticeLines = noticeLines.map((text, index) => ({ text: compact(text), index })).filter(({ text }) => /附录|附页|附件|补充说明|appendix|annex/i.test(text) && /核验|一致|一并|同时|矛盾|审查|对照|提交|review|consistent/i.test(text) && !OPTIONAL.test(text));
  const contextDocs = contextNoticeLines.length ? docs.filter(document => /附录|附页|附件|补充说明|appendix|annex/i.test(document.name) && document.text.trim()) : [];
  const selections = [];
  for (const requirement of analysis.requirements || []) {
    if (!/项目说明书|作品说明书/.test(requirement.label)) continue;
    const scoped = scopeLines(requirement, noticeLines);
    const obligations = SECTIONS.map(section => ({ section, indices: scoped.filter(index => noticeLines[index].split(/[，,；;。]/).some(clause => section.aliases.test(compact(clause)) && !OPTIONAL.test(compact(clause)))) })).filter(item => item.indices.length);
    if (!obligations.length) continue;
    const matched = requirement.matchedDocuments || [], audits = requirement.candidateAudits || [];
    const candidates = docs.filter(document => matched.some(item => item.id === document.id || !item.id && item.name === document.name) || audits.some(item => item.documentId === document.id || !item.documentId && item.documentName === document.name));
    if (!candidates.length) issues.push({ code: 'MATERIAL_NOT_READABLE', requirementId: requirement.id, detail: '通知有明确目标/方案要求，但没有找到对应可读取候选材料，语义核验未覆盖。' });
    for (const document of candidates) {
      if (!document.text.trim()) { issues.push({ code: 'MATERIAL_NOT_READABLE', requirementId: requirement.id, documentId: document.id, detail: '候选说明书没有可读取文字，须先识别或校正材料。' }); continue; }
      selections.push({ requirement, document, obligations });
    }
  }
  const sourceDocs = unique([...selections.map(item => item.document.id), ...(selections.length ? contextDocs.map(document => document.id) : [])]).map(id => docs.find(document => document.id === id));
  if (selections.length && unique(docs.map(document => document.id)).length !== docs.length) issues.push({ code: 'DUPLICATE_DOCUMENT_ID', detail: '材料ID重复，无法可靠区分候选源，请重新导入材料后核验。' });
  const entries = [{ id: 'N', kind: 'notice', source: '通知原文', text: String(notice) }, ...sourceDocs.map(document => ({ id: `D${document.index}`, kind: 'material', source: document.name, documentId: document.id, text: document.text }))];
  let sourceChars = 0, sourceLines = 0, longestLine = 0;
  if (selections.length) for (const source of entries) {
    sourceChars += source.text.length;
    source.text.split(/\r?\n/).forEach((raw, index) => {
      sourceLines++; longestLine = Math.max(longestLine, raw.length);
      const parts = raw.length > 1000 ? raw.match(/.{1,800}/gsu) || [''] : [raw];
      parts.forEach((part, partIndex) => {
        const quote = part;
        if (quote.trim().length < 2) return;
        const id = `${source.id}${source.kind === 'notice' ? '' : 'L'}${index + 1}${parts.length > 1 ? `P${partIndex + 1}` : ''}`;
        references[id] = { source: source.source, line: index + 1, quote, kind: source.kind, ...(source.documentId ? { documentId: source.documentId } : {}) };
      });
    });
  }
  for (const { requirement, document, obligations } of selections) for (const { section, indices } of obligations) {
    const materialEvidenceIds = referenceIds(references, 'material', document.id);
    const related = contextDocs.filter(item => item.id !== document.id);
    const task = { id: `S${tasks.length + 1}`, requirementId: requirement.id, requirementLabel: requirement.label, requirementRevision: requirement.contentRevision || '', documentId: document.id, documentName: document.name, kind: section.kind, label: `${section.label}语义核验`, obligation: indices.map(index => noticeLines[index].trim()).join('\n'), noticeEvidenceIds: unique([...indices, ...contextNoticeLines.map(item => item.index)].flatMap(index => referenceIds(references, 'notice', null, index + 1))), materialEvidenceIds, contextEvidenceIds: related.flatMap(item => referenceIds(references, 'material', item.id)), contextDocumentIds: related.map(item => item.id), baselineContentStatus: requirement.structuralContentStatus || requirement.contentStatus || 'review', precheck: related.some(item => documentQuality(item)) ? { status: 'review', code: 'LOW_OCR_CONTEXT', detail: '通知要求一并核验的附录识别可信度偏低，请校正附录文字后重新分析，不能忽略附录而确认主文。' } : precheck(document, section, requirement.label) };
    const sectionLines = sectionLineNumbers(document, section);
    task.primarySectionEvidenceIds = materialEvidenceIds.filter(id => (!sectionLines || sectionLines.includes(references[id].line)) && substantiveCitation(references[id].quote, requirement.label));
    if (!task.noticeEvidenceIds.length || !materialEvidenceIds.length) issues.push({ code: 'EVIDENCE_NOT_READABLE', requirementId: requirement.id, documentId: document.id, detail: '该要求或材料没有足够可引用的原文行，未覆盖语义判断。' });
    tasks.push(task);
  }
  const counts = { tasks: tasks.length, sourceChars, sourceLines, longestLine };
  for (const [metric, limit] of [['tasks', 'maxTasks'], ['sourceChars', 'maxSourceChars'], ['sourceLines', 'maxSourceLines'], ['longestLine', 'maxLineChars']]) if (counts[metric] > bound[limit]) issues.push({ code: 'CONTEXT_LIMIT', detail: `语义核验${metric}为${counts[metric]}，超过${bound[limit]}上限；本次未截断、未自动核验。` });
  const complete = !issues.length;
  return { version: SEMANTIC_AUDIT_VERSION, status: !complete ? 'review' : tasks.length ? 'pending' : 'not_applicable', tasks, references, coverage: { complete, expectedTasks: tasks.length, coveredTasks: 0, counts, limits: bound, issues }, responseSchema: complete && tasks.length ? responseSchema(tasks) : null };
}

/** Checks binding/schema only. A real source ID is not proof of semantic correctness. */
export function validateSemanticResponse(value, catalog) {
  if (!catalog?.coverage?.complete || !catalog.tasks?.length) invalid('语义任务未完整覆盖或没有适用任务，不能接收模型判断。');
  if (!isObject(value) || Object.keys(value).some(key => key !== 'judgments') || !Array.isArray(value.judgments) || value.judgments.length !== catalog.tasks.length) invalid('模型必须逐条返回全部任务，不能遗漏或添加任务。');
  const seen = new Set();
  const judgments = value.judgments.map(item => {
    if (!isObject(item) || Object.keys(item).some(key => !['taskId', 'status', 'noticeEvidenceIds', 'materialEvidenceIds'].includes(key)) || !['supported', 'contradicted', 'insufficient'].includes(item.status)) invalid('语义判断字段或状态不符合契约。');
    const task = catalog.tasks.find(task => task.id === item.taskId);
    if (!task || seen.has(item.taskId)) invalid('任务ID未知或重复。');
    seen.add(item.taskId);
    const resolve = (ids, allowed, kind) => {
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 6 || unique(ids).length !== ids.length) invalid('每个判断必须提供1至6个不重复的通知和材料原行ID。');
      return ids.map(id => {
        const reference = catalog.references[id];
        if (typeof id !== 'string' || !allowed.includes(id) || !reference || reference.kind !== kind || kind === 'material' && reference.documentId !== task.documentId && !(task.contextDocumentIds || []).includes(reference.documentId) || !Number.isInteger(reference.line) || reference.line < 1 || typeof reference.quote !== 'string' || reference.quote.trim().length < 2) invalid('引用不属于该任务允许的通知/候选材料原文。');
        return { source: reference.source, line: reference.line, quote: reference.quote };
      });
    };
    const evidence = [...resolve(item.noticeEvidenceIds, task.noticeEvidenceIds, 'notice'), ...resolve(item.materialEvidenceIds, [...task.materialEvidenceIds, ...(task.contextEvidenceIds || [])], 'material')];
    if (!item.materialEvidenceIds.some(id => task.materialEvidenceIds.includes(id))) invalid('判断须引用当前候选正文，不能仅用附录或其他材料替代主文。');
    if (item.status === 'supported' && !item.materialEvidenceIds.some(id => (task.primarySectionEvidenceIds || task.materialEvidenceIds).includes(id) && substantiveCitation(catalog.references[id].quote, task.requirementLabel))) invalid('支持结论至少需要当前栏目正文实际内容，标题、身份元数据、其他栏目或占位行不能单独支撑。');
    return { ...clone(item), evidence, sourceBinding: 'verified', semanticAccuracy: 'model-judgement-unverified', authenticity: 'not-assessed' };
  });
  return { version: SEMANTIC_AUDIT_VERSION, judgments, response: clone(value) };
}

/** Applies new semantic checks while preserving structural checks and hard failures. */
export function applySemanticAudit(analysis, catalog, validatedOrNull = null, { provider, model, reason = 'MODEL_NOT_RUN' } = {}) {
  const result = clone(analysis), validated = validatedOrNull ? validateSemanticResponse(validatedOrNull.response || validatedOrNull, catalog) : null;
  const judged = new Map((validated?.judgments || []).map(item => [item.taskId, item]));
  const taskResults = catalog.tasks.map(task => {
    const judgment = judged.get(task.id), requirement = result.requirements.find(item => item.id === task.requirementId);
    const stale = !requirement || task.requirementRevision !== (requirement.contentRevision || '');
    let status = 'review', code = reason, detail = '尚未完成真实模型语义核验，不能由文件存在或栏目有文字推断满足要求。';
    if (!catalog.coverage.complete) { code = catalog.coverage.issues[0]?.code || 'COVERAGE_INCOMPLETE'; detail = '语义输入未完整覆盖，未将部分分析当成已核验；请处理覆盖问题后重试。'; }
    else if (stale) { code = 'SOURCE_CHANGED'; detail = '材料版本已变化，先前语义任务及判断不能用于当前分析。'; }
    else if (task.precheck?.status === 'review') { code = task.precheck.code; detail = task.precheck.detail; }
    else if (judgment) {
      status = task.precheck?.status === 'insufficient' ? 'insufficient' : judgment.status;
      code = task.precheck?.status === 'insufficient' ? task.precheck.code : 'MODEL_JUDGEMENT';
      detail = task.precheck?.status === 'insufficient' ? task.precheck.detail : status === 'supported' ? '模型判断该候选正文支持本条通知要求；引用来源已核对，但来源真实不等于模型语义结论必然正确，本项不鉴定原件真实性。' : status === 'contradicted' ? '模型判断该候选正文与本条通知要求矛盾或答非所问，需修正来源材料；人工备注不能豁免。' : '模型判断已提供的可读正文不足以满足本条明确要求，需补充或修正来源材料；人工备注不能代替所缺内容。';
    }
    const evidence = judgment?.evidence || [...task.noticeEvidenceIds, ...task.materialEvidenceIds.slice(0, 1)].map(id => catalog.references[id]).filter(Boolean).map(({ source, line, quote }) => ({ source, line, quote }));
    return { ...clone(task), status, semanticStatus: status, reason: code, detail, evidence, modelJudgement: judgment ? { status: judgment.status, sourceBinding: judgment.sourceBinding, semanticAccuracy: judgment.semanticAccuracy, authenticity: judgment.authenticity, noticeEvidenceIds: clone(judgment.noticeEvidenceIds), materialEvidenceIds: clone(judgment.materialEvidenceIds), evidence: clone(judgment.evidence) } : null, hardBlock: ['contradicted', 'insufficient'].includes(status) };
  });
  const checkOf = task => ({ id: `semantic:${task.id}`, label: task.label, status: task.hardBlock ? 'fail' : task.status === 'supported' ? 'pass' : 'review', detail: task.detail, evidence: clone(task.evidence), origin: 'model-judgement', semanticStatus: task.status, modelJudgement: clone(task.modelJudgement), requirementId: task.requirementId, documentId: task.documentId, hardBlock: task.hardBlock, reason: task.reason });
  result.requirements = result.requirements.map(requirement => {
    const applicable = taskResults.filter(task => task.requirementId === requirement.id);
    const uncovered = catalog.coverage.issues.filter(issue => issue.requirementId === requirement.id);
    const structuralContentStatus = requirement.structuralContentStatus || requirement.contentStatus || 'review';
    if (!applicable.length && !uncovered.length) {
      if (!(requirement.contentChecks || []).some(check => check.origin === 'model-judgement' || String(check.id).startsWith('semantic:'))) return requirement;
      const contentChecks = cleanChecks(requirement.contentChecks);
      return { ...requirement, contentStatus: structuralContentStatus, contentChecks, candidateAudits: (requirement.candidateAudits || []).map(candidate => ({ ...candidate, status: candidate.structuralContentStatus || candidate.status, checks: cleanChecks(candidate.checks) })) };
    }
    const semanticChecks = applicable.map(checkOf);
    if (!applicable.length && uncovered.length) semanticChecks.push({ id: `semantic:uncovered:${requirement.id}`, label: '语义核验覆盖', status: 'review', detail: uncovered.map(issue => issue.detail).join('；'), evidence: clone(requirement.evidence || []), origin: 'model-judgement', semanticStatus: 'review', modelJudgement: null, hardBlock: false, reason: uncovered[0].code });
    const contentChecks = [...cleanChecks(requirement.contentChecks), ...semanticChecks];
    const candidateAudits = (requirement.candidateAudits || []).map(candidate => {
      const checks = [...cleanChecks(candidate.checks), ...semanticChecks.filter(check => check.documentId === candidate.documentId)];
      const structural = candidate.structuralContentStatus || candidate.status || 'review';
      return { ...candidate, structuralContentStatus: structural, status: worst([structural, ...checks.map(check => check.status)]), checks };
    });
    return { ...requirement, structuralContentStatus, contentStatus: structuralContentStatus === 'missing' ? 'missing' : worst([structuralContentStatus, ...contentChecks.map(check => check.status)]), contentChecks, candidateAudits };
  });
  const applicable = catalog.tasks.length || catalog.coverage.issues.length;
  const status = !applicable ? 'not_applicable' : taskResults.some(task => task.hardBlock) ? 'fail' : !catalog.coverage.complete || taskResults.some(task => task.status === 'review') ? 'review' : 'pass';
  result.semanticAudit = { version: SEMANTIC_AUDIT_VERSION, status, tasks: taskResults, coverage: { ...clone(catalog.coverage), coveredTasks: validated ? taskResults.filter(task => task.status !== 'review').length : 0 }, reason: status === 'not_applicable' ? 'NO_EXPLICIT_SUPPORTED_OBLIGATIONS' : status === 'review' ? taskResults.find(task => task.status === 'review')?.reason || catalog.coverage.issues[0]?.code || reason : 'MODEL_JUDGEMENT', structuralBlock: result.requirements.some(requirement => taskResults.some(task => task.requirementId === requirement.id) && ['fail', 'missing'].includes(requirement.structuralContentStatus)), sourceBinding: validated ? 'verified' : 'not-checked', semanticAccuracy: 'model-judgement-unverified', authenticity: 'not-assessed', ...(typeof provider === 'string' ? { provider } : {}), ...(typeof model === 'string' ? { model } : {}) };
  return result;
}
