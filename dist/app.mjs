import { SAMPLE_NOTICE, SAMPLE_DOCUMENTS, SAMPLE_GOAL, analyzeCase, buildDraft, verifyDraft, hasMaterialReview, canReviewMaterial, CONTENT_AUDIT_VERSION } from './engine.mjs';
import { reconcileDraft } from './workspace-flow.mjs';
import { saveWorkspace, loadWorkspace, clearWorkspace } from './workspace-store.mjs';
import { appendMaterials, MATERIAL_LIMIT } from './material-collection.mjs';
import { materialRecord } from './package-data.mjs';
import { sourceLocation, createPreviewSession } from './source-preview.mjs';

const $ = (selector) => document.querySelector(selector);
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const paths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  'file-check': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6m-12 7 3 3 5-6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8m-8 4h5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z"/><path d="m8 12 3 3 5-6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m9 3-1 3-3 1-2 3 2 2-1 3 2 3 3-1 2 3h3l1-3 3-1 2-3-2-2 1-3-2-3-3 1-2-3Z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1.5.7-1.5 1.5-1.5 2m0 3h.01"/>',
  play: '<path d="m9 5 10 7-10 7V5Z"/>',
  sparkles: '<path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3Zm7-1v4m-2-2h4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3V7Z"/>',
  alert: '<path d="m12 3 10 18H2L12 3Zm0 6v5m0 3h.01"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6"/>',
  'upload-cloud': '<path d="M7 17H6a4 4 0 0 1-.7-7.9A7 7 0 0 1 19 8a4.5 4.5 0 0 1-1 9h-1m-5 4V11m-4 4 4-4 4 4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
  'arrow-up-right': '<path d="M6 18 18 6M6 6h12v12"/>',
  'arrow-left': '<path d="M20 12H4m7-7-7 7 7 7"/>',
  scan: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M8 9h8m-8 4h8m-8 4h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  lightbulb: '<path d="M9 18h6m-6 3h6M8 14a6 6 0 1 1 8 0l-1 2H9Z"/>',
  save: '<path d="M4 3h14l3 3v15H3V3Zm3 0v6h10V3M7 21v-8h10v8"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  refresh: '<path d="M20 7a9 9 0 1 0 1 8M20 3v5h-5"/>',
};
const icon = (name, cls = '') => `<svg class="${cls}" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.file}</svg>`;
const state = { documents: [], analysis: null, draft: null, verification: null, logs: [], dirty: false, sample: false, busy: false, apiAvailable: false, health: null, evidence: [], revision: 0, originalFiles: new Map(), noticeMaterial: null, recognitionController: null, recognitionRun: 0, selectedSource: null, sourceContext: null, connectionBusy: false, analysisController: null, modelFormInitialized: false, previousTask: null, unsaved: false, saving: false, restoring: true };
const previewSession = createPreviewSession({
  render: async (file, options) => (await import('./files.mjs')).renderOriginalPage(file, options),
  createURL: (file, mime) => URL.createObjectURL(file.type === mime ? file : new Blob([file], { type: mime })),
});
const labels = { name: '姓名', studentId: '学号', phone: '联系电话', email: '电子邮箱', school: '学校', major: '专业', teamName: '队名' };
const viewLabels = { workspace: '办事工作台', evidence: '证据档案', form: '演示报名表', logs: '运行记录' };

function mountIcons(scope = document) { scope.querySelectorAll('[data-icon]').forEach((el) => { el.innerHTML = icon(el.dataset.icon); }); }
function toast(message) { $('#toast').textContent = message; $('#toast').classList.add('visible'); clearTimeout(toast.timer); toast.timer = setTimeout(() => $('#toast').classList.remove('visible'), 3600); }
function log(title, detail) { state.logs.unshift({ time: new Date().toISOString(), title, detail }); renderLogs(); }
function setView(view) {
  for (const section of document.querySelectorAll('.view')) { const active = section.id === `view-${view}`; section.hidden = !active; section.classList.toggle('active', active); }
  document.querySelectorAll('[data-view]').forEach((button) => { const active = button.dataset.view === view; button.classList.toggle('active', active); if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); });
  $('#breadcrumbCurrent').textContent = viewLabels[view];
  if (view === 'evidence') renderEvidence();
  $(`#view-${view} h1`)?.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function changed() {
  state.persistenceRevision = (state.persistenceRevision || 0) + 1;
  state.unsaved = true;
  $('#saveStatus').textContent = '有未保存的进度';
  $('#startGuide').hidden = !!($('#notice').value.trim() || $('#goal').value.trim() || state.documents.length);
}
function invalidate() {
  state.dirty = true; state.verification = null; state.revision++;
  changed();
  $('#caseBadge').textContent = '材料已修改'; $('#caseBadge').className = 'status-badge pending';
  if (state.analysis) $('#analysisSubtitle').textContent = '材料已更新，请重新分析后生成最新草稿。';
  if (state.analysis) renderAnalysis();
  renderVerification(); renderStats(); renderProgress();
}
function renderStats() {
  $('#documentStat').innerHTML = `${String(state.documents.length).padStart(2, '0')} <small>份</small>`;
  const findings = state.analysis?.findings?.filter((f) => f.severity !== 'info') || [];
  $('#issueStat').textContent = state.analysis ? String(findings.length).padStart(2, '0') : '—';
  $('#issueNote').textContent = state.dirty ? '材料已更新，等待重新分析' : state.analysis ? `${findings.filter((f) => f.severity === 'error').length} 项需处理，${findings.filter((f) => f.severity === 'warning').length} 项需确认` : '分析后生成检查结果';
  const done = state.analysis && !state.dirty ? 1 + (pendingContentIssues() === 0 ? 1 : 0) + (state.draft ? 1 : 0) + (state.verification?.passed ? 1 : 0) : 0;
  $('#stepStat').innerHTML = `${String(done).padStart(2, '0')} <small>/ 04</small>`;
  $('#stepNote').textContent = state.verification?.passed && !state.dirty ? '草稿已通过当前规则核验' : '完成条件逐项核对';
}
function pendingContentIssues() {
  if (!state.analysis) return 0;
  const sourceErrors = state.analysis.findings.filter(f => f.severity === 'error' && !['material-content', 'material'].includes(f.type)).length;
  const materials = state.analysis.requirements.filter(r => r.contentStatus !== 'pass' && !hasMaterialReview(state.draft, r)).length;
  return sourceErrors + materials;
}
function renderDocuments() {
  $('#documentCount').textContent = state.documents.length;
  $('#completeSample').hidden = !state.sample || state.documents.some((d) => d.id === 'sample-proof');
  $('#documentList').innerHTML = state.documents.length ? state.documents.map((d, i) => `<div class="document-item"><span class="file-icon">${icon(d.kind === 'image' ? 'scan' : 'file')}</span><button class="document-copy" data-document="${i}"><strong>${escape(d.name)}</strong><small>${d.text.length.toLocaleString()} 字符 · ${escape(materialMethod(d))}${d.pageCount > 1 ? ` · ${d.pageCount}页` : ''}</small>${d.warnings?.length ? `<small class="recognition-warning">${escape(d.warnings.join('；'))}</small>` : ''}${d.originalMissing ? '<small class="recognition-warning">旧版保存未包含原件，请使用右侧恢复入口</small>' : ''}</button>${d.originalMissing ? `<button class="button ghost small" data-reattach="${escape(d.id)}">恢复原件</button>` : ''}<button class="icon-button" data-remove="${i}" aria-label="移除${escape(d.name)}">${icon('x')}</button></div>`).join('') : '<p class="muted">尚未添加材料。</p>';
  renderStats();
}
function renderProgress() {
  const done = state.analysis && !state.dirty;
  const steps = [
    ['理解通知与提取要求', '定位原文与材料清单', done ? 'done' : 'pending'],
    ['核对材料与信息', done ? `${pendingContentIssues()} 项问题或材料复核待处理` : '检查缺项、格式与冲突', done && pendingContentIssues() === 0 ? 'done' : 'pending'],
    ['生成报名草稿', '将已有信息写入演示表单', done && state.draft ? 'done' : 'pending'],
    ['填写并校验结果', state.verification?.passed ? '当前规则核验通过' : '检查字段、来源与材料', done && state.verification?.passed ? 'done' : 'pending'],
  ];
  $('#progressTrack').innerHTML = steps.map(([label, detail, status], i) => `<div class="progress-step ${status}"><span class="progress-dot">${status === 'done' ? icon('check') : String(i + 1).padStart(2, '0')}</span><div class="progress-text"><strong>${label}</strong><small>${escape(detail)}</small></div><span class="step-status">${status === 'done' ? '已完成' : '待执行'}</span></div>`).join('');
}
function evidenceButton(evidence, label = '查看原文') {
  if (!evidence) return '';
  const index = state.evidence.push(evidence) - 1;
  return `<button class="evidence-link" data-evidence="${index}" ${state.dirty ? 'disabled title="材料已修改，请重新分析后定位依据"' : ''}>${escape(label)} ${icon('arrow-up-right')}</button>`;
}
const auditLabels = { pass: '内容核验通过', fail: '内容不符合', review: '需人工复核', missing: '缺少文件' };
function renderRequirementAudit(requirement, form = false) {
  const status = requirement.contentStatus || 'review';
  const reviewed = form && hasMaterialReview(state.draft, requirement);
  const checks = requirement.contentChecks || [];
  const candidates = requirement.candidateAudits || [];
  return `<article class="content-audit"><div class="audit-summary"><div><strong>${escape(requirement.label)}</strong><p class="muted">${requirement.status === 'ready' ? `文件已找到 · ${requirement.matchedDocuments.length} 份` : '尚未找到对应文件'}</p></div><span class="content-status ${status}">${reviewed ? '已记录人工复核' : auditLabels[status]}</span></div>${candidates.map(candidate => `<div class="audit-candidate"><span>${escape(candidate.documentName)}</span><span class="content-status ${escape(candidate.status)}">${auditLabels[candidate.status] || '需复核'}</span></div>`).join('')}<details ${status !== 'pass' ? 'open' : ''}><summary>查看 ${checks.length} 项内容检查与依据</summary>${checks.length ? checks.map(check => `<div class="audit-check ${escape(check.status)}"><strong>${escape(check.label)}</strong><p>${escape(check.detail)}</p><div>${(check.evidence || []).map(reference => evidenceButton(reference, reference.source)).join(' ')}</div></div>`).join('') : '<p class="muted">当前分析没有内容核验记录，请重新分析。</p>'}</details>${form && status === 'review' && canReviewMaterial(requirement) ? `<div class="audit-actions"><label for="material-note-${escape(requirement.id)}">人工复核说明</label><textarea class="input" id="material-note-${escape(requirement.id)}" maxlength="2000" rows="2" placeholder="对照原件核实了什么，依据在哪里？至少填写4个字符。" ${state.dirty ? 'disabled' : ''}>${escape(state.draft.materialReviews?.[requirement.id]?.note || state.draft.materialReviewNotes?.[requirement.id] || '')}</textarea><button type="button" class="button secondary small" data-review-material="${escape(requirement.id)}" ${state.dirty || reviewed ? 'disabled' : ''}>${reviewed ? '已记录本次人工复核' : '确认已对照原件复核'}</button><small>来源修改并重新分析后，需再次复核；此操作不能覆盖“不符合”或身份冲突。</small></div>` : form && status === 'review' ? '<p class="recognition-warning">语义核验尚未完成。请连接模型、拆分过长材料，或先核对低可信识别文字后重新分析；人工备注不能替代此步骤。</p>' : form && status === 'fail' ? '<p class="recognition-warning">请回工作台核对或修正来源材料后重新分析。修改草稿字段不能消除此问题。</p>' : ''}</article>`;
}
function renderConflictComparisons(analysis, field = null) {
  const conflicts = (analysis?.conflicts || []).filter(conflict => !field || conflict.field === field);
  return conflicts.map(conflict => {
    const critical = ['name', 'studentId', 'school'].includes(conflict.field);
    const candidates = analysis.fieldCandidates?.[conflict.field] || [];
    return `<section class="conflict-comparison" aria-label="${escape(conflict.label)}来源对照"><div class="conflict-comparison-heading"><strong>${escape(conflict.label)} · 来源对照</strong><span class="status-badge conflict">${conflict.values.length} 个不同值</span></div><p>${critical ? '姓名、学号和学校冲突需核对并修正来源材料，修改草稿不能消除身份矛盾。' : '请逐项核对来源，再在草稿确认本次使用的联系信息。'}</p><div class="conflict-columns">${conflict.values.map(value => {
      const references = candidates.filter(candidate => candidate.value === value).map(candidate => candidate.evidence);
      const evidence = references.length ? references : (conflict.evidence || []).filter(reference => String(reference.quote || '').includes(value));
      const distinct = evidence.filter((reference, index, all) => all.findIndex(item => item.source === reference.source && item.line === reference.line && item.quote === reference.quote) === index);
      return `<article class="conflict-value"><strong>${escape(value)}</strong>${distinct.length ? distinct.map(reference => `<div class="conflict-source"><small>${escape(reference.source)} · 第${Number(reference.line) || 1}行</small><blockquote>${escape(String(reference.quote || '').slice(0, 250))}</blockquote>${evidenceButton(reference, '定位这份原文')}</div>`).join('') : '<p class="muted">旧分析缺少逐值来源，请重新分析后定位。</p>'}</article>`;
    }).join('')}</div></section>`;
  }).join('');
}
function renderSemanticAudit() {
  const region = $('#semanticAuditRegion'), audit = state.analysis?.semanticAudit;
  region.hidden = !audit || audit.status === 'not_applicable';
  if (region.hidden) { region.replaceChildren(); return; }
  const verdicts = { supported: '支持要求', contradicted: '存在矛盾或答非所问', insufficient: '正文证据不足', review: '尚未完成' };
  region.innerHTML = `<div class="semantic-heading"><div><h3>带证据的语义核验</h3><p class="muted">逐条对照通知与候选正文。模型结论仍需核对；未完成语义核验不能用备注代替。</p></div><span class="content-status ${escape(audit.status)}">${state.dirty ? '来源已改，等待重分析' : audit.status === 'pass' ? '模型判断支持' : audit.status === 'fail' ? '发现不满足要求的内容' : '语义核验待完成'}</span></div>${state.dirty ? '<p class="recognition-warning">以下为旧分析，依据定位已暂停。请重新分析当前材料。</p>' : ''}${(audit.tasks || []).map(task => {
    const judgement = task.modelJudgement, materialRefs = (judgement?.evidence || []).filter(ref => !['通知', '通知原文', '竞赛通知'].includes(ref.source));
    const checkStatus = task.hardBlock ? 'fail' : task.semanticStatus === 'supported' ? 'pass' : 'review';
    return `<article class="semantic-task ${checkStatus}"><div class="audit-summary"><strong>${escape(task.documentName)} · ${escape(task.kind === 'goal' ? '项目目标' : '技术方案')}</strong><span class="content-status ${checkStatus}">${escape(verdicts[judgement?.status || task.semanticStatus] || '尚未完成')}</span></div><div class="semantic-comparison"><div><small>通知要求</small><blockquote>${escape(task.obligation)}</blockquote>${(task.noticeEvidenceIds || []).length ? (task.evidence || []).filter(ref => ref.source === '通知原文').slice(0, 2).map(ref => evidenceButton(ref, `通知 · 第${ref.line}行`)).join(' ') : ''}</div><div><small>引用的材料正文</small>${materialRefs.length ? materialRefs.slice(0, 3).map(ref => `<blockquote>${escape(ref.quote)}</blockquote>${evidenceButton(ref, `${ref.source} · 第${ref.line}行`)}`).join('') : '<p class="muted">未获得有效的模型正文引用。</p>'}</div></div><p>${escape(task.detail)}</p>${judgement && judgement.status !== task.semanticStatus ? `<small class="muted">最终保守处理：${escape(verdicts[task.semanticStatus] || task.semanticStatus)}。</small>` : ''}${!judgement ? '<small class="muted">尚无已验证来源绑定的模型判断，请连接模型、处理覆盖提示或校正识别文字后重试。</small>' : '<small class="muted">已核对引用来源与位置；引用可定位不代表模型语义判断必然正确。</small>'}</article>`;
  }).join('')}${(audit.coverage?.issues || []).length ? `<p class="recognition-warning">${audit.coverage.issues.map(issue => escape(issue.detail)).join('；')}</p>` : ''}`;
}

