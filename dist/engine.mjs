/** Deterministic evidence parser. It does not claim to perform model inference. */
import { auditRequirements, contentIdentityCandidates } from './content-audit.mjs';
import { buildSemanticTasks, applySemanticAudit } from './semantic-audit.mjs';
export const CONTENT_AUDIT_VERSION = '0.7';
export const SAMPLE_GOAL = '根据竞赛通知核对报名材料，生成可核验的报名草稿。';
export const SAMPLE_NOTICE = `2027校园AI应用挑战赛报名通知（虚构演示）
本通知及相关人员、学校、联系方式均为演示数据。
一、报名对象：在读研究生，每队1—3人。
二、报名截止日期：2027年5月30日18:00。
三、必填信息：姓名、学号、联系电话、电子邮箱、学校、专业、队名。
四、必须提交的材料：
1. 报名表（填写完整）。
2. 在读证明（由培养单位出具）。
3. 项目说明书（介绍项目目标与技术方案）。
五、请核对所有材料的信息是否一致，确认后提交报名。`;
export const SAMPLE_DOCUMENTS = [
  { id: 'sample-profile', name: '个人信息.txt', text: `个人信息（虚构演示）\n姓名：林知远\n学号：2027000123\n联系电话：13800000001\n电子邮箱：lin.zhiyuan@example.com\n学校：示例大学\n专业：计算机技术\n队名：知行探索队` },
  { id: 'sample-application', name: '报名表.txt', text: `2027校园AI应用挑战赛报名表（虚构演示）\n姓名：林知远\n学号：2027000123\n联系电话：13900000002\n电子邮箱：lin.zhiyuan@example.com\n学校：示例大学\n专业：计算机技术\n队名：知行探索队` },
  { id: 'sample-project', name: '项目说明书.txt', text: `项目说明书（虚构演示）\n项目名称：知行桥\n项目目标：用证据驱动的任务执行降低材料遗漏与误填。\n技术方案：材料解析、任务规划、工具执行、结果校验。` },
];

