// Explicit task persistence. Model configuration and credentials never enter this store.
import { validSourceBox, LOCATION_LIMITS } from './source-preview.mjs';
const DB_NAME = 'zhixing-workspace';
const STORE_NAME = 'workspace';
const RECORD_KEY = 'current';
const LEGACY_KEY = 'zhixing-draft-v1';
const SNAPSHOT_KEYS = ['notice', 'goal', 'documents', 'noticeMaterial', 'analysis', 'draft', 'sample', 'logs', 'dirty', 'revision'];
const FIELD_KEYS = ['name', 'studentId', 'phone', 'email', 'school', 'major', 'teamName'];
const PRIVATE_KEYS = /^(?:api[-_]?key|authorization|access[-_]?token|refresh[-_]?token|session[-_]?secret|password|credentials?|modelConfig|modelSettings|__proto__|prototype|constructor)$/i;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const invalid = () => new Error('已保存任务的数据格式不完整，请从材料包恢复，或新建任务。');
const isEvidence = value => isRecord(value) && typeof value.source === 'string' && typeof value.quote === 'string';

function jsonClone(value) {
  try { return JSON.parse(JSON.stringify(value, (key, item) => PRIVATE_KEYS.test(key) ? undefined : item)); }
  catch { throw new Error('任务包含无法保存的数据，请导出材料包后重试。'); }
}

function validateMaterial(material, requireIdentity = true) {
  if (!isRecord(material) || typeof material.text !== 'string') throw invalid();
  if (requireIdentity && (typeof material.id !== 'string' || !material.id || typeof material.name !== 'string')) throw invalid();
  if (material.pages !== undefined && (!Array.isArray(material.pages) || material.pages.some(page => !isRecord(page)))) throw invalid();
  for (const page of material.pages || []) {
    if (page.location === undefined) continue;
    const location = page.location;
    if (!isRecord(location) || location.version !== 1 || !['pdf-text', 'ocr-lines', 'page-only'].includes(location.kind) || !Number.isFinite(location.width) || !Number.isFinite(location.height) || location.width <= 0 || location.height <= 0 || !Array.isArray(location.lines) || location.lines.length > LOCATION_LIMITS.lines) throw invalid();
    const body = String(page.text || '').split('\n');
    const seenLines = new Set();
    for (const entry of location.lines) {
      if (!isRecord(entry) || !Number.isInteger(entry.line) || entry.line < 1 || seenLines.has(entry.line) || typeof entry.text !== 'string' || entry.text !== body[entry.line - 1] || !Array.isArray(entry.boxes) || !entry.boxes.length || entry.boxes.length > LOCATION_LIMITS.boxesPerLine || entry.boxes.some(box => !validSourceBox(box))) throw invalid();
      seenLines.add(entry.line);
    }
    if (location.kind === 'page-only' && location.lines.length) throw invalid();
  }
  if (material.warnings !== undefined && (!Array.isArray(material.warnings) || material.warnings.some(warning => typeof warning !== 'string'))) throw invalid();
}

