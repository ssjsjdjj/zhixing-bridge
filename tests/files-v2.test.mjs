import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFileSignature, joinPdfText, formatPages, hasReadableText, recognizeFile, releasePdfResources, FILE_LIMITS } from '../dist/files.mjs';

test('file signatures validate real content and reject disguised executable/SVG data', () => {
  const pdf = new TextEncoder().encode('%PDF-1.7\n');
  assert.equal(validateFileSignature(pdf, 'pdf').mime, 'application/pdf');
  assert.equal(validateFileSignature(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'jpeg').mime, 'image/jpeg');
  assert.equal(validateFileSignature(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png').kind, 'image');
  assert.equal(validateFileSignature(new TextEncoder().encode('RIFF0000WEBP'), 'webp').mime, 'image/webp');
  assert.throws(() => validateFileSignature(pdf, 'png'), /不一致/);
  assert.throws(() => validateFileSignature(new TextEncoder().encode('<svg onload="alert(1)">'), 'png'), /不符/);
  assert.throws(() => validateFileSignature(new TextEncoder().encode('MZ1234567890'), 'pdf'), /不符/);
});

test('PDF text joining follows baselines and visible word spacing without mangling Chinese labels', () => {
  const item = (str, x, y, width, hasEOL = false) => ({ str, transform: [10, 0, 0, 10, x, y], width, height: 10, hasEOL });
  const text = joinPdfText([item('姓名：', 0, 100, 30), item('林知远', 31, 100, 30, true), item('Student', 0, 80, 35), item('ID:', 40, 80, 15), item('20270001', 60, 80, 40, true)]);
  assert.equal(text, '姓名：林知远\nStudent ID: 20270001');
  assert.equal(joinPdfText([item('邮箱：a@b.com', 0, 100, 80), item('学校：示例大学', 0, 80, 80)]), '邮箱：a@b.com\n学校：示例大学');
});

test('combined source retains page-to-line provenance and method metadata', () => {
  const result = formatPages([{ page: 1, text: '姓名：林知远\n学号：001', method: 'text', warnings: [] }, { page: 2, text: '在读证明\n姓名：林知远\n学校：示例大学', method: 'ocr', warnings: ['请复核'] }]);
  const lines = result.text.split('\n');
  assert.equal(result.pages[0].pageLineStart, 2);
  assert.equal(result.pages[1].pageLineStart, 6);
  assert.equal(lines[result.pages[1].pageLineStart - 1], '在读证明');
  assert.equal(result.pages[1].method, 'ocr');
  assert.deepEqual(result.pages[1].warnings, ['请复核']);
  assert.ok(result.text.includes('[第 2 页]'));
});

test('unreadable-only output does not count as successful text', () => {
  assert.equal(hasReadableText(' [无法辨认] \n [第 1 页] '), false);
  assert.equal(hasReadableText('[unreadable]'), false);
  assert.equal(hasReadableText('抱歉，我无法识别这张图片中的文字。'), false);
  assert.equal(hasReadableText('I cannot read the image.'), false);
  assert.equal(hasReadableText('姓名：林知远'), true);
  assert.equal(hasReadableText('Email: a@b.com'), true);
});

test('real text-file ingestion retains JSON/CSV source without page-prefix mutation', async () => {
  const value = '{"name":"林知远","phone":"13800000001"}';
  const file = new File([value], '个人信息.json', { type: 'application/json' });
  const events = [];
  const result = await recognizeFile(file, { onProgress: (event) => events.push(event) });
  assert.equal(result.kind, 'text');
  assert.equal(result.text, value);
  assert.equal(result.pageCount, 1);
  assert.equal(result.pages[0].pageLineStart, 1);
  assert.equal(result.ocrUsed, false);
  assert.equal(events.at(-1).stage, 'done');
});

test('file validation rejects empty, oversized, unsupported, binary, and cancelled files before OCR', async () => {
  await assert.rejects(() => recognizeFile(new File([], 'empty.txt')), /为空/);
  await assert.rejects(() => recognizeFile({ size: FILE_LIMITS.bytes + 1, arrayBuffer() { throw new Error('must not read'); } }), /15 MB/);
  await assert.rejects(() => recognizeFile(new File(['<svg/>'], 'image.svg')), /支持 PDF/);
  await assert.rejects(() => recognizeFile(new File([new Uint8Array([0, 1, 2])], 'binary.txt')), /有效文本/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(() => recognizeFile(new File(['姓名：小林'], 'profile.txt'), { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(() => recognizeFile(new File(['姓名：小林'], 'profile.txt'), { ocrMode: 'invented' }), /请选择/);
});

test('PDF.js 6 cleanup destroys the loading task and cannot mask the extraction result', async () => {
  let calls = 0;
  const loadingTask = { destroyed: false, async destroy() { calls++; this.destroyed = true; } };
  await releasePdfResources(loadingTask);
  await releasePdfResources(loadingTask);
  assert.equal(calls, 1);
  await assert.doesNotReject(() => releasePdfResources({ destroyed: false, destroy() { throw new Error('worker already closed'); } }));
  await assert.doesNotReject(() => releasePdfResources(undefined));
});