const FIELDS = {
  name: { label: '姓名', aliases: ['姓名', '申请人姓名', '队长姓名', 'name'] },
  studentId: { label: '学号', aliases: ['学号', '学生编号', 'studentId', 'student_id'] },
  phone: { label: '联系电话', aliases: ['联系电话', '手机号码', '手机号', '手机', '电话', 'phone', 'mobile'] },
  email: { label: '电子邮箱', aliases: ['电子邮箱', '联系邮箱', '邮箱', 'email', 'e-mail'] },
  school: { label: '学校', aliases: ['所在学校', '就读学校', '学校', '培养单位', 'school', 'university'] },
  major: { label: '专业', aliases: ['所学专业', '专业', 'major'] },
  teamName: { label: '队名', aliases: ['团队名称', '队伍名称', '队名', 'teamName', 'team_name'] },
};
const FIELD_KEYS = Object.keys(FIELDS);
const MATERIALS = ['项目说明书', '作品说明书', '报名表', '申请表', '在读证明', '学籍证明', '学生证', '身份证复印件', '身份证明', '成绩单', '推荐信', '个人简历', '研究计划书', '研究计划', '承诺书', '成果证明', '预算表', '行程单', '发票', '会议通知', '参会证明'];
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cleanValue = value => String(value ?? '').trim().replace(/^["“']|["”']$/g, '').replace(/[，,；;。]+$/g, '').trim();
const unique = values => [...new Set(values)];
const evidenceFor = (source, line, quote) => ({ source, line: line + 1, quote: quote.trim().slice(0, 500) });
const isEmpty = value => !String(value ?? '').trim();

function normalizeValue(key, value) {
  const cleaned = cleanValue(value);
  if (key === 'email') return cleaned.toLowerCase();
  if (key === 'phone') return cleaned.normalize('NFKC').replace(/[\s().\u2010-\u2015\u2212-]/g, '');
  if (['name', 'school', 'major', 'teamName'].includes(key)) return cleaned.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '');
  return cleaned;
}

export const normalizeFieldValue = normalizeValue;

/** Use one source order/identity for rules, model catalogs and revision checks. */
export function normalizeCaseDocuments(documents = []) {
  return (Array.isArray(documents) ? documents : []).filter(document => document && !isEmpty(document.text)).map((document, index) => ({
    id: String(document.id ?? `document-${index + 1}`), name: String(document.name || `材料${index + 1}.txt`), text: String(document.text),
    ...(document.quality && ['low', 'unknown', 'manual'].includes(document.quality.status) ? { quality: { status: document.quality.status } } : {}),
  }));
}

function sourceRevision(notice, documents) {
  const text = JSON.stringify([notice, documents.map(({ id, name, text, quality }) => [id, name, text, quality?.status || 'unknown'])]);
  let first = 2166136261, second = 2654435769;
  for (let index = 0; index < text.length; index++) {
    first = Math.imul(first ^ text.charCodeAt(index), 16777619) >>> 0;
    second = Math.imul(second ^ text.charCodeAt(index), 2246822519) >>> 0;
  }
  // A change detector for review invalidation, not a signature or authenticity claim.
  return `${first.toString(16)}-${second.toString(16)}`;
}

export function withContentAudit(analysis, { notice, documents, now = new Date() }) {
  documents = normalizeCaseDocuments(documents);
  const revision = sourceRevision(notice, documents);
  analysis.requirements = auditRequirements({ requirements: analysis.requirements, documents, fieldCandidates: analysis.fieldCandidates, requiredFields: analysis.requiredFields, notice, now })
    .map(requirement => ({ ...requirement, contentRevision: `${CONTENT_AUDIT_VERSION}:${revision}:${requirement.id}` }));
  analysis.auditVersion = CONTENT_AUDIT_VERSION;
  const catalog = buildSemanticTasks(analysis, { notice, documents });
  return finalizeContentAudit(applySemanticAudit(analysis, catalog, null, { reason: '尚未完成模型语义核验；文字栏目存在不代表已满足通知要求。' }));
}

/** Recompute shared findings after deterministic and model semantic checks are merged. */
export function finalizeContentAudit(analysis) {
  analysis.findings = analysis.findings.filter(finding => finding.type !== 'material-content' && !(finding.type === 'material' && analysis.requirements.find(item => item.id === finding.requirementId)?.status === 'ready'));
  for (const requirement of analysis.requirements) {
    if (!['fail', 'review'].includes(requirement.contentStatus)) continue;
    const checks = (requirement.contentChecks || []).filter(check => check.status !== 'pass');
    analysis.findings.push({ id: `content-${requirement.id}`, type: 'material-content', requirementId: requirement.id, severity: requirement.contentStatus === 'fail' ? 'error' : 'warning', title: `${requirement.label}${requirement.contentStatus === 'fail' ? '内容不符合' : '需人工复核'}`, detail: checks.slice(0, 3).map(check => `${check.label}：${check.detail}`).join('；'), evidence: checks.flatMap(check => check.evidence || []) });
  }
  const seen = new Set();
  analysis.evidence = [...analysis.evidence, ...analysis.requirements.flatMap(item => (item.contentChecks || []).flatMap(check => check.evidence || []))].filter(reference => {
    const key = JSON.stringify([reference.source, reference.line, reference.quote]);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
  analysis.auditSummary = Object.fromEntries(['pass', 'fail', 'review', 'missing'].map(status => [status, analysis.requirements.filter(item => item.contentStatus === status).length]));
  analysis.summary = !analysis.validInput ? '请先提供通知原文。' : `识别 ${analysis.requirements.length} 项材料要求、${analysis.evidence.length} 条证据；内容通过 ${analysis.auditSummary.pass} 项，不符合 ${analysis.auditSummary.fail} 项，待复核 ${analysis.auditSummary.review} 项，缺少 ${analysis.auditSummary.missing} 项。`;
  return analysis;
}

export function canReviewMaterial(requirement) {
  return requirement.contentStatus === 'review' && !(requirement.contentChecks || []).some(check => check.status === 'fail' || check.hardBlock || check.origin === 'model-judgement' && check.status === 'review');
}

export function hasMaterialReview(draft, requirement) {
  const review = draft?.materialReviews?.[requirement.id];
  return canReviewMaterial(requirement) && !!requirement.contentRevision && review?.contentRevision === requirement.contentRevision && typeof review.note === 'string' && review.note.trim().length >= 4 && typeof review.confirmedAt === 'string' && Number.isFinite(Date.parse(review.confirmedAt));
}
const aliasPattern = alias => /\p{Script=Han}/u.test(alias) ? Array.from(alias).map(escapeRegExp).join('\\s*') : escapeRegExp(alias);

function phoneFormat(value) {
  const normalized = normalizeValue('phone', value);
  if (/^(?:\+?86)?1\d{10}$/.test(normalized)) return { status: 'pass', detail: '符合中国大陆手机号码格式。' };
  // Keep plausible international, landline and extension numbers for human review.
  // International dialling prefixes can add up to three digits to an E.164 number.
  const base = normalized.replace(/(?:ext(?:ension)?|x|分机|转|#)[:：]?(\d{1,8})$/i, '');
  if (/^\+?\d{6,18}$/.test(base)) return { status: 'warning', detail: '可能是国际号码或座机，请人工核对国家/地区代码、区号和分机。' };
  return { status: 'fail', detail: '电话号码格式无效，请填写有效号码，不能包含无关文字、纯符号或过少的数字。' };
}

function extractFields(documents) {
  const candidates = Object.fromEntries(FIELD_KEYS.map(key => [key, []]));
  const add = (key, value, evidence) => {
    const normalized = normalizeValue(key, value);
    if (!normalized || /^(?:无|暂无|待填|待补充|未填写|null|undefined|-)$/i.test(normalized)) return;
    candidates[key].push({ value: normalized, evidence });
  };
  for (const document of documents) {
    const lines = document.text.split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const [key, field] of Object.entries(FIELDS)) {
        for (const alias of field.aliases) {
          const pattern = new RegExp(`(?:^|[\\s，,；;|])${aliasPattern(alias)}\\s*[:：=]\\s*([^\\n；;|]+)`, 'i');
          const match = line.match(pattern);
          if (match) {
            // A second labelled field on the same line terminates this value.
            const value = match[1].split(new RegExp(`[，,]\\s*(?:${Object.values(FIELDS).flatMap(field => field.aliases).map(aliasPattern).join('|')})\\s*[:：=]`, 'i'))[0];
            add(key, value, evidenceFor(document.name, index, line));
            break;
          }
        }
      }
    });
    try {
      const json = JSON.parse(document.text);
      const objects = [json, json?.profile, json?.fields].filter(value => value && typeof value === 'object' && !Array.isArray(value));
      for (const object of objects) for (const [key, field] of Object.entries(FIELDS)) {
        for (const alias of [key, ...field.aliases]) if (typeof object[alias] === 'string' || typeof object[alias] === 'number') {
          const sourceLine = Math.max(0, lines.findIndex(line => line.includes(`"${alias}"`)));
          add(key, object[alias], evidenceFor(document.name, sourceLine, lines[sourceLine]));
          break;
        }
      }
    } catch { /* Ordinary text is expected. */ }
  }
  for (const [key, values] of Object.entries(contentIdentityCandidates(documents))) for (const item of values) add(key, item.value, item.evidence);
  for (const key of FIELD_KEYS) {
    const seen = new Set();
    candidates[key] = candidates[key].filter(item => {
      const marker = `${item.value}\u0000${item.evidence.source}\u0000${item.evidence.line}`;
      if (seen.has(marker)) return false;
      seen.add(marker);
      return true;
    });
  }
  return candidates;
}

function extractDeadline(notice, now) {
  const lines = notice.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    if (!/截止|截至|最晚/.test(lines[index])) continue;
    const match = lines[index].match(/(20\d{2})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?(?:\s*(\d{1,2})\s*[:：时]\s*(\d{1,2})?\s*分?)?/);
    if (!match) continue;
    const [, year, month, day, hour, minute] = match;
    const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${hour ? hour.padStart(2, '0') : '23'}:${hour ? (minute || '0').padStart(2, '0') : '59'}:${hour ? '00' : '59'}+08:00`;
    const date = new Date(iso);
    // Reject rollover dates such as February 30 instead of silently accepting them.
    const shifted = new Date(date.getTime() + 8 * 3600000);
    const valid = Number.isFinite(date.getTime()) && shifted.getUTCFullYear() === +year && shifted.getUTCMonth() + 1 === +month && shifted.getUTCDate() === +day;
    if (!valid) return { value: '', expired: false, invalid: true, evidence: evidenceFor('通知原文', index, lines[index]) };
    return { value: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}${hour ? ` ${hour.padStart(2, '0')}:${(minute || '0').padStart(2, '0')}` : ''}`, iso, expired: date.getTime() < now.getTime(), evidence: evidenceFor('通知原文', index, lines[index]) };
  }
  return { value: '', expired: false };
}

