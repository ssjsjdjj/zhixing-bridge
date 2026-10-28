import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSnapshot, saveWorkspace, loadWorkspace, clearWorkspace } from '../dist/workspace-store.mjs';
import { analyzeCase, buildDraft, SAMPLE_NOTICE, SAMPLE_DOCUMENTS } from '../dist/engine.mjs';

test('blank tasks can be saved before analysis and unrelated configuration is excluded', () => {
  const snapshot = sanitizeSnapshot({ notice: '', goal: '办理任务', documents: [], health: { apiKey: 'secret' }, modelConfig: { apiKey: 'secret' }, apiKey: 'secret', verification: { passed: true } });
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.analysis, null);
  assert.equal(snapshot.draft, null);
  assert.equal(snapshot.goal, '办理任务');
  assert.equal(snapshot.sample, false);
  assert.equal(JSON.stringify(snapshot).includes('secret'), false);
  assert.equal(Object.hasOwn(snapshot, 'verification'), false);
});

test('snapshot detaches evidence, OCR metadata and manually corrected draft fields', () => {
  const analysis = analyzeCase({ notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS, now: '2026-10-28T00:00:00Z' });
  const draft = buildDraft(analysis, { phone: '13800000001' });
  const document = { id: 'scan', name: '扫描证明.pdf', text: '在读证明', kind: 'pdf', pages: [{ page: 1, method: 'vision', pageLineStart: 1 }], warnings: ['请核对'], apiKey: 'never-save-this' };
  const input = { notice: SAMPLE_NOTICE, documents: [document], analysis, draft, dirty: true, sample: true, revision: 3 };
  const snapshot = sanitizeSnapshot(input);
  document.text = 'changed';
  draft.fields.phone = 'changed';
  assert.equal(snapshot.documents[0].text, '在读证明');
  assert.equal(snapshot.documents[0].pages[0].method, 'vision');
  assert.equal(snapshot.draft.fields.phone, '13800000001');
  assert.ok(snapshot.draft.manualOverrides.includes('phone'));
  assert.equal(snapshot.revision, 3);
  assert.equal(JSON.stringify(snapshot).includes('never-save-this'), false);
});

test('malformed saved documents, analysis and orphan drafts fail with a recoverable message', () => {
  for (const input of [null, { documents: {} }, { documents: [{ text: 'abc' }] }, { analysis: { validInput: true } }, { draft: { fields: {} } }, { documents: [{ id: 'a', name: 'a', text: 'a' }, { id: 'a', name: 'b', text: 'b' }] }]) {
    assert.throws(() => sanitizeSnapshot(input), /已保存任务的数据格式不完整/);
  }
  const analysis = analyzeCase({ notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS });
  analysis.evidence.push(null);
  assert.throws(() => sanitizeSnapshot({ documents: [], analysis }), /已保存任务的数据格式不完整/);
});

test('private runtime or cyclic task data fails without claiming it was saved', async () => {
  const cyclic = { documents: [] }; cyclic.documents.push({ id: 'a', name: 'a', text: 'a', nested: cyclic });
  assert.throws(() => sanitizeSnapshot(cyclic), /无法保存的数据/);
  await assert.rejects(saveWorkspace({ documents: [] }), /不支持保存任务/);
  await assert.rejects(clearWorkspace(), /不支持保存任务/);
});

test('saved pending confirmations must be a list of known draft fields', () => {
  const analysis = analyzeCase({ notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS });
  const draft = buildDraft(analysis, { phone: '13800000001' });
  draft.pendingConfirmations = ['phone'];
  const snapshot = sanitizeSnapshot({ documents: [], analysis, draft });
  assert.deepEqual(snapshot.draft.pendingConfirmations, ['phone']);
  for (const malformed of [null, 'phone', {}, ['unknownField'], ['phone', null]]) {
    draft.pendingConfirmations = malformed;
    assert.throws(() => sanitizeSnapshot({ documents: [], analysis, draft }), /已保存任务的数据格式不完整/);
  }
});