function validateAnalysis(analysis) {
  if (!isRecord(analysis) || typeof analysis.validInput !== 'boolean') throw invalid();
  for (const key of ['requirements', 'findings', 'evidence', 'conflicts', 'requiredFields']) if (!Array.isArray(analysis[key])) throw invalid();
  for (const key of ['profile', 'fieldEvidence', 'fieldCandidates']) if (!isRecord(analysis[key])) throw invalid();
  if (analysis.requiredFields.some(key => !FIELD_KEYS.includes(key))) throw invalid();
  if (analysis.requirements.some(item => !isRecord(item) || !Array.isArray(item.evidence) || item.evidence.some(evidence => !isEvidence(evidence)) || !Array.isArray(item.matchedDocuments) || item.matchedDocuments.some(doc => !isRecord(doc)))) throw invalid();
  for (const requirement of analysis.requirements) {
    if (requirement.contentStatus === undefined) continue; // Legacy snapshots are restored for reanalysis.
    if (!['pass', 'fail', 'review', 'missing'].includes(requirement.contentStatus) || typeof requirement.contentRevision !== 'string' || !Array.isArray(requirement.contentChecks) || !Array.isArray(requirement.candidateAudits)) throw invalid();
    const checks = [...requirement.contentChecks];
    for (const candidate of requirement.candidateAudits) {
      if (!isRecord(candidate) || typeof candidate.documentName !== 'string' || !['pass', 'fail', 'review'].includes(candidate.status) || !Array.isArray(candidate.checks)) throw invalid();
      checks.push(...candidate.checks);
    }
    if (checks.some(check => !isRecord(check) || typeof check.label !== 'string' || typeof check.detail !== 'string' || !['pass', 'fail', 'review'].includes(check.status) || !Array.isArray(check.evidence) || check.evidence.some(evidence => !isEvidence(evidence)))) throw invalid();
  }
  if (analysis.findings.some(item => !isRecord(item) || (item.evidence !== undefined && (!Array.isArray(item.evidence) || item.evidence.some(evidence => !isEvidence(evidence)))))) throw invalid();
  if (analysis.conflicts.some(item => !isRecord(item) || !Array.isArray(item.values))) throw invalid();
  for (const key of ['evidence', 'modelEvidence', 'modelSuggestions']) if (analysis[key] !== undefined && !Array.isArray(analysis[key])) throw invalid();
  for (const key of ['evidence', 'modelEvidence']) if (analysis[key]?.some(evidence => !isEvidence(evidence))) throw invalid();
  for (const key of FIELD_KEYS) {
    if (analysis.fieldEvidence[key] !== undefined && (!Array.isArray(analysis.fieldEvidence[key]) || analysis.fieldEvidence[key].some(evidence => !isEvidence(evidence)))) throw invalid();
    if (analysis.fieldCandidates[key] !== undefined && (!Array.isArray(analysis.fieldCandidates[key]) || analysis.fieldCandidates[key].some(candidate => !isRecord(candidate) || typeof candidate.value !== 'string'))) throw invalid();
  }
  if (analysis.semanticAudit !== undefined) {
    const audit = analysis.semanticAudit;
    if (!isRecord(audit) || audit.version !== '0.7' || !['pass', 'fail', 'review', 'not_applicable'].includes(audit.status) || !Array.isArray(audit.tasks) || audit.tasks.length > 256 || !isRecord(audit.coverage) || typeof audit.coverage.complete !== 'boolean') throw invalid();
    const seenTasks = new Set();
    const semanticEvidence = refs => Array.isArray(refs) && refs.length > 0 && refs.every(ref => isEvidence(ref) && Number.isInteger(ref.line) && ref.line > 0 && ref.quote.trim());
    for (const task of audit.tasks) {
      if (!isRecord(task) || typeof task.id !== 'string' || !task.id || seenTasks.has(task.id) || !['goal', 'method'].includes(task.kind) || !['supported', 'contradicted', 'insufficient', 'review'].includes(task.semanticStatus) || typeof task.requirementId !== 'string' || typeof task.requirementRevision !== 'string' || !semanticEvidence(task.evidence)) throw invalid();
      seenTasks.add(task.id);
      if (task.modelJudgement !== null && task.modelJudgement !== undefined && (!isRecord(task.modelJudgement) || !['supported', 'contradicted', 'insufficient'].includes(task.modelJudgement.status) || task.modelJudgement.sourceBinding !== 'verified' || !semanticEvidence(task.modelJudgement.evidence))) throw invalid();
    }
  } else if (analysis.auditVersion === '0.7') throw invalid();
}