function extractRequirements(notice, documents) {
  const lines = notice.split(/\r?\n/);
  const results = [];
  let inMaterialSection = false;
  lines.forEach((line, lineIndex) => {
    if (/材料|附件|提交清单/.test(line) && /要求|清单|提交|包括|如下|附件/.test(line)) inMaterialSection = true;
    else if (/^[一二三四五六七八九十]+[、．.]/.test(line) && !MATERIALS.some(material => line.includes(material))) inMaterialSection = false;
    if (/可选|选交|非必需|不需要|无需提交/.test(line) && !/必须/.test(line)) return;
    if (!inMaterialSection && !/提交|上传|提供|携带|附件/.test(line)) return;
    let labels = MATERIALS.filter(label => line.includes(label));
    // Prefer a longer material name over a contained alias, e.g. 研究计划书.
    labels = labels.filter(label => !labels.some(other => other !== label && other.includes(label)));
    for (const label of labels) {
      const current = results.find(item => item.label === label);
      const evidence = evidenceFor('通知原文', lineIndex, line);
      if (current) { current.evidence.push(evidence); continue; }
      const matches = documents.filter(document => {
        const normalizedName = document.name.replace(/\s/g, '');
        const firstLine = document.text.split(/\r?\n/).find(value => value.trim() && !/^\[第\s*\d+\s*页\]$/.test(value.trim())) || '';
        return normalizedName.includes(label) || (firstLine.includes(label) && !/缺少|缺失|未提供|待补|需提交/.test(firstLine));
      });
      results.push({ id: `material-${results.length + 1}`, label, status: matches.length ? 'ready' : 'missing', evidence: [evidence], matchedDocuments: matches.map(document => ({ id: document.id, name: document.name })) });
    }
  });
  return results;
}