test('legacy text-only drafts load without pretending their original files were recovered', async () => {
  const analysis = analyzeCase({ notice: SAMPLE_NOTICE, documents: SAMPLE_DOCUMENTS });
  const legacy = JSON.stringify({ notice: SAMPLE_NOTICE, goal: '报名', analysis, draft: buildDraft(analysis), documents: SAMPLE_DOCUMENTS, dirty: false });
  const originalStorage = globalThis.localStorage;
  const removals = [];
  globalThis.localStorage = { getItem: key => key === 'zhixing-draft-v1' ? legacy : null, removeItem: key => removals.push(key) };
  try {
    const restored = await loadWorkspace();
    assert.equal(restored.legacy, true);
    assert.equal(restored.snapshot.goal, '报名');
    assert.equal(restored.snapshot.version, 2);
    assert.equal(restored.savedAt, null);
    assert.equal(restored.originals.size, 0);
    assert.deepEqual(removals, []);
  } finally {
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
});

// Only model request-success versus transaction-commit ordering; browser coverage
// separately verifies real IndexedDB and byte-for-byte recovery of original PDFs.
function transactionHarness() {
  let record;
  const harness = { abortNextWrite: false };
  harness.indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = {
          close() {},
          transaction() {
            const transaction = { error: null, abort() {} };
            const issue = (kind, value) => {
              const operation = {};
              queueMicrotask(() => {
                operation.result = kind === 'get' ? structuredClone(record) : 'current';
                operation.onsuccess?.();
                queueMicrotask(() => {
                  if (kind !== 'get' && harness.abortNextWrite) {
                    harness.abortNextWrite = false;
                    transaction.error = new DOMException('No space left', 'QuotaExceededError');
                    transaction.onabort?.();
                    return;
                  }
                  if (kind === 'put') record = structuredClone(value);
                  if (kind === 'delete') record = undefined;
                  transaction.oncomplete?.();
                });
              });
              return operation;
            };
            transaction.objectStore = () => ({ get: () => issue('get'), put: value => issue('put', value), delete: () => issue('delete') });
            return transaction;
          },
        };
        request.onsuccess?.();
      });
      return request;
    },
  };
  return harness;
}

test('saving waits for transaction commit and an aborted overwrite preserves the previous task and legacy record', async () => {
  const previousIndexedDB = globalThis.indexedDB;
  const previousStorage = globalThis.localStorage;
  const harness = transactionHarness();
  const legacyValues = new Map([['zhixing-draft-v1', 'old record']]);
  globalThis.indexedDB = harness.indexedDB;
  globalThis.localStorage = { getItem: key => legacyValues.get(key) ?? null, removeItem: key => legacyValues.delete(key) };
  try {
    const snapshot = { notice: '已保存通知', documents: [{ id: 'proof', name: '证明.pdf', text: '识别结果', kind: 'pdf' }] };
    const first = await saveWorkspace(snapshot, new Map([['proof', new Blob(['original PDF bytes'], { type: 'application/pdf' })]]));
    assert.equal(first.fileCount, 1);
    assert.equal(legacyValues.has('zhixing-draft-v1'), false);
    legacyValues.set('zhixing-draft-v1', 'keep until a successful new save');
    harness.abortNextWrite = true;
    await assert.rejects(saveWorkspace({ ...snapshot, notice: '未提交的新通知' }), /浏览器存储空间不足，任务尚未保存/);
    assert.equal(legacyValues.has('zhixing-draft-v1'), true);
    const restored = await loadWorkspace();
    assert.equal(restored.snapshot.notice, '已保存通知');
    assert.equal(restored.savedAt, first.savedAt);
    assert.equal(restored.legacy, false);
    assert.equal(await restored.originals.get('proof').text(), 'original PDF bytes');
    await clearWorkspace();
    assert.equal(legacyValues.has('zhixing-draft-v1'), false);
    assert.equal(await loadWorkspace(), null);
  } finally {
    if (previousIndexedDB === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = previousIndexedDB;
    if (previousStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousStorage;
  }
});
