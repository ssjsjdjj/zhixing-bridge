import test from 'node:test';
import assert from 'node:assert/strict';
import { materialRecord } from '../dist/package-data.mjs';

test('edited OCR material retains an explicit manual correction record when page mappings are empty', () => {
  const record = materialRecord({ name: '在读证明.png (2)', originalName: '在读证明.png', kind: 'image', edited: true, pages: [], warnings: ['原图有无法辨认的文字，请人工核对。'] });
  assert.equal(record.name, '在读证明.png (2)');
  assert.equal(record.originalName, '在读证明.png');
  assert.equal(record.kind, 'image');
  assert.equal(record.edited, true);
  assert.deepEqual(record.pages, []);
  assert.match(record.sourceText, /人工校正/);
  assert.match(record.sourceText, /映射已失效/);
  assert.deepEqual(record.warnings, ['原图有无法辨认的文字，请人工核对。']);
  const legacy = materialRecord({ edited: true, pages: [{ page: 1, pageLineStart: 2, method: 'vision' }] });
  assert.deepEqual(legacy.pages, [], 'stale mappings in an edited saved material must not be exported as current');
});

test('unmodified PDF provenance preserves extraction methods and positions without sharing mutable arrays', () => {
  const material = { name: '项目说明书.pdf', kind: 'pdf', pages: [{ page: 1, pageLineStart: 2, method: 'text', warnings: [] }, { page: 2, pageLineStart: 7, method: 'vision', provider: 'ollama', model: 'qwen3.5:4b', warnings: ['请核对'] }], warnings: ['请核对'] };
  const record = materialRecord(material);
  assert.equal(record.edited, false);
  assert.deepEqual(record.pages, material.pages);
  assert.equal(record.originalName, '项目说明书.pdf');
  assert.equal(record.pages[0].method, 'text');
  assert.equal(record.pages[1].provider, 'ollama');
  assert.equal(record.pages[1].model, 'qwen3.5:4b');
  assert.notStrictEqual(record.pages, material.pages);
  assert.notStrictEqual(record.pages[1], material.pages[1]);
  assert.match(record.sourceText, /分页提取或识别/);
  record.pages[1].warnings.push('仅修改导出副本');
  record.warnings.push('仅修改导出副本');
  assert.deepEqual(material.pages[1].warnings, ['请核对']);
  assert.deepEqual(material.warnings, ['请核对']);
});

test('pasted text has a source record without falsely claiming automatic OCR or page coordinates', () => {
  const record = materialRecord({ name: '个人信息', text: '姓名：体验甲' });
  assert.equal(record.kind, 'text');
  assert.equal(record.edited, false);
  assert.deepEqual(record.pages, []);
  assert.deepEqual(record.warnings, []);
  assert.match(record.sourceText, /用户提供/);
  assert.match(record.sourceText, /没有自动分页识别记录/);
});