export function analyzeCase({ notice = '', documents = [], goal = '', now = new Date() } = {}) {
  notice = String(notice ?? '').trim();
  goal = String(goal ?? '').trim();
  const nowDate = new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new TypeError('now 必须是有效日期。');
  documents = normalizeCaseDocuments(documents);
  const findings = [];
  const addFinding = (severity, title, detail, evidence = [], extra = {}) => findings.push({ id: `finding-${findings.length + 1}`, severity, title, detail, evidence, ...extra });
  if (!notice) addFinding('error', '尚未提供通知', '请粘贴通知原文后开始分析。');
  if (!documents.length) addFinding('warning', '尚未提供可读取的材料', '请上传文本材料；空文件不能作为提交证据。');
  const fieldCandidates = extractFields(documents);
  const profile = Object.fromEntries(FIELD_KEYS.map(key => [key, fieldCandidates[key][0]?.value || '']));
  const fieldEvidence = Object.fromEntries(FIELD_KEYS.map(key => [key, fieldCandidates[key].map(item => item.evidence)]));
  const conflicts = [];
  for (const key of FIELD_KEYS) {
    const values = unique(fieldCandidates[key].map(item => item.value));
    if (values.length > 1) {
      const conflict = { field: key, label: FIELDS[key].label, values, evidence: fieldEvidence[key] };
      conflicts.push(conflict);
      addFinding('error', `${FIELDS[key].label}存在冲突`, `发现 ${values.join(' / ')}，请核实后在草稿中明确修正。`, fieldEvidence[key], { field: key, type: 'conflict' });
    }
  }
  const requiredLines = notice.split(/\r?\n/).filter(line => /必填|填写.*(?:信息|字段)|信息.*包括/.test(line));
  const explicitFields = FIELD_KEYS.filter(key => requiredLines.some(line => FIELDS[key].aliases.some(alias => line.includes(alias))));
  const requiredFields = explicitFields.length ? explicitFields : ['name', 'studentId', 'phone', 'email'];
  const requirements = extractRequirements(notice, documents);
  for (const requirement of requirements) if (requirement.status === 'missing') addFinding('error', `缺少${requirement.label}`, '材料清单中要求此文件，当前材料中未找到对应名称或标题。', requirement.evidence, { type: 'material', requirementId: requirement.id });
  for (const key of requiredFields) if (!profile[key]) addFinding('error', `缺少${FIELDS[key].label}`, '当前材料中未找到可追溯的字段，请补充材料或人工填写。', [], { type: 'field', field: key });
  for (const [key, value] of Object.entries(profile)) {
    if (value && key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) addFinding('error', '邮箱格式异常', '请检查电子邮箱格式。', fieldEvidence[key], { type: 'format', field: key });
    if (value && key === 'phone') {
      const format = phoneFormat(value);
      if (format.status !== 'pass') addFinding(format.status === 'fail' ? 'error' : 'warning', format.status === 'fail' ? '联系电话格式无效' : '联系电话需要确认', format.detail, fieldEvidence[key], { type: 'format', field: key });
    }
  }
  const deadline = extractDeadline(notice, nowDate);
  if (deadline.expired) addFinding('error', '报名截止时间已过', `通知截止时间为 ${deadline.value}（北京时间）。`, [deadline.evidence], { type: 'deadline' });
  if (deadline.invalid) addFinding('warning', '截止日期格式异常', '通知日期无法解析，请核对原文。', [deadline.evidence], { type: 'deadline' });
  else if (notice && !deadline.value) addFinding('warning', '未识别到截止日期', '规则解析器未找到带年份的明确截止日期，请人工核对通知。');
  if (notice && !requirements.length) addFinding('warning', '未提取到材料清单', '请检查通知是否包含“材料要求”与具体材料名称，或人工核对要求。');
  const evidence = [...requirements.flatMap(item => item.evidence), ...Object.values(fieldEvidence).flat(), ...(deadline.evidence ? [deadline.evidence] : [])];
  const errors = findings.filter(item => item.severity === 'error').length;
  const analysis = {
    title: notice.split(/\r?\n/).find(line => line.trim() && !/^\[第\s*\d+\s*页\]$/.test(line.trim()))?.replace(/^#+\s*/, '').slice(0, 100) || '尚未命名的办事任务',
    goal, deadline: deadline.value, deadlineISO: deadline.iso || '', deadlineExpired: deadline.expired, validInput: !!notice,
    requirements, profile, fieldEvidence, fieldCandidates, conflicts, requiredFields, findings,
    steps: [
      { id: 'understand', label: '理解通知与提取要求', status: notice ? 'done' : 'blocked' },
      { id: 'check', label: '核对材料与信息', status: notice ? 'done' : 'pending' },
      { id: 'draft', label: '生成报名草稿', status: notice ? 'pending' : 'blocked' },
      { id: 'verify', label: '填写并校验结果', status: errors ? 'blocked' : 'pending' },
    ], evidence, engine: 'rules', analyzedAt: nowDate.toISOString(), documents: documents.map(({ id, name }) => ({ id, name })),
    summary: !notice ? '请先提供通知原文。' : `识别 ${requirements.length} 项材料要求、${evidence.length} 条证据；发现 ${errors} 项待解决问题。`,
  };
  return withContentAudit(analysis, { notice, documents, now: nowDate });
}

export function buildDraft(analysis, overrides = {}) {
  if (!analysis?.validInput) throw new Error('请先分析有效的通知。');
  const manualOverrides = FIELD_KEYS.filter(key => Object.hasOwn(overrides, key));
  return {
    title: analysis.title,
    fields: { ...analysis.profile, ...Object.fromEntries(manualOverrides.map(key => [key, normalizeValue(key, overrides[key])])) },
    manualOverrides,
    materialReviews: {},
    materialReviewNotes: {},
    attachments: analysis.requirements.map(requirement => ({ id: requirement.id, name: requirement.label, status: requirement.status, documents: requirement.matchedDocuments.map(document => document.name) })),
    createdAt: new Date().toISOString(), sourceEngine: analysis.engine,
  };
}

export function verifyDraft(draft, analysis, { now = new Date() } = {}) {
  const checks = [];
  const add = (id, label, status, detail) => checks.push({ id, label, status, detail });
  if (!analysis?.validInput || !draft?.fields) return { passed: false, checks: [{ id: 'valid-input', label: '有效任务与草稿', status: 'fail', detail: '请先分析通知并生成草稿。' }], summary: '缺少有效的分析或草稿。' };
  if (analysis.auditVersion !== CONTENT_AUDIT_VERSION) add('audit-version', '当前版本核验', 'fail', '保存的分析来自旧版本，请重新分析以执行当前内容及语义核验。');
  const nowDate = new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new TypeError('now 必须是有效日期。');
  const fields = draft.fields;
  const overrides = new Set(Array.isArray(draft.manualOverrides) ? draft.manualOverrides : []);
  const pendingConfirmations = new Set(Array.isArray(draft.pendingConfirmations) ? draft.pendingConfirmations : []);
  for (const key of analysis.requiredFields) add(`field-${key}`, `${FIELDS[key].label}必填检查`, isEmpty(fields[key]) ? 'fail' : 'pass', isEmpty(fields[key]) ? '尚未填写。' : '已填写。');
  for (const key of FIELD_KEYS) {
    if (pendingConfirmations.has(key)) add(`manual-confirmation-${key}`, `${FIELDS[key].label}人工修正确认`, 'fail', '来源材料已变化，请重新确认保留的人工修正。');
    const candidates = unique((analysis.fieldCandidates[key] || []).map(candidate => candidate.value));
    const conflict = candidates.length > 1;
    const criticalConflict = conflict && ['name', 'studentId', 'school'].includes(key);
    if (criticalConflict) add(`identity-${key}`, `${FIELDS[key].label}跨材料一致性`, 'fail', '身份来源材料存在冲突；修改或清空草稿不能代替修正来源，请核对材料或校正识别文字后重新分析。');
    if (isEmpty(fields[key])) continue;
    const value = normalizeValue(key, fields[key]);
    if (criticalConflict) { /* The source conflict already blocks this draft. */ }
    else if (conflict && !overrides.has(key)) add(`conflict-${key}`, `${FIELDS[key].label}冲突处理`, 'fail', '材料存在多个不同值，必须人工确认最终值。');
    else if (overrides.has(key)) add(`source-${key}`, `${FIELDS[key].label}来源核对`, 'warning', candidates.includes(value) ? '人工确认了材料中已有的值。' : '人工补充或修改的值，请自行核实；已明确记录人工来源。');
    else add(`source-${key}`, `${FIELDS[key].label}来源核对`, candidates.includes(value) ? 'pass' : 'fail', candidates.includes(value) ? '与材料原文一致。' : '值与材料不一致且没有记录人工修改。');
    if (key === 'email') add('format-email', '邮箱格式', /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? 'pass' : 'fail', '应为完整的电子邮箱地址。');
    if (key === 'phone') { const format = phoneFormat(value); add('format-phone', '联系电话格式', format.status, format.detail); }
  }
  for (const requirement of analysis.requirements) {
    const attachment = (draft.attachments || []).find(item => item.id === requirement.id || item.name === requirement.label);
    const complete = requirement.status === 'ready' && attachment?.status === 'ready';
    add(`attachment-${requirement.id}`, `${requirement.label}材料检查`, complete ? 'pass' : 'fail', complete ? `已找到：${requirement.matchedDocuments.map(item => item.name).join('、')}` : '缺少原始材料，请上传后重新分析；修改草稿标记不能代替文件。');
    const content = requirement.contentStatus;
    const reviewed = hasMaterialReview(draft, requirement);
    if ((requirement.contentChecks || []).some(check => check.status === 'fail' || check.hardBlock) && content !== 'fail') add(`content-integrity-${requirement.id}`, `${requirement.label}检查状态一致性`, 'fail', '材料仍有失败检查，不能通过更改汇总状态或复核记录消除。请重新分析来源材料。');
    if (content === 'review' && !canReviewMaterial(requirement)) add(`semantic-pending-${requirement.id}`, `${requirement.label}语义核验未完成`, 'fail', '需要完成模型语义核验；请连接模型、拆分过长材料，或先校正低可信识别文字后重新分析。人工备注不能替代未完成的核验。');
    add(`content-${requirement.id}`, `${requirement.label}内容核验`, content === 'pass' ? 'pass' : reviewed ? 'warning' : 'fail', content === 'pass' ? '已按识别文字核对当前规则及语义检查；模型判断仍需对照原文，不鉴定原件真实性。' : reviewed ? `已记录人工复核：${draft.materialReviews[requirement.id].note}` : content === 'review' ? canReviewMaterial(requirement) ? '需在随附材料中对照原件填写复核说明；未复核不能导出为已核验。' : '语义核验尚未完成，须完成模型核验或校正输入后重新分析，人工备注不能替代。' : content === 'fail' ? '材料正文、语义要求或身份一致性不符合要求；请修正来源后重新分析，人工确认不能覆盖此问题。' : content === 'missing' ? '缺少对应材料，无法核验正文。' : '这是旧版分析，请重新分析以执行当前内容核验。');
    for (const check of requirement.contentChecks || []) {
      if (check.validUntil && Number.isFinite(Date.parse(check.validUntil)) && Date.parse(check.validUntil) < nowDate.getTime()) add(`expiry-${requirement.id}-${check.id}`, `${requirement.label}有效期`, 'fail', '材料有效期截至本次核验已过，请提供有效材料后重新分析。');
    }
  }
  const deadlineTime = analysis.deadlineISO ? new Date(analysis.deadlineISO).getTime() : NaN;
  if (Number.isFinite(deadlineTime)) {
    const expired = deadlineTime < nowDate.getTime();
    add('deadline', '截止时间检查', expired ? 'fail' : 'pass', expired ? `通知截止时间 ${analysis.deadline} 已过。` : `截至本次核验尚未超过 ${analysis.deadline}（北京时间）。`);
  }
  else if (analysis.deadline) add('deadline', '截止时间检查', 'warning', '保存的截止日期无法校验，请重新分析通知或人工核对。');
  else add('deadline', '截止时间检查', 'warning', '未提取到明确截止日期，请人工核对。');
  if (!analysis.requirements.length) add('material-list', '材料清单检查', 'warning', '没有自动识别到材料清单，需人工核对原文。');
  const failures = checks.filter(check => check.status === 'fail').length;
  const warnings = checks.filter(check => check.status === 'warning').length;
  return { passed: failures === 0, checks, summary: failures ? `${failures} 项检查未通过，请修正后重新核验。` : `当前检查通过${warnings ? `，另有 ${warnings} 项人工处理记录或核对提示` : ''}。此结果不代表正式报名成功。` };
}