function renderAnalysis() {
  const a = state.analysis; if (!a) return;
  state.evidence = [];
  const reqs = a.requirements.map(requirement => renderRequirementAudit(requirement)).join('');
  const findings = a.findings.map((f) => `<div class="finding ${escape(f.severity)}"><span class="finding-icon">${icon(f.severity === 'error' ? 'alert' : 'info')}</span><div class="finding-body"><strong>${escape(f.title)}</strong><p>${escape(f.detail)}</p><div>${(f.evidence || []).slice(0, 3).map((e) => evidenceButton(e, e.source)).join(' ')}</div></div></div>`).join('');
  $('#analysisResult').innerHTML = `<div class="analysis-summary"><span>${icon('sparkles')}</span><div><strong>${escape(a.title)}</strong><p>${escape(a.summary)}</p></div></div>${a.deadline ? `<div class="notice-meta"><span class="muted">截止时间（北京时间）</span><span class="status-badge ${a.deadlineExpired ? 'missing' : 'ready'}">${escape(a.deadline)}</span></div>` : ''}<div class="requirement-list">${reqs || '<p class="muted">未识别到明确材料清单，请人工核对原文。</p>'}</div>${findings ? `<div class="section-divider"></div><div class="finding-list">${findings}</div>` : '<div class="finding info"><span class="finding-icon">' + icon('check-circle') + '</span><div class="finding-body"><strong>当前规则未发现问题</strong><p>请继续生成草稿，核对字段和材料内容。</p></div></div>'}${a.modelSuggestions?.length ? `<div class="section-divider"></div><h3>模型辅助建议 · 待人工核对</h3><ul>${a.modelSuggestions.map((s) => `<li>${escape(s)}</li>`).join('')}</ul>` : ''}${a.modelWarning ? `<p class="engine-note">${escape(a.modelWarning)}</p>` : ''}`;
  const comparisons = renderConflictComparisons(a);
  if (comparisons) $('#analysisResult .requirement-list').insertAdjacentHTML('afterend', comparisons);
  $('#analysisFooter').hidden = false; $('#createDraft').disabled = !a.validInput || state.dirty;
  $('#analysisSubtitle').textContent = state.dirty ? '材料已更新，旧结果仅供参考；重新分析后可查看最新内容核验。' : '文件已找到和内容核验分开展示；点击依据定位原文。';
  const guidance = document.createElement('div'); guidance.className = 'next-actions';
  const missing = a.requirements.filter((item) => item.status !== 'ready');
  const contentIssues = a.requirements.filter(item => ['fail', 'review'].includes(item.contentStatus));
  guidance.innerHTML = state.dirty ? `<strong>下一步：重新分析最新材料</strong><p>旧依据已暂停定位，避免指向修改后的不同内容。</p><button class="button secondary small" data-run-analysis>重新分析</button>` : `<strong>下一步：${missing.length ? `补齐 ${missing.length} 项材料` : a.conflicts?.length ? '确认信息冲突' : '生成并核对草稿'}</strong><p>${missing.length ? missing.map((item) => escape(item.label)).join('、') + ' 尚未找到；已有的手动填写会在重新分析后保留。' : '草稿可以手动修改；核验后导出材料包。'}</p><div class="heading-actions">${missing.length ? `<button class="button secondary small" data-focus-materials>添加缺失材料</button>${state.sample && !state.documents.some((d) => d.id === 'sample-proof') ? '<button class="button ghost small" data-complete-sample>补齐示例证明</button>' : ''}` : ''}<button class="button primary small" data-create-draft>${a.conflicts?.length ? '到草稿处理冲突' : state.draft ? '继续填写草稿' : '生成报名草稿'}</button></div>`;
  $('#analysisResult').prepend(guidance);
  if (!state.dirty && !missing.length && contentIssues.length) {
    const semanticPending = contentIssues.some(item => (item.contentChecks || []).some(check => check.origin === 'model-judgement' && check.status === 'review'));
    guidance.querySelector('strong').textContent = `下一步：处理 ${contentIssues.length} 项内容核验问题`;
    guidance.querySelector('p').textContent = `${contentIssues.some(item => item.contentStatus === 'fail') ? '不符合项需修正来源后重新分析。' : ''}${semanticPending ? '语义核验尚未完成，请连接模型、拆分过长材料或校正低可信识别文字后重新分析；人工备注不能替代。' : ''}${contentIssues.some(canReviewMaterial) ? '可人工复核的材料可在草稿的随附材料中填写复核说明。' : ''}`;
  }
  $('#resultEngine').textContent = a.engine === 'hybrid' ? (a.provider === 'ollama' ? '本地千问真实推理 + 规则核验' : '规则检查 + 模型建议') : '规则预检 · 未调用大模型';
  $('#engineBadge').innerHTML = `<span class="status-dot"></span>${state.dirty ? '材料已改 · 等待重分析' : a.engine === 'hybrid' ? (a.provider === 'ollama' ? '本地千问真实推理' : '模型辅助解析') : '规则预检 · 未调用模型'}`;
  const modelEvidence = a.modelEvidence || [];
  if (a.modelSummary || a.modelSuggestions?.length) {
    const extra = document.createElement('div'); extra.className = 'model-result';
    const usage = a.modelUsage || a.usage;
    extra.innerHTML = `${a.modelSummary ? `<p><strong>模型辅助核对摘要</strong></p><p>${escape(a.modelSummary)}</p>` : ''}${modelEvidence.length ? `<div class="model-evidence">${modelEvidence.map((e) => evidenceButton(e, `${e.source} · 模型依据`)).join(' ')}</div>` : ''}${usage ? `<small class="muted">本次模型用量：${escape(usage.total_tokens ?? usage.totalTokens ?? '由服务商计量')} tokens</small>` : ''}`;
    $('#analysisResult').append(extra);
  }
  $('#evidenceCount').textContent = a.evidence.length + modelEvidence.length;
  renderSemanticAudit(); renderStats(); renderProgress();
}
async function runAnalysis() {
  if (state.restoring) { toast('正在恢复保存的进度，请稍候。'); return; }
  if (state.busy || state.recognitionController) { toast('请等待当前任务完成，或取消材料识别。'); return; }
  if (!$('#notice').value.trim()) { toast('请先粘贴或导入通知原文。'); $('#notice').focus(); return; }
  const rulesOnly = $('#rulesOnlyPrecheck').checked;
  state.busy = true; state.analysisController = new AbortController(); $('#cancelAnalysis').hidden = rulesOnly; $('#rulesOnlyPrecheck').disabled = true; const button = $('#analysisButton'); button.disabled = true; button.innerHTML = `${icon('refresh', 'spin')}<span>${rulesOnly ? '正在规则预检' : '正在分析'}</span>`;
  updateMaterialReviewControls();
  $('#analysisProgress').hidden = false;
  const started = Date.now();
  const updateWait = () => {
    const seconds = Math.floor((Date.now() - started) / 1000);
    $('#analysisElapsed').textContent = `已等待 ${seconds} 秒`;
    const message = rulesOnly ? '仅执行本机规则预检，不调用模型；明确的目标与方案语义要求仍待核验。' : !state.health?.modelConfigured ? '正在提取通知要求并执行规则检查。' : seconds < 15 ? `正在等待${state.health.provider === 'ollama' ? '本地千问' : '模型'}理解材料并返回原文依据。` : seconds < 60 ? '模型仍在处理；首次加载本地模型可能较慢，可取消等待。' : '仍在等待模型返回，已上传材料会保留。你可以取消后重试。';
    if ($('#analysisStage').textContent !== message) $('#analysisStage').textContent = message;
  };
  updateWait(); const waitTimer = setInterval(updateWait, 1000);
  focusSection('#analysisProgress');
  collectDraft(); const previousAnalysis = state.analysis;
  const input = { notice: $('#notice').value, goal: $('#goal').value, documents: state.documents.map(material => ({ id: material.id, name: material.name, text: material.text, quality: { status: material.edited ? 'manual' : material.pages?.some(page => typeof page.confidence === 'number' && Number.isFinite(page.confidence) && page.confidence < 65) || [...(material.warnings || []), ...(material.pages || []).flatMap(page => page.warnings || [])].some(warning => /低置信|置信度较低|无法辨认/.test(warning)) ? 'low' : 'unknown' } })) };
  const revision = state.revision;
  try {
    let result;
    if (rulesOnly) result = analyzeCase(input);
    else if (state.apiAvailable) {
      const response = await fetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.any([state.analysisController.signal, AbortSignal.timeout(200000)]) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || '分析服务请求失败'); result = data;
    } else { result = analyzeCase(input); }
    if (revision !== state.revision) { toast('分析期间材料发生变化，请重新分析。'); log('分析结果已过期', '保留最新输入，未使用旧材料的检查结果。'); return; }
    collectDraft(); const previousDraft = state.draft;
    state.analysis = result;
    state.dirty = false; state.draft = previousDraft ? reconcileDraft(result, previousDraft, previousAnalysis) : null; state.verification = null; changed();
    $('#caseBadge').textContent = state.sample ? '演示任务' : '当前任务';
    renderAnalysis(); renderForm();
    log('完成材料分析', `${state.analysis.requirements.length} 项材料要求，${state.analysis.evidence.length} 条证据；${state.analysis.engine === 'hybrid' ? (state.analysis.provider === 'ollama' ? '本地千问真实推理' : '模型辅助') : '规则预检，未调用模型'}。`);
    toast(previousDraft ? `分析完成，已保留人工填写字段；材料复核需按新结果确认${state.draft.pendingConfirmations.length ? '，来源变化的字段也需确认' : ''}。` : '分析完成，请按“下一步”处理材料或生成草稿。');
    focusSection('#analysisTitle');
  } catch (error) { const cancelled = state.analysisController?.signal.aborted; toast(cancelled ? '已取消等待，未采用未完成的推理结果。' : `分析失败：${error.message}`); log(cancelled ? '取消分析等待' : '分析失败', cancelled ? '后台本地模型可能仍在结束当前任务。' : error.message); }
  finally { clearInterval(waitTimer); $('#analysisProgress').hidden = true; state.analysisController = null; $('#cancelAnalysis').hidden = true; $('#rulesOnlyPrecheck').disabled = false; state.busy = false; updateMaterialReviewControls(); button.disabled = false; button.innerHTML = `${icon('sparkles')}<span>${state.analysis ? '重新分析' : '开始分析'}</span>`; }
}
function focusSection(selector) { const node = $(selector); if (!node) return; node.tabIndex = -1; node.focus({ preventScroll: true }); node.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
function snapshotTask() {
  collectDraft();
  return { snapshot: structuredClone({ version: 2, notice: $('#notice').value, goal: $('#goal').value, documents: state.documents, noticeMaterial: state.noticeMaterial, analysis: state.analysis, draft: state.draft, sample: state.sample, dirty: state.dirty, logs: state.logs, revision: state.revision }), originals: new Map(state.originalFiles), unsaved: state.unsaved };
}
function applyTask(task) {
  disposeSourcePreview();
  const snapshot = task.snapshot;
  Object.assign(state, { documents: snapshot.documents || [], noticeMaterial: snapshot.noticeMaterial || null, analysis: snapshot.analysis || null, draft: snapshot.draft || null, sample: !!snapshot.sample, dirty: !!snapshot.dirty, logs: snapshot.logs || [], verification: null, originalFiles: new Map(task.originals || []), revision: state.revision + 1 });
  if (state.analysis && state.analysis.auditVersion !== CONTENT_AUDIT_VERSION) state.dirty = true;
  for (const material of state.documents) material.originalMissing = ['pdf', 'image'].includes(material.kind) && !state.originalFiles.has(material.id);
  $('#notice').value = snapshot.notice || ''; $('#goal').value = snapshot.goal || '';
  $('#analysisFooter').hidden = !state.analysis;
  $('#analysisResult').innerHTML = '<div class="empty-state"><div class="empty-icon">' + icon('scan') + '</div><h3>准备好通知与材料，开始分析</h3><p>先导入通知，再添加自己的材料；也可以运行虚构示例。</p></div>';
  $('#analysisSubtitle').textContent = '分析后，文件状态、内容检查与每一项依据分别展示。';
  $('#caseBadge').textContent = state.sample ? '虚构演示任务' : '我的任务'; $('#caseBadge').className = 'status-badge pending';
  $('#evidenceCount').textContent = '0'; state.evidence = [];
  $('#analysisButton').innerHTML = `${icon('sparkles')}<span>${state.analysis ? '重新分析' : '开始分析'}</span>`;
  $('#startGuide').hidden = !!(snapshot.notice || snapshot.goal || state.documents.length);
  if (state.analysis) renderAnalysis(); else renderSemanticAudit();
  renderDocuments(); renderProgress(); renderForm(); renderLogs(); renderModelState();
}
function switchTask(sample = false) {
  if (state.busy || state.recognitionController || state.restoring || state.saving) { toast('请等待当前任务完成，或先取消等待。'); return false; }
  if ($('#notice').value.trim() || $('#goal').value.trim() || state.documents.length) { state.previousTask = snapshotTask(); $('#restorePrevious').hidden = false; }
  applyTask({ snapshot: sample ? { notice: SAMPLE_NOTICE, goal: SAMPLE_GOAL, documents: structuredClone(SAMPLE_DOCUMENTS), sample: true } : {}, originals: new Map() });
  state.unsaved = true; $('#saveStatus').textContent = '当前任务尚未保存'; setView('workspace');
  log(sample ? '载入虚构示例' : '新建自己的任务', state.previousTask ? '可点击顶部“恢复上一任务”撤销切换；已保存的任务仍保留到下一次保存。' : '先导入通知，再添加材料。');
  if (!sample) { $('#startGuide').hidden = true; $('#notice').focus(); }
  toast(state.previousTask ? '已切换任务，可点击顶部“恢复上一任务”。' : sample ? '已载入虚构示例。' : '新任务已就绪，请导入通知。');
  return true;
}
async function chooseImportTask() {
  if (!state.sample) return true;
  return new Promise((resolve) => {
    showInfo('把材料用于哪个任务？', '<p>当前是包含虚构人物的演示任务。办理自己的事项时，请新建任务，避免混入示例信息。</p><div class="dialog-actions"><button class="button primary" data-import-mode="own">新建我的任务并导入</button><button class="button secondary" data-import-mode="sample">补充到虚构示例</button><button class="button ghost" data-import-mode="cancel">取消导入</button></div>');
    const dialog = $('#infoDialog');
    const finish = (answer) => { dialog.removeEventListener('click', onClick); dialog.removeEventListener('close', onClose); dialog.close(); resolve(answer); };
    const onClick = (event) => { const mode = event.target.closest('[data-import-mode]')?.dataset.importMode; if (mode) finish(mode === 'own' ? switchTask(false) : mode === 'sample'); };
    const onClose = () => finish(false);
    dialog.addEventListener('click', onClick); dialog.addEventListener('close', onClose);
  });
}
function showSource(evidence) {
  if (!evidence) return;
  disposeSourcePreview();
  const source = String(evidence.source || '通知原文');
  const sourceDocument = state.documents.find((d) => d.name === source);
  const material = sourceDocument || (/通知/.test(source) ? state.noticeMaterial : null);
  state.selectedSource = sourceDocument ? { type: 'document', id: sourceDocument.id } : /通知/.test(source) ? { type: 'notice' } : null;
  const text = sourceDocument?.text ?? (/通知/.test(source) ? $('#notice').value : evidence.quote || '未找到此来源文本。');
  const lines = text.split(/\r?\n/); const line = Math.max(1, Number(evidence.line) || 1);
  const location = sourceLocation(material, evidence, text);
  $('#sourceTitle').textContent = source; $('#sourceDescription').textContent = `第 ${line} 行 · ${material ? materialMethod(material) : '原始文本'}${evidence.quote ? ' · 下方文字高亮为检查依据' : ''}`;
  $('#sourceContent').innerHTML = lines.map((content, i) => `<div class="source-line ${i + 1 === line ? 'highlight' : ''}"><span class="line-number">${i + 1}</span><span class="line-content">${escape(content) || ' '}</span></div>`).join('');
  $('#editSourceButton').hidden = !state.selectedSource;
  const file = sourceDocument ? state.originalFiles.get(sourceDocument.id) : state.selectedSource?.type === 'notice' ? state.originalFiles.get('notice') : null;
  const canPreview = file && ['pdf', 'image'].includes(material?.kind);
  $('#sourcePreview').hidden = !canPreview;
  if (canPreview) {
    state.sourceContext = { file, material, location, source, page: location.page, pageCount: Number(material.pageCount) || 1, zoom: 100 };
    $('#sourceZoom').value = '100'; $('#sourcePreviewSheet').style.width = '100%';
    void displaySourcePage(location.page);
  } else $('#sourceDescription').textContent += ` · ${material?.kind === 'pdf' || material?.kind === 'image' ? '原件未保留，仅可核对识别文字；请恢复原件。' : location.reason}`;
  if (!$('#sourceDialog').open) $('#sourceDialog').showModal();
  requestAnimationFrame(() => { const content = $('#sourceContent'), highlight = $('#sourceContent .highlight'); content.scrollTop = highlight ? highlight.offsetTop - content.offsetTop - content.clientHeight / 2 : 0; });
}
function disposeSourcePreview() {
  previewSession.dispose(); state.sourceContext = null;
  $('#sourcePreviewSheet')?.replaceChildren();
  const link = $('#sourceOpenOriginal'); if (link) { link.hidden = true; link.removeAttribute('href'); }
}
async function displaySourcePage(number) {
  const context = state.sourceContext; if (!context) return;
  context.page = Math.min(context.pageCount, Math.max(1, Math.trunc(Number(number)) || 1));
  $('#sourcePage').value = String(context.page); $('#sourcePage').max = String(context.pageCount);
  $('#sourcePageCount').textContent = `/ ${context.pageCount}`;
  $('#sourcePrevPage').disabled = context.page <= 1; $('#sourceNextPage').disabled = context.page >= context.pageCount;
  $('#sourcePreviewStatus').textContent = `正在渲染原件第 ${context.page} 页…`;
  $('#sourcePreviewSheet').replaceChildren(); $('#sourceOpenOriginal').hidden = true;
  try {
    const result = await previewSession.show(context.file, { page: context.page });
    if (!result || state.sourceContext !== context || !$('#sourceDialog').open) return;
    context.page = result.page; context.pageCount = result.pageCount;
    $('#sourcePage').value = String(result.page); $('#sourcePage').max = String(result.pageCount);
    $('#sourcePageCount').textContent = `/ ${result.pageCount}`;
    $('#sourcePrevPage').disabled = result.page <= 1; $('#sourceNextPage').disabled = result.page >= result.pageCount;
    const location = context.location;
    const samePage = result.page === location.page;
    const matchingRatio = location.width > 0 && location.height > 0 && Math.abs((location.width / location.height) / (result.canvas.width / result.canvas.height) - 1) < 0.02;
    const boxes = samePage && matchingRatio ? location.boxes : [];
    const sheet = $('#sourcePreviewSheet'); sheet.style.width = `${context.zoom}%`;
    result.canvas.setAttribute('role', 'img'); result.canvas.setAttribute('aria-label', `${context.source}原件第${result.page}页${boxes.length ? '，检查依据已高亮' : ''}`);
    sheet.append(result.canvas);
    for (const box of boxes) {
      const marker = document.createElement('span'); marker.className = 'source-box';
      Object.assign(marker.style, { left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` });
      marker.title = `第${location.line}行对应原件文字范围`; marker.setAttribute('aria-hidden', 'true'); sheet.append(marker);
    }
    $('#sourcePreviewStatus').textContent = !samePage ? `当前第${result.page}页；所选检查依据位于第${location.page}页。` : location.boxes.length && !matchingRatio ? '页面尺寸与定位记录不一致，已安全退回页级对照。' : `第${result.page}页 · ${location.reason}`;
    const open = $('#sourceOpenOriginal'); open.href = result.originalURL + (result.mime === 'application/pdf' ? `#page=${result.page}` : ''); open.hidden = false;
  } catch (error) {
    if (state.sourceContext !== context) return;
    $('#sourcePreviewStatus').textContent = `原件预览不可用：${String(error.message || '无法渲染')} 下方识别文字仍可核对。`;
  }
}
function renderEvidence() {
  if (state.dirty && state.analysis) { $('#evidenceList').innerHTML = '<div class="card"><div class="empty-state"><h3>材料已修改，依据等待更新</h3><p>旧引用的行号可能已变化，请重新分析后查看最新依据。</p><button class="button primary" data-go="workspace">回工作台重新分析</button></div></div>'; return; }
  const evidence = [...(state.analysis?.evidence || []), ...(state.analysis?.modelEvidence || [])];
  $('#evidenceList').innerHTML = evidence.length ? evidence.map((e) => { const material = state.documents.find((d) => d.name === e.source) || (/通知/.test(e.source) ? state.noticeMaterial : null); const page = pageForLine(material, e.line); return `<article class="card evidence-card"><div class="evidence-source">${icon('file')}<strong>${escape(e.source)}</strong><span class="status-badge pending">${page ? `第${page.page}页 · ` : ''}第 ${e.line} 行</span></div><blockquote>${escape(e.quote)}</blockquote><div class="evidence-meta">${material ? `<small class="muted">${escape(materialMethod(material))}</small>` : ''}${evidenceButton(e, '定位原文')}</div></article>`; }).join('') : '<div class="card"><div class="empty-state"><div class="empty-icon">' + icon('layers') + '</div><h3>这里将保存分析依据</h3><p>先在工作台运行一次材料分析。</p></div></div>';
}
function createApplicationDraft() {
  if (!state.analysis || state.dirty) { toast('请先重新分析最新材料。'); setView('workspace'); return; }
  try { state.draft ||= buildDraft(state.analysis); state.verification = null; changed(); renderForm(); renderStats(); renderProgress(); setView('form'); log('打开报名草稿', '保留已有人工填写，附件按最新材料核对；尚未提交。'); toast('请核对字段；有冲突或新来源的字段需要人工确认。'); }
  catch (error) { toast(error.message); }
}
function renderForm() {
  $('#draftEmpty').hidden = !!state.draft; $('#formContent').hidden = !state.draft;
  $('#saveDraft').disabled = !state.draft; $('#verifyButton').disabled = !state.draft;
  if (!state.draft) return;
  $('#draftTitle').textContent = state.draft.title;
  $('#draftForm').innerHTML = Object.entries(labels).map(([key, label]) => {
    const conflicts = state.analysis?.conflicts?.find((c) => c.field === key);
    const criticalConflict = conflicts && ['name', 'studentId', 'school'].includes(key);
    const required = state.analysis?.requiredFields?.includes(key);
    const pending = state.draft.pendingConfirmations?.includes(key);
    return `<div class="field ${key === 'teamName' ? 'full' : ''}"><label for="draft-${key}">${label}${required ? ' <span class="required">*</span>' : ''}</label><span class="status-badge pending field-manual" data-manual="${key}" ${state.draft.manualOverrides?.includes(key) ? '' : 'hidden'}>人工确认</span><input id="draft-${key}" class="input ${conflicts || pending ? 'has-conflict' : ''}" aria-describedby="hint-${key}" name="${key}" type="${key === 'email' ? 'email' : 'text'}" ${key === 'phone' ? 'inputmode="tel"' : ''} maxlength="300" value="${escape(state.draft.fields[key])}" ${required ? 'required' : ''}><small class="field-hint" id="hint-${key}">${criticalConflict ? `来源材料中的${label}存在矛盾，请更正原材料后重新分析；选择草稿值不能消除身份冲突。` : pending ? '已保留上次人工填写；材料来源发生变化，请重新确认。' : conflicts ? `材料存在多个值：${escape(conflicts.values.join(' / '))}。请确认最终使用的值。` : state.analysis?.fieldEvidence?.[key]?.[0] ? `来源：${escape(state.analysis.fieldEvidence[key][0].source)}` : '当前材料未提供，可人工补充'}</small>${!criticalConflict && (conflicts || pending) ? `<button type="button" class="evidence-link" data-confirm="${key}">确认使用当前${label}</button>` : ''}</div>`;
  }).join('') + (state.analysis?.conflicts?.length ? `<div class="full">${renderConflictComparisons(state.analysis)}</div>` : '');
  for (const key of Object.keys(labels)) updateFieldConfirmation(key);
  $('#draftAttachments').innerHTML = state.analysis.requirements.map(requirement => renderRequirementAudit(requirement, true)).join('') || '<p class="muted">未提取到材料清单，需人工确认。</p>';
  updateMaterialReviewControls(); renderVerification();
}
function collectDraft() {
  if (!state.draft) return;
  for (const [key, value] of new FormData($('#draftForm')).entries()) state.draft.fields[key] = value.trim();
}
function updateMaterialReviewControls() {
  const busy = state.dirty || state.busy || !!state.recognitionController;
  for (const requirement of state.analysis?.requirements || []) {
    const input = $(`#material-note-${requirement.id}`), button = $(`[data-review-material="${requirement.id}"]`);
    if (input) input.disabled = busy;
    if (button) button.disabled = busy || hasMaterialReview(state.draft, requirement);
  }
}
function updateFieldConfirmation(key) {
  const button = $(`[data-confirm="${key}"]`);
  if (!button) return;
  const confirmed = state.draft.manualOverrides?.includes(key) && !state.draft.pendingConfirmations?.includes(key);
  $(`#draft-${key}`).classList.toggle('has-conflict', !confirmed);
  button.disabled = !!confirmed;
  if (confirmed) {
    button.textContent = `已确认使用当前${labels[key]}`;
    $(`#hint-${key}`).textContent = '已记录人工确认；其他来源中的不同值会保留在证据中供核对。';
  }
}
function markManual(key) {
  if (!state.draft.manualOverrides.includes(key)) state.draft.manualOverrides.push(key);
  state.draft.pendingConfirmations = (state.draft.pendingConfirmations || []).filter((field) => field !== key); changed();
  $(`[data-manual="${key}"]`).hidden = false; updateFieldConfirmation(key); state.verification = null; renderVerification(); renderStats(); renderProgress();
}
function verifyApplication() {
  if (!state.draft) { toast('请先生成报名草稿。'); return null; }
  if (state.dirty) { toast('材料已修改，请重新分析并生成最新草稿。'); setView('workspace'); return null; }
  collectDraft(); state.verification = verifyDraft(state.draft, state.analysis); renderVerification(); renderStats(); renderProgress();
  log(state.verification.passed ? '草稿通过规则核验' : '草稿核验发现问题', state.verification.summary);
  toast(state.verification.passed ? '当前规则核验通过，可导出材料包。' : '仍有问题需要处理，详见核验清单。');
  return state.verification;
}
function renderVerification() {
  if (!state.draft) return;
  const v = state.verification;
  $('#exportPackage').disabled = !!state.dirty;
  $('#exportPackage').innerHTML = `${icon('download')}${v?.passed ? '导出已核验材料包' : '导出待处理草稿包'}`;
  $('#verificationResult').innerHTML = state.dirty ? '<div class="finding warning"><div class="finding-body"><strong>材料已修改</strong><p>请回工作台重新分析，再生成最新草稿。</p></div></div>' : v ? `<div class="finding ${v.passed ? 'info' : 'error'}"><span class="finding-icon">${icon(v.passed ? 'check-circle' : 'alert')}</span><div class="finding-body"><strong>${v.passed ? '当前规则核验通过' : '仍有待处理问题'}</strong><p>${escape(v.summary)}</p></div></div><div class="check-list">${v.checks.map((c) => `<div class="check-row ${c.status}"><span>${icon(c.status === 'pass' ? 'check-circle' : c.status === 'fail' ? 'x' : 'info')}</span><div><strong>${escape(c.label)}</strong><small>${escape(c.detail)}</small></div></div>`).join('')}</div>` : '<div class="empty-state"><div class="empty-icon">' + icon('shield') + '</div><h3>等待核验</h3><p>检查必填信息、材料完整性和来源一致性。</p></div>';
}
function renderLogs() {
  $('#logList').innerHTML = state.logs.length ? state.logs.map((entry) => `<div class="log-entry"><time class="log-time">${new Date(entry.time).toLocaleTimeString('zh-CN', { hour12: false })}</time><span class="log-dot"></span><div class="log-copy"><strong>${escape(entry.title)}</strong><p>${escape(entry.detail)}</p></div></div>`).join('') : '<div class="empty-state"><div class="empty-icon">' + icon('clock') + '</div><h3>准备好，开始第一步</h3><p>分析、上传、修改与核验会在这里留下记录。</p></div>';
}
function addDocuments(documents, quiet = false) {
  let additions;
  try { additions = appendMaterials(state.documents, documents); }
  catch (error) { if (quiet) throw error; toast(error.message); return false; }
  invalidate(); renderDocuments(); renderProgress();
  log('添加材料', additions.map((d) => d.name).join('、')); if (!quiet) toast(`已添加 ${additions.length} 份材料，请重新分析。`);
  return true;
}
function materialMethod(material) {
  if (material.edited) return '人工校正文本';
  if (material.id?.startsWith('sample-')) return '演示材料';
  if (material.kind === 'text') return '文本材料';
  const methods = [...new Set((material.pages || []).map((p) => p.method))];
  return methods.map((m) => ({ text: 'PDF文本提取', vision: material.pages?.some((p) => p.method === 'vision' && p.provider === 'ollama') ? '本地千问视觉识别' : '视觉模型识别', ocr: '浏览器中英OCR' })[m] || '文本').join(' + ') || '文本材料';
}
function pageForLine(material, line) {
  if (!material?.pages?.length || material.edited) return null;
  const pages = material.pages;
  return [...pages].reverse().find((p) => Number(p.pageLineStart || 1) <= Number(line)) || pages[0];
}
function updateRecognition(file, value, index, total) {
  const detail = typeof value === 'object' && value ? value : { status: typeof value === 'string' ? value : '', progress: typeof value === 'number' ? value : undefined };
  const raw = detail.progress ?? detail.percent;
  const progress = typeof raw === 'number' ? Math.min(100, Math.max(0, raw <= 1 ? raw * 100 : raw)) : null;
  $('#recognitionFilename').textContent = `正在识别 ${index + 1}/${total}：${file.name}`;
  $('#recognitionStage').textContent = detail.message || detail.status || ({ read: '读取文件', pdf: '解析PDF', vision: '视觉模型识别', ocr: '浏览器OCR识别', fallback: '回退到本地OCR', done: '识别完成' })[detail.stage] || '正在读取材料';
  if (progress === null) $('#recognitionBar').removeAttribute('value'); else $('#recognitionBar').value = progress;
  $('#recognitionDetail').textContent = `${detail.page ? `第 ${detail.page}${detail.totalPages ? `/${detail.totalPages}` : ''} 页 · ` : ''}${progress !== null ? `${Math.round(progress)}% · ` : ''}识别后可打开材料核对、校正文字；原件会随“保存进度”一起保留。`;
}
async function readFiles(files, isNotice = false) {
  if (state.restoring) { toast('正在恢复保存的进度，请稍候。'); return; }
  if (state.busy || state.recognitionController) { toast('请等待当前任务完成，或取消材料识别。'); return; }
  const selection = Array.from(files); if (!selection.length) return;
  if (!await chooseImportTask()) return;
  const initialRevision = state.revision;
  const controller = new AbortController(), run = ++state.recognitionRun;
  state.recognitionController = controller; $('#cancelRecognition').disabled = false; $('#recognitionProgress').hidden = false;
  updateMaterialReviewControls();
  focusSection('#recognitionProgress');
  $('#analysisButton').disabled = true; $('#loadSample').disabled = true;
  const failures = [], skipped = []; let count = 0;
  try {
    const { recognizeFile } = await import('./files.mjs');
    for (let index = 0; index < selection.length; index++) {
      if (controller.signal.aborted || run !== state.recognitionRun) break;
      const file = selection[index]; updateRecognition(file, '准备读取与识别', index, selection.length);
      try {
        if (file.size > 15 * 1024 * 1024) throw new Error('文件超过15 MB，请压缩或拆分后上传。');
        const fingerprint = await fileFingerprint(file);
        if (!isNotice && state.documents.some((doc) => doc.fingerprint === fingerprint)) { skipped.push(file.name); log('跳过重复文件', file.name); continue; }
        if (!isNotice && state.documents.length >= MATERIAL_LIMIT) throw new Error('当前已达到40份材料，请先移除不需要的文件。');
        const recognized = await recognizeFile(file, { onProgress: (v) => { if (run === state.recognitionRun && !controller.signal.aborted) updateRecognition(file, v, index, selection.length); }, ocrMode: $('#ocrMode').value, apiAvailable: state.apiAvailable, visionAvailable: !!state.health?.visionConfigured, modelProvider: state.health?.provider, signal: controller.signal });
        if (controller.signal.aborted || run !== state.recognitionRun) break;
        if (!recognized?.text?.trim()) throw new Error('未识别出可用文本，请检查文件清晰度。');
        if (recognized.text.length > 150000) throw new Error('识别文本超过15万字，请拆分文件后上传。');
        if (recognized.incomplete || recognized.pages?.some((page) => page.error || page.incomplete)) throw new Error('部分页面未完整识别，请拆分或更换清晰文件后重试。');
        if (isNotice) {
          if (state.revision !== initialRevision) throw new Error('识别期间通知或材料已被修改；为保留最新输入，本次通知未替换。');
          $('#notice').value = recognized.text; state.noticeMaterial = { ...recognized, originalName: file.name }; state.originalFiles.set('notice', file); invalidate(); renderDocuments(); log('识别并导入通知', `${file.name} · ${materialMethod(recognized)} · ${recognized.pageCount || 1}页`); count++; break;
        }
        const document = { ...recognized, id: crypto.randomUUID(), name: file.name, originalName: file.name, fingerprint };
        addDocuments([document], true); state.originalFiles.set(document.id, file); count++;
        log('完成材料识别', `${file.name} · ${materialMethod(document)} · ${document.pageCount || 1}页${document.warnings?.length ? ' · 存在识别提示，请人工核对' : ''}`);
      } catch (error) {
        if (controller.signal.aborted || error.name === 'AbortError') break;
        failures.push({ name: file.name, message: error.message }); log('材料识别失败', `${file.name}：${error.message}`);
      }
    }
  } catch (error) { if (!controller.signal.aborted) failures.push({ name: '识别组件', message: error.message }); }
  finally {
    if (run === state.recognitionRun) { state.recognitionController = null; updateMaterialReviewControls(); $('#recognitionProgress').hidden = true; $('#analysisButton').disabled = state.busy; $('#loadSample').disabled = state.busy; }
  }
  if (controller.signal.aborted) { log('取消材料识别', `保留已完成的${count}份材料；未完成文件没有加入。`); toast(`已取消识别，保留已完成的${count}份材料。`); }
  else if (failures.length) showInfo('材料导入结果', `<p>成功添加 ${count} 份${skipped.length ? `，跳过 ${skipped.length} 份重复文件` : ''}。以下 ${failures.length} 份未加入材料：</p><ul>${failures.map((f) => `<li><strong>${escape(f.name)}</strong>：${escape(f.message)}</li>`).join('')}</ul>${skipped.length ? `<p class="muted">重复文件：${skipped.map(escape).join('、')}，已保留原有材料，无需重复识别。</p>` : ''}<p class="muted">可以换用清晰图片、拆分PDF，或将内容粘贴为文本后重试。</p>`);
  else if (count || skipped.length) toast(`已添加${count}份${skipped.length ? `，跳过${skipped.length}份重复文件` : ''}。请核对文本后分析。`);
}

async function fileFingerprint(file) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((byte) => byte.toString(16).padStart(2, '0')).join(''); }
const restoreInput = document.createElement('input'); restoreInput.type = 'file'; restoreInput.hidden = true; document.body.append(restoreInput);
restoreInput.addEventListener('change', async () => {
  const material = state.documents.find((doc) => doc.id === restoreInput.dataset.material), file = restoreInput.files?.[0]; restoreInput.value = '';
  if (!material || !file) return;
  try {
    if (file.size > 15 * 1024 * 1024) throw new Error('原件不能超过15 MB。');
    if (file.name !== (material.originalName || material.name)) throw new Error('文件名与原材料不一致，请选择相同版本原件。');
    if (material.fingerprint && await fileFingerprint(file) !== material.fingerprint) throw new Error('原件内容与之前上传的版本不同，请作为新材料上传后重新分析。');
    state.originalFiles.set(material.id, file); material.originalMissing = false; changed(); renderDocuments(); log('重新关联原件', `${material.name}；保留原先已校正文本，请核对其与原件一致。`); toast('已恢复此项原件，保留已校正文本；请核对版本与内容。');
  } catch (error) { toast(error.message); }
});

function download(name, data, type = 'application/json;charset=utf-8') {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
// Dependency-free ZIP (STORE) with UTF-8 filenames and CRC32.
function makeZip(entries) {
  const encoder = new TextEncoder(); const local = [], central = []; let offset = 0;
  const crc32 = (bytes) => { let crc = -1; for (const byte of bytes) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); } return (crc ^ -1) >>> 0; };
  const header = (size) => { const bytes = new Uint8Array(size); return [bytes, new DataView(bytes.buffer)]; };
  for (const [name, text] of entries) {
    const filename = encoder.encode(name), content = text instanceof Uint8Array ? text : text instanceof ArrayBuffer ? new Uint8Array(text) : encoder.encode(text), crc = crc32(content);
    const [lh, lv] = header(30); lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true); lv.setUint32(14, crc, true); lv.setUint32(18, content.length, true); lv.setUint32(22, content.length, true); lv.setUint16(26, filename.length, true);
    local.push(lh, filename, content);
    const [ch, cv] = header(46); cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true); cv.setUint32(16, crc, true); cv.setUint32(20, content.length, true); cv.setUint32(24, content.length, true); cv.setUint16(28, filename.length, true); cv.setUint32(42, offset, true);
    central.push(ch, filename); offset += lh.length + filename.length + content.length;
  }
  const centralLength = central.reduce((sum, bytes) => sum + bytes.length, 0); const [end, ev] = header(22); ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true); ev.setUint32(12, centralLength, true); ev.setUint32(16, offset, true);
  return new Blob([...local, ...central, end], { type: 'application/zip' });
}
async function exportPackage() {
  const verification = verifyApplication(); if (!verification) return;
  const task = snapshotTask(), { draft, analysis, documents, notice, noticeMaterial } = task.snapshot, originals = task.originals;
  const button = $('#exportPackage'); button.disabled = true;
  try {
    const format = (value) => JSON.stringify(value, null, 2);
    const safe = (name) => name.replace(/[\\/:*?"<>|\x00-\x1F]/g, '_');
    const missingOriginals = documents.filter((doc) => ['pdf', 'image'].includes(doc.kind) && !originals.has(doc.id)).map((doc) => doc.name);
    const entries = [ ['报名草稿.json', format(draft)], ['核验报告.json', format(verification)], ['证据索引.json', format([...(analysis.evidence || []), ...(analysis.modelEvidence || [])])], ['内容核验报告.json', format({ auditVersion: analysis.auditVersion, summary: analysis.auditSummary, requirements: analysis.requirements, materialReviews: draft.materialReviews || {} })], ['语义核验报告.json', format({ semanticAudit: analysis.semanticAudit, modelRole: analysis.modelRole, materialReviews: draft.materialReviews || {} })], ['通知识别文本.txt', notice], ['材料清单.txt', `知行桥 · ${draft.title}\n${verification.passed ? '当前规则核验通过，仍需人工确认材料内容。' : '待处理草稿：核验未通过，请处理后再正式提交。'}\n\n${draft.attachments.map((a) => `${a.status === 'ready' ? '[已找到]' : '[缺失]'} ${a.name}: ${a.documents.join('、')}`).join('\n')}\n\n此包来自演示系统，未向外部报名网站提交。\n${missingOriginals.length ? '以下材料仅含识别文本，原件尚未恢复：' + missingOriginals.join('、') : '已包含本任务当前保存的上传原件。'}`] ];
    if (noticeMaterial) entries.push(['通知来源记录.json', format(materialRecord(noticeMaterial))]);
    const noticeFile = originals.get('notice');
    if (noticeFile) entries.push([`原始通知/${safe(noticeFile.name)}`, new Uint8Array(await noticeFile.arrayBuffer())]);
    for (const [index, doc] of documents.entries()) {
      const prefix = String(index + 1).padStart(2, '0');
      entries.push([`识别文本/${prefix}_${safe(doc.name)}.txt`, doc.text]);
      entries.push([`识别记录/${prefix}_分页与来源.json`, format(materialRecord(doc))]);
      const original = originals.get(doc.id);
      if (original) entries.push([`原始材料/${prefix}_${safe(doc.originalName || doc.name)}`, new Uint8Array(await original.arrayBuffer())]);
    }
    download(`知行桥_${verification.passed ? '已核验' : '待处理'}材料包.zip`, makeZip(entries)); if (task.snapshot.revision === state.revision) log('导出材料包', `${entries.length} 个文件；${verification.passed ? '规则核验通过' : '含待处理问题'}，按点击导出时的任务快照生成。`);
    toast(verification.passed ? '已导出材料包，请检查原件与正式提交要求。' : '已导出待处理草稿包，核验报告中列出了未解决问题。');
  } catch (error) { toast(`导出失败：${error.message}`); }
  finally { renderVerification(); }
}

function showInfo(title, html) { $('#infoTitle').textContent = title; $('#infoContent').innerHTML = html; $('#infoDialog').showModal(); }

async function saveCurrentTask() {
  if (state.saving || state.restoring || state.recognitionController || state.busy) { toast('请等待当前处理完成后再保存。'); return; }
  state.saving = true; $('#saveWorkspace').disabled = true;
  try {
    const persistenceRevision = state.persistenceRevision, task = snapshotTask(), saved = await saveWorkspace(task.snapshot, task.originals);
    const unchanged = persistenceRevision === state.persistenceRevision;
    state.unsaved = !unchanged;
    $('#saveStatus').textContent = unchanged ? `已保存 ${new Date(saved.savedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · ${saved.fileCount} 份原件` : '已保存快照，仍有新修改';
    log('保存任务到此浏览器', `含通知、材料文本、${saved.fileCount}份原件、人工填写与分析；未保存模型密钥。`);
    toast('已保存整个任务，刷新后可恢复材料和原件。');
  } catch (error) { toast(`保存失败：${error.message}`); }
  finally { state.saving = false; $('#saveWorkspace').disabled = false; }
}

document.addEventListener('click', (event) => {
  const materialReview = event.target.closest('[data-review-material]');
  if (materialReview) {
    if (state.busy || state.recognitionController) { toast('正在处理材料，请等待完成后复核。'); return; }
    if (state.dirty || !state.draft) { toast('请先重新分析最新材料。'); return; }
    const requirement = state.analysis.requirements.find(item => item.id === materialReview.dataset.reviewMaterial);
    if (!requirement || !canReviewMaterial(requirement)) { toast('此项不能通过人工复核覆盖，请完成语义核验或修正来源。'); return; }
    const note = $(`#material-note-${requirement.id}`).value.trim();
    if (note.length < 4) { toast('请填写至少4个字符的复核说明。'); $(`#material-note-${requirement.id}`).focus(); return; }
    collectDraft(); state.draft.materialReviews ||= {}; state.draft.materialReviewNotes ||= {};
    state.draft.materialReviews[requirement.id] = { contentRevision: requirement.contentRevision, note, confirmedAt: new Date().toISOString() };
    state.draft.materialReviewNotes[requirement.id] = note;
    state.verification = null; changed(); renderForm(); renderStats(); renderProgress();
    log('记录材料人工复核', `${requirement.label}：${note}`); toast('复核说明已记录，请重新核验草稿。');
  }
  const reattach = event.target.closest('[data-reattach]'); if (reattach) { const material = state.documents.find((doc) => doc.id === reattach.dataset.reattach); if (material) showInfo('恢复这份材料的原件', `<p>请选回 <strong>${escape(material.originalName || material.name)}</strong> 的相同版本。恢复只补上原件，保留已校正文本；若内容已更新，请作为新材料上传并重新分析。</p><button class="button primary" data-select-original="${escape(material.id)}">选择相同版本原件</button>`); }
  const selectOriginal = event.target.closest('[data-select-original]'); if (selectOriginal) { restoreInput.dataset.material = selectOriginal.dataset.selectOriginal; $('#infoDialog').close(); restoreInput.click(); }
  if (event.target.closest('[data-run-analysis]')) runAnalysis();
  if (event.target.closest('[data-focus-materials]')) focusSection('#materialsTitle');
  if (event.target.closest('[data-create-draft]')) createApplicationDraft();
  if (event.target.closest('[data-complete-sample]')) $('#completeSample').click();
  const view = event.target.closest('[data-view],[data-go]'); if (view) setView(view.dataset.view || view.dataset.go);
  const close = event.target.closest('[data-close]'); if (close) document.getElementById(close.dataset.close).close();
  const evidence = event.target.closest('[data-evidence]'); if (evidence && !state.dirty) showSource(state.evidence[Number(evidence.dataset.evidence)]);
  const doc = event.target.closest('[data-document]'); if (doc) showSource({ source: state.documents[Number(doc.dataset.document)].name, line: 1 });
  const remove = event.target.closest('[data-remove]'); if (remove) { const [removed] = state.documents.splice(Number(remove.dataset.remove), 1); state.originalFiles.delete(removed.id); invalidate(); renderDocuments(); renderProgress(); log('移除材料', removed.name); }
  const localModel = event.target.closest('[data-local-model]'); if (localModel && state.health?.localAvailable) { $('#modelProvider').value = 'ollama'; configureProviderFields(true); if (localModel.dataset.localBaseUrl) $('#modelBaseURL').value = localModel.dataset.localBaseUrl; $('#modelName').value = localModel.dataset.localModel; $('#visionModelName').value = localModel.dataset.localModel; }
  const confirm = event.target.closest('[data-confirm]'); if (confirm) { collectDraft(); markManual(confirm.dataset.confirm); log('人工确认字段', `${labels[confirm.dataset.confirm]}：${state.draft.fields[confirm.dataset.confirm]}`); toast('已记录人工确认。'); }
});
$('#analysisButton').addEventListener('click', runAnalysis);
$('#loadSample').addEventListener('click', () => { if (switchTask(true)) runAnalysis(); });
$('#runSampleHero').addEventListener('click', () => $('#loadSample').click());
$('#startOwnTask').addEventListener('click', () => switchTask(false));
$('#newTask').addEventListener('click', () => switchTask(false));
$('#restorePrevious').addEventListener('click', () => {
  if (!state.previousTask || state.busy || state.recognitionController || state.saving || state.restoring) { toast('请等待当前处理完成。'); return; }
  const current = snapshotTask(), previous = state.previousTask; state.previousTask = current;
  applyTask(previous); changed(); setView('workspace'); toast('上一任务已恢复，包括人工填写与上传原件。');
});
$('#saveWorkspace').addEventListener('click', saveCurrentTask);
$('#goal').addEventListener('input', invalidate);
$('#notice').addEventListener('input', () => { if (state.noticeMaterial) { state.noticeMaterial.edited = true; state.noticeMaterial.pages = []; state.noticeMaterial.text = $('#notice').value; } invalidate(); renderDocuments(); });
$('#importNotice').addEventListener('click', () => $('#noticeFile').click());
$('#dropZone').addEventListener('click', () => $('#documentFiles').click());
$('#noticeFile').addEventListener('change', async (e) => { await readFiles(e.target.files, true); e.target.value = ''; });
$('#documentFiles').addEventListener('change', async (e) => { await readFiles(e.target.files); e.target.value = ''; });
$('#dropZone').addEventListener('dragover', (e) => { e.preventDefault(); $('#dropZone').classList.add('drop-active'); });
$('#dropZone').addEventListener('dragleave', () => $('#dropZone').classList.remove('drop-active'));
$('#dropZone').addEventListener('drop', (e) => { e.preventDefault(); $('#dropZone').classList.remove('drop-active'); readFiles(e.dataTransfer.files); });
$('#pasteDocument').addEventListener('click', () => $('#pasteDialog').showModal());
$('#pasteForm').addEventListener('submit', async (e) => { e.preventDefault(); const name = $('#pasteName').value.trim(), text = $('#pasteText').value.trim(); if (!name || !text) return; $('#pasteDialog').close(); if (!await chooseImportTask()) { $('#pasteDialog').showModal(); return; } if (!addDocuments([{ id: crypto.randomUUID(), name, text, kind: 'text' }])) { $('#pasteDialog').showModal(); return; } $('#pasteForm').reset(); });
$('#completeSample').addEventListener('click', () => addDocuments([{ id: 'sample-proof', name: '在读证明.txt', text: '在读证明（虚构演示）\n兹证明林知远为示例大学计算机技术专业在读研究生。\n学号：2027000123\n此文件仅用于知行桥功能演示，不具有证明效力。' }]));
$('#openEvidence').addEventListener('click', () => setView('evidence'));
$('#createDraft').addEventListener('click', createApplicationDraft);
$('#draftForm').addEventListener('input', (e) => { if (e.target.name) { collectDraft(); markManual(e.target.name); } });
$('#draftAttachments').addEventListener('input', (event) => {
  if (!event.target.id?.startsWith('material-note-') || !state.draft) return;
  const id = event.target.id.slice('material-note-'.length);
  state.draft.materialReviewNotes ||= {}; state.draft.materialReviews ||= {};
  state.draft.materialReviewNotes[id] = event.target.value; delete state.draft.materialReviews[id];
  const card = event.target.closest('.content-audit'), button = card.querySelector('[data-review-material]');
  button.disabled = state.dirty; button.textContent = '确认已对照原件复核';
  card.querySelector('.audit-summary .content-status').textContent = '需人工复核';
  state.verification = null; changed(); renderVerification(); renderStats(); renderProgress();
});
$('#draftForm').addEventListener('submit', (e) => e.preventDefault());
$('#verifyButton').addEventListener('click', verifyApplication);
$('#exportPackage').addEventListener('click', exportPackage);
$('#saveDraft').addEventListener('click', saveCurrentTask);
$('#clearSavedDraft').addEventListener('click', async () => { try { await clearWorkspace(); state.unsaved = true; $('#saveStatus').textContent = '本机保存的任务已清除'; toast('已清除本机保存；当前任务仍可继续，也可重新保存。'); log('清除本机保存的任务', '当前内存中的任务与原件仍可继续操作。'); } catch (error) { toast(error.message); } });
$('#exportLog').addEventListener('click', () => { download('知行桥_运行记录.json', JSON.stringify(state.logs, null, 2)); toast('运行记录已导出。'); });
$('#helpButton').addEventListener('click', () => showInfo('从材料到可核验的草稿', '<ol><li>点击「办理我的任务」，导入通知和个人材料；「运行示例」使用虚构人物，切换后可恢复上一任务。</li><li>PDF文本本地提取；扫描页和图片优先使用已配置视觉模型，否则使用浏览器中英OCR。</li><li>点击材料查看原文，可校正OCR文本。修改后重新分析，人工填写将保留；来源变化的字段需要重新确认。</li><li>根据“下一步”补材料或处理冲突，核验后导出ZIP。</li><li>点击「保存进度」，将通知、材料原件、分析及草稿保存到此浏览器；下次打开会恢复。每次修改后需要再次保存。</li></ol><p class="muted">本地千问无需API Key；云端模型模式会将材料发送至你配置的服务。浏览器保存只在当前设备与当前站点内有效，清理浏览器数据会删除保存内容。OCR、证明真实性和正式要求仍需人工确认；本应用不向外部报名网站提交。</p>'));
$('#modelSettings').addEventListener('click', openModelDialog);
$('#openModelTop').addEventListener('click', openModelDialog);
$('#modelProvider').addEventListener('change', () => configureProviderFields(true));
$('#detectLocalModels').addEventListener('click', detectLocalModels);
$('#cancelAnalysis').addEventListener('click', () => state.analysisController?.abort());
$('#cancelAnalysisInline').addEventListener('click', () => state.analysisController?.abort());
$('#modelForm').addEventListener('submit', connectModel);
$('#disconnectModel').addEventListener('click', disconnectModel);
$('#modelDialog').addEventListener('close', () => { $('#modelApiKey').value = ''; });
$('#cancelRecognition').addEventListener('click', () => { if (state.recognitionController) { state.recognitionController.abort(); $('#recognitionStage').textContent = '正在取消识别…'; $('#cancelRecognition').disabled = true; } });
$('#editSourceButton').addEventListener('click', () => {
  if (!state.selectedSource) return;
  const selected = state.selectedSource, material = selected.type === 'document' ? state.documents.find((d) => d.id === selected.id) : state.noticeMaterial;
  $('#editDocumentName').textContent = selected.type === 'document' ? material?.name || '' : '通知原文';
  $('#editDocumentText').value = selected.type === 'document' ? material?.text || '' : $('#notice').value;
  $('#sourceDialog').close(); $('#editDocumentDialog').showModal();
});
$('#editDocumentForm').addEventListener('submit', (event) => {
  event.preventDefault(); const text = $('#editDocumentText').value.trim();
  if (!text || !state.selectedSource) { toast('识别文本不能为空。'); return; }
  const selected = state.selectedSource;
  if (selected.type === 'notice') { $('#notice').value = text; state.noticeMaterial = { ...state.noticeMaterial, text, pages: [], edited: true }; }
  else { const material = state.documents.find((d) => d.id === selected.id); if (!material) { toast('材料已移除。'); return; } Object.assign(material, { text, pages: [], edited: true }); }
  invalidate(); renderDocuments(); $('#editDocumentDialog').close(); log('人工校正识别文本', $('#editDocumentName').textContent); toast('校正已保存，请重新分析最新材料。');
});
$('#sourceDialog').addEventListener('close', disposeSourcePreview);
$('#sourcePrevPage').addEventListener('click', () => { if (state.sourceContext) void displaySourcePage(state.sourceContext.page - 1); });
$('#sourceNextPage').addEventListener('click', () => { if (state.sourceContext) void displaySourcePage(state.sourceContext.page + 1); });
$('#sourcePage').addEventListener('change', () => { if (state.sourceContext) void displaySourcePage($('#sourcePage').value); });
$('#sourceZoom').addEventListener('change', () => {
  if (!state.sourceContext) return;
  state.sourceContext.zoom = Math.min(200, Math.max(50, Number($('#sourceZoom').value) || 100));
  $('#sourcePreviewSheet').style.width = `${state.sourceContext.zoom}%`;
});

function configureProviderFields(useDefaults = false) {
  const provider = $('#modelProvider').value;
  const local = provider === 'ollama';
  $('#modelApiKeyField').hidden = local;
  $('#modelApiKey').required = !local;
  if (local) $('#modelApiKey').value = '';
  $('#modelKeyHint').textContent = local ? '本地模型无需 API Key。应用服务端通过本机回环地址连接 Ollama；首次加载模型可能需要较长时间。' : '密钥仅用于连接测试及模型请求，不写入浏览器本地存储；成功后输入框会清空。会话由服务端加密保存，8小时后失效。';
  $('#modelRoutingNote').textContent = local ? '选用本地千问时，当前材料由本机模型处理，不发往云端。连接测试只验证文本推理；视觉能力将在实际图片识别时验证。' : '模型模式会将当前材料发送至你配置的服务。视觉能力将在首次图片识别时实际验证；文本连通不代表视觉识别已通过测试。';
  if (useDefaults) {
    $('#modelBaseURL').value = local ? state.health?.localBaseURL || 'http://127.0.0.1:11434' : provider === 'qwen' ? 'https://dashscope.aliyuncs.com/compatible-mode/v1' : provider === 'openai' ? 'https://api.openai.com/v1' : '';
    $('#modelName').value = local ? 'qwen3.5:4b' : provider === 'qwen' ? 'qwen3-vl-plus' : '';
    $('#visionModelName').value = local ? 'qwen3.5:4b' : provider === 'qwen' ? 'qwen3-vl-plus' : '';
  }
}
function renderModelState(message = '', error = false) {
  const health = state.health;
  const configured = !!health?.modelConfigured, local = configured && health.provider === 'ollama';
  const localAvailable = !!health?.localAvailable;
  $('#localProviderOption').disabled = !localAvailable;
  $('#localModelHint').hidden = localAvailable;
  $('#localModelDetection').hidden = !localAvailable;
  if (!localAvailable && $('#modelProvider').value === 'ollama') { $('#modelProvider').value = 'qwen'; configureProviderFields(true); }
  const title = local ? '本地千问已配置 · 免 Key' : configured ? '模型服务已配置' : state.apiAvailable ? '尚未配置真实模型' : '服务接口暂不可用';
  $('#modelConnectionStatus').className = `connection-status ${error ? 'error' : configured ? 'connected' : ''}`;
  const detail = configured ? `${local ? 'Ollama · 本机运行' : health.provider || '兼容服务'} · 文本模型 ${health.model || ''}${health.visionConfigured ? ` · 视觉模型 ${health.visionModel || health.model || ''}（以实际识别为准）` : ' · 未配置视觉模型'}${['env', 'server', 'local'].includes(health.configSource) ? ' · 服务端配置' : ' · 加密会话'}` : '仍可使用规则解析、PDF文本提取与浏览器OCR。';
  $('#modelConnectionStatus').innerHTML = `${icon(error ? 'alert' : configured ? 'check-circle' : 'info')}<div><strong>${escape(message || title)}</strong><p>${escape(detail)}</p></div>`;
  $('#disconnectModel').hidden = !configured || ['env', 'server', 'local'].includes(health.configSource);
  $('#modelSharingText').textContent = local ? '当前由本机千问处理，无需 API Key，不发往云端；首次加载模型可能需要较长时间。' : configured ? `模型模式会将当前材料发送至你配置的${health.provider === 'qwen' ? '通义千问' : health.provider === 'openai' ? 'OpenAI' : '模型'}服务；图片可选择「浏览器OCR」在本地识别。` : '未配置模型时使用规则解析与浏览器中英 OCR；首次 OCR 会加载本地识别资源。';
  if (!state.busy) {
    const verifiedLocal = !state.dirty && state.analysis?.engine === 'hybrid' && state.analysis?.provider === 'ollama' && local;
    $('#engineBadge').innerHTML = `<span class="status-dot"></span>${verifiedLocal ? '本地千问真实推理' : !state.dirty && state.analysis?.engine === 'rules' ? '规则预检 · 未调用模型' : local ? '本地千问 · 免 Key' : configured ? '模型已配置' : '规则 + 本地OCR'}`;
  }
}
async function refreshHealth() {
  try { const response = await fetch('/api/health', { signal: AbortSignal.timeout(5000), cache: 'no-store' }); const health = response.ok ? await response.json() : null; state.apiAvailable = !!health?.ok; state.health = health?.ok ? health : null; }
  catch { state.apiAvailable = false; state.health = null; }
  renderModelState();
}
async function openModelDialog() {
  $('#modelDialog').showModal(); await refreshHealth();
  if (!state.modelFormInitialized) {
    if (state.health?.provider === 'ollama' && state.health?.localAvailable) { $('#modelProvider').value = 'ollama'; configureProviderFields(true); $('#modelName').value = state.health.model || 'qwen3.5:4b'; $('#visionModelName').value = state.health.visionModel || state.health.model || 'qwen3.5:4b'; }
    else configureProviderFields(false);
    state.modelFormInitialized = true;
  }
}
async function detectLocalModels() {
  if (!state.health?.localAvailable) return;
  const button = $('#detectLocalModels'); button.disabled = true; button.textContent = '正在检测…';
  $('#localModelList').textContent = '正在读取本机 Ollama 的实际模型列表…';
  try {
    const response = await fetch('/api/local/models', { signal: AbortSignal.timeout(15000), cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.ok || data.runtimeAvailable === false) throw new Error(data.error || '本机 Ollama 尚未运行。');
    const models = Array.isArray(data.models) ? data.models : [];
    if ($('#modelProvider').value === 'ollama' && data.baseURL) $('#modelBaseURL').value = data.baseURL;
    $('#localModelList').innerHTML = `<strong>Ollama ${escape(data.version || '')} · 检测到 ${models.length} 个已下载模型</strong>${models.length ? `<ul>${models.map((model) => `<li><button type="button" class="evidence-link" data-local-model="${escape(model.name)}" data-local-base-url="${escape(data.baseURL || state.health?.localBaseURL || 'http://127.0.0.1:11434')}">${escape(model.name)}</button>${model.capabilities?.length ? ` · ${escape(model.capabilities.join(' / '))}` : ''}</li>`).join('')}</ul><small>点击模型名称填入配置；检测列表不代表已完成推理测试。</small>` : '<p>尚无已下载模型，请先运行项目本地启动脚本准备千问。</p>'}`;
    log('检测本地模型', `Ollama ${data.version || ''}，${models.length}个已下载模型。`);
  } catch (error) { $('#localModelList').textContent = error.message; }
  finally { button.disabled = false; button.textContent = '检测本地模型'; }
}
async function connectModel(event) {
  event.preventDefault(); if (state.connectionBusy) return;
  const local = $('#modelProvider').value === 'ollama';
  if (local && !state.health?.localAvailable) { renderModelState('本地千问请打开本机版本 http://127.0.0.1:4173。', true); return; }
  state.connectionBusy = true; const button = $('#connectModel'); button.disabled = true; button.innerHTML = `${icon('refresh', 'spin')}连接测试中`;
  $('#modelConnectionStatus').textContent = local ? '正在等待本机千问推理，首次加载模型可能需要约1—3分钟…' : '正在向所选服务发送连通测试请求…';
  const body = { provider: $('#modelProvider').value, baseURL: $('#modelBaseURL').value.trim(), model: $('#modelName').value.trim(), visionModel: $('#visionModelName').value.trim(), apiKey: local ? '' : $('#modelApiKey').value.trim() };
  try {
    const response = await fetch('/api/model/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(200000) });
    let result; try { result = await response.json(); } catch { throw new Error('模型配置接口不可用，请确认应用服务已启动。'); }
    if (!response.ok || result.ok === false) throw new Error(result.error || result.message || '连接测试失败，请检查接口、模型名称与密钥。');
    await refreshHealth();
    if (!state.health?.modelConfigured) throw new Error('测试已返回，但会话未建立；请检查浏览器是否允许当前站点Cookie。');
    renderModelState(`${local ? '本地千问文本推理测试成功 · 免 Key' : '文本模型连接测试成功'}${result.latencyMs ? ` · ${result.latencyMs} ms` : ''}`);
    log('模型连接测试成功', `${state.health.provider} · ${state.health.model}；视觉能力将在实际识别时验证。`); toast(local ? '本地千问文本推理成功，无需 API Key。' : '真实模型接口已连接，视觉能力待首次识别验证。');
  } catch (error) { renderModelState(error.message, true); }
  finally { body.apiKey = ''; $('#modelApiKey').value = ''; state.connectionBusy = false; button.disabled = false; button.innerHTML = `${icon('sparkles')}连接并测试`; }
}
async function disconnectModel() {
  if (state.connectionBusy) return;
  try { const response = await fetch('/api/model/disconnect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); if (!response.ok) throw new Error('断开失败，请重试。'); await refreshHealth(); log('断开模型会话', '已清除当前浏览器的加密模型连接。'); toast('已断开当前模型会话。'); }
  catch (error) { renderModelState(error.message, true); }
}
document.querySelectorAll('dialog').forEach((dialog) => dialog.addEventListener('click', (e) => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close(); } }));

applyTask({ snapshot: {}, originals: new Map() }); mountIcons();
const startupControls = ['#goal', '#notice', '#importNotice', '#dropZone', '#pasteDocument', '#loadSample', '#analysisButton', '#rulesOnlyPrecheck', '#startOwnTask', '#runSampleHero'].map($);
startupControls.forEach((control) => { control.disabled = true; }); $('#saveStatus').textContent = '正在检查保存的进度…';
window.addEventListener('beforeunload', (event) => { if (state.unsaved && !state.restoring) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('pagehide', disposeSourcePreview);
try {
  const saved = await loadWorkspace();
  if (saved) {
    applyTask(saved); state.unsaved = false;
    $('#saveStatus').textContent = saved.legacy ? '已恢复旧版草稿，请保存升级' : `已恢复保存进度 · ${saved.originals.size} 份原件`;
    log('恢复本机任务', saved.legacy ? '旧版草稿含文本；可在材料卡中重新关联缺失的原件。再次保存将升级为完整任务。' : `已恢复材料、${saved.originals.size}份原件与人工填写；请重新核验草稿。`);
    toast('已恢复上次保存的任务。');
  } else $('#saveStatus').textContent = '尚未保存进度';
} catch (error) { toast(error.message); $('#saveStatus').textContent = '保存记录未能恢复，当前可新建任务'; }
finally { state.restoring = false; startupControls.forEach((control) => { control.disabled = false; }); }
refreshHealth();