/** Return a detached, versioned task snapshot containing only supported task data. */
export function sanitizeSnapshot(input) {
  if (!isRecord(input)) throw invalid();
  const selected = Object.fromEntries(SNAPSHOT_KEYS.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
  const snapshot = jsonClone(selected);
  snapshot.version = 2;
  snapshot.notice = typeof snapshot.notice === 'string' ? snapshot.notice : '';
  snapshot.goal = typeof snapshot.goal === 'string' ? snapshot.goal : '';
  snapshot.documents ??= [];
  if (!Array.isArray(snapshot.documents) || snapshot.documents.length > 40) throw invalid();
  snapshot.documents.forEach(document => validateMaterial(document));
  if (new Set(snapshot.documents.map(document => document.id)).size !== snapshot.documents.length) throw invalid();
  snapshot.noticeMaterial ??= null;
  if (snapshot.noticeMaterial !== null) validateMaterial(snapshot.noticeMaterial, false);
  snapshot.analysis ??= null;
  if (snapshot.analysis !== null) validateAnalysis(snapshot.analysis);
  snapshot.draft ??= null;
  if (snapshot.draft !== null) {
    if (!snapshot.analysis || !isRecord(snapshot.draft) || !isRecord(snapshot.draft.fields) || !Array.isArray(snapshot.draft.attachments)) throw invalid();
    if (snapshot.draft.attachments.some(item => !isRecord(item) || !Array.isArray(item.documents))) throw invalid();
    snapshot.draft.manualOverrides ??= [];
    if (!Array.isArray(snapshot.draft.manualOverrides) || snapshot.draft.manualOverrides.some(key => !FIELD_KEYS.includes(key))) throw invalid();
    if (snapshot.draft.pendingConfirmations !== undefined && (!Array.isArray(snapshot.draft.pendingConfirmations) || snapshot.draft.pendingConfirmations.some(key => !FIELD_KEYS.includes(key)))) throw invalid();
    snapshot.draft.materialReviews ??= {};
    snapshot.draft.materialReviewNotes ??= {};
    if (!isRecord(snapshot.draft.materialReviews) || !isRecord(snapshot.draft.materialReviewNotes)) throw invalid();
    if (Object.values(snapshot.draft.materialReviews).some(review => !isRecord(review) || typeof review.contentRevision !== 'string' || typeof review.note !== 'string' || review.note.length > 2000 || typeof review.confirmedAt !== 'string' || !Number.isFinite(Date.parse(review.confirmedAt)))) throw invalid();
    if (Object.values(snapshot.draft.materialReviewNotes).some(note => typeof note !== 'string' || note.length > 2000)) throw invalid();
    for (const key of FIELD_KEYS) snapshot.draft.fields[key] = String(snapshot.draft.fields[key] ?? '');
  }
  snapshot.sample = snapshot.sample === true;
  snapshot.dirty = snapshot.dirty === true;
  snapshot.revision = Number.isSafeInteger(snapshot.revision) && snapshot.revision >= 0 ? snapshot.revision : 0;
  snapshot.logs = Array.isArray(snapshot.logs) ? snapshot.logs.filter(entry => isRecord(entry) && typeof entry.time === 'string' && typeof entry.title === 'string' && typeof entry.detail === 'string').slice(0, 500) : [];
  return snapshot;
}

function storageError(error) {
  if (error?.name === 'QuotaExceededError') return new Error('浏览器存储空间不足，任务尚未保存。请导出材料包，或清理此站点存储后重试。');
  if (error?.name === 'SecurityError' || error?.name === 'InvalidStateError') return new Error('此浏览器当前不允许保存任务，请允许此站点存储，或导出材料包。');
  if (error?.name === 'DataCloneError') return new Error('部分原件无法写入浏览器，任务尚未保存。请导出材料包后重试。');
  return new Error(`浏览器任务存储不可用，操作未完成。请导出材料包。${error?.message ? `（${error.message}）` : ''}`);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('此浏览器不支持保存任务，请导出材料包以保留材料和原件。')); return; }
    let request;
    try { request = globalThis.indexedDB.open(DB_NAME, 1); }
    catch (error) { reject(storageError(error)); return; }
    let blocked = false;
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME); };
    request.onblocked = () => { blocked = true; reject(new Error('其他页面正在使用此任务存储，请关闭其他知行桥页面后重试。')); };
    request.onerror = () => reject(storageError(request.error));
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

async function transact(mode, operation) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      let result, transaction;
      try {
        transaction = database.transaction(STORE_NAME, mode);
        const request = operation(transaction.objectStore(STORE_NAME));
        request.onsuccess = () => { result = request.result; };
        request.onerror = () => { /* The transaction's abort event reports the error. */ };
        transaction.oncomplete = () => resolve(result);
        transaction.onabort = () => reject(storageError(transaction.error));
        transaction.onerror = () => { /* Abort is authoritative; success waits for commit. */ };
      } catch (error) { if (transaction) transaction.abort(); reject(storageError(error)); }
    });
  } finally { database.close(); }
}

function readLegacy() {
  let raw;
  try { raw = globalThis.localStorage?.getItem(LEGACY_KEY); }
  catch { return null; }
  if (!raw) return null;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw invalid(); }
  const snapshot = sanitizeSnapshot(parsed);
  return { snapshot, originals: new Map(), savedAt: null, legacy: true };
}

function removeLegacy() {
  try { globalThis.localStorage?.removeItem(LEGACY_KEY); }
  catch { /* A successful IndexedDB commit is still valid when legacy cleanup is blocked. */ }
}

/** Atomically replace the saved task, including original File/Blob objects. */
export async function saveWorkspace(input, originals = new Map()) {
  const snapshot = sanitizeSnapshot(input);
  if (!(originals instanceof Map)) throw new TypeError('原件必须以 Map 提供。');
  const acceptedIds = new Set(['notice', ...snapshot.documents.map(document => document.id)]);
  const files = [];
  for (const [id, file] of originals) {
    if (!acceptedIds.has(id)) continue;
    if (!(file instanceof Blob)) throw new TypeError('原件必须是 File 或 Blob。');
    files.push({ id, file, name: typeof file.name === 'string' ? file.name : id === 'notice' ? snapshot.noticeMaterial?.originalName || '通知原件' : snapshot.documents.find(document => document.id === id)?.originalName || snapshot.documents.find(document => document.id === id)?.name || '材料原件', lastModified: file.lastModified || 0 });
  }
  const savedAt = new Date().toISOString();
  await transact('readwrite', store => store.put({ version: 2, snapshot, files, savedAt }, RECORD_KEY));
  removeLegacy();
  return { savedAt, fileCount: files.length };
}

/** Restore a detached task snapshot and its original files, or return null. */
export async function loadWorkspace() {
  let record;
  try { record = await transact('readonly', store => store.get(RECORD_KEY)); }
  catch (error) { const legacy = readLegacy(); if (legacy) return legacy; throw error; }
  if (!record) return readLegacy();
  if (!isRecord(record) || record.version !== 2 || !Array.isArray(record.files) || typeof record.savedAt !== 'string' || !Number.isFinite(Date.parse(record.savedAt))) throw invalid();
  const snapshot = sanitizeSnapshot(record.snapshot);
  const acceptedIds = new Set(['notice', ...snapshot.documents.map(document => document.id)]);
  const originals = new Map();
  for (const entry of record.files) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !(entry.file instanceof Blob)) throw invalid();
    if (!acceptedIds.has(entry.id)) continue;
    let file = entry.file;
    if (typeof File !== 'undefined' && typeof file.name !== 'string') file = new File([file], entry.name || '材料原件', { type: file.type, lastModified: entry.lastModified || 0 });
    originals.set(entry.id, file);
  }
  return { snapshot, originals, savedAt: record.savedAt, legacy: false };
}

/** Clear the persisted task while leaving the current in-memory task alone. */
export async function clearWorkspace() {
  await transact('readwrite', store => store.delete(RECORD_KEY));
  removeLegacy();
}
