import test from 'node:test';
import assert from 'node:assert/strict';
import { pdfTextLayout, ocrTextLayout, sourceLocation, validSourceBox, createPreviewSession } from '../dist/source-preview.mjs';
import { formatPages } from '../dist/files.mjs';

const viewport = { width: 100, height: 200, transform: [1, 0, 0, -1, 0, 200] };
const item = (str, x = 10, y = 100) => ({ str, width: 40, height: 10, transform: [10, 0, 0, 10, x, y], fontName: 'font', hasEOL: true });
const styles = { font: { ascent: 0.8, descent: -0.2 } };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.000001, `${actual} != ${expected}`);

function locatedMaterial() {
  const layout = pdfTextLayout([item('姓名：罗舟'), item('学校：岚川大学', 10, 80)], viewport, styles);
  return { kind: 'pdf', ...formatPages([{ page: 1, text: '封面', method: 'text' }, { page: 2, method: 'text', ...layout }]) };
}

test('PDF text bounds use viewport transforms and real font metrics with traceable body lines', () => {
  const layout = pdfTextLayout([item('姓名：罗舟'), item('学校：岚川大学', 10, 80)], viewport, styles);
  assert.equal(layout.text, '姓名：罗舟\n学校：岚川大学');
  assert.equal(layout.location.kind, 'pdf-text');
  assert.deepEqual(layout.location.lines.map(line => line.line), [1, 2]);
  const box = layout.location.lines[0].boxes[0];
  close(box.x, 0.1); close(box.y, 0.46); close(box.width, 0.4); close(box.height, 0.05);
});

test('rotated PDF viewport changes actual box axes rather than fabricating horizontal positions', () => {
  const layout = pdfTextLayout([item('旋转文字', 10, 50)], { width: 200, height: 100, transform: [0, 1, 1, 0, 0, 0] }, styles);
  const box = layout.location.lines[0].boxes[0];
  close(box.x, 0.24); close(box.y, 0.1); close(box.width, 0.05); close(box.height, 0.4);
  const vertical = pdfTextLayout([{ ...item('纵排'), dir: 'ttb' }], viewport, styles);
  assert.equal(vertical.location.kind, 'page-only');
});

test('unmeasured PDF items preserve text while refusing guessed boxes', () => {
  const layout = pdfTextLayout([{ str: '可读但无坐标', width: 40, height: 10, hasEOL: true }], viewport);
  assert.equal(layout.text, '可读但无坐标');
  assert.deepEqual(layout.location.lines, []);
  assert.equal(layout.location.kind, 'page-only');
});

test('partial PDF token geometry and lines over the box limit never highlight a different text fragment', () => {
  const partial = pdfTextLayout([
    { ...item('姓名：'), hasEOL: false, width: 30 },
    { str: '实际姓名', height: 10, transform: [10, 0, 0, 10, 45, 100], hasEOL: true },
  ], viewport, styles);
  assert.match(partial.text, /实际姓名/);
  assert.equal(partial.location.kind, 'page-only');
  const material = { kind: 'pdf', ...formatPages([{ page: 1, method: 'text', ...partial }]) };
  assert.deepEqual(sourceLocation(material, { line: 2, quote: '实际姓名' }).boxes, []);
  const tokens = Array.from({ length: 129 }, (_, index) => ({ ...item(index === 128 ? '末' : '字', index * 10, 100), width: 10, hasEOL: index === 128 }));
  const wide = pdfTextLayout(tokens, { width: 1500, height: 200, transform: [1, 0, 0, -1, 0, 200] }, styles);
  assert.equal(wide.text.length, 129);
  assert.equal(wide.location.kind, 'page-only');
  assert.deepEqual(wide.location.lines, []);
});

test('Tesseract blocks map measured repeated lines and blank lines to exact OCR text', () => {
  const data = { text: '姓名：罗舟\n\n姓名：罗舟\n学校：岚川大学\n', blocks: [{ paragraphs: [{ lines: [
    { text: '姓名：罗舟\n', bbox: { x0: 10, y0: 20, x1: 90, y1: 40 } },
    { text: '姓名：罗舟\n', bbox: { x0: 10, y0: 60, x1: 90, y1: 80 } },
    { text: '不在输出中的行', bbox: { x0: 10, y0: 80, x1: 90, y1: 90 } },
    { text: '学校：岚川大学\n', bbox: { x0: 10, y0: 100, x1: 190, y1: 120 } },
  ] }] }] };
  const layout = ocrTextLayout(data, 200, 400);
  assert.deepEqual(layout.location.lines.map(line => line.line), [1, 3, 4]);
  close(layout.location.lines[1].boxes[0].y, 0.15);
  assert.equal(layout.location.kind, 'ocr-lines');
});

test('vision-like OCR without measured blocks and rotated OCR remain explicitly page-only', () => {
  for (const data of [{ text: '姓名：罗舟' }, { text: '姓名：罗舟', rotateRadians: 0.1, blocks: [{ paragraphs: [{ lines: [{ text: '姓名：罗舟', bbox: { x0: 1, y0: 1, x1: 20, y1: 10 } }] }] }] }]) {
    const layout = ocrTextLayout(data, 100, 100);
    assert.equal(layout.location.kind, 'page-only');
    assert.deepEqual(layout.location.lines, []);
  }
});

test('OCR lines with partial supplied word geometry or too many words fall back without borrowing another line box', () => {
  const bbox = { x0: 10, y0: 10, x1: 190, y1: 30 };
  for (const words of [[{ text: '姓名：', bbox }, { text: '实际姓名' }], Array.from({ length: 129 }, () => ({ text: '字', bbox }))]) {
    const layout = ocrTextLayout({ text: '姓名：实际姓名\n下一行', blocks: [{ paragraphs: [{ lines: [
      { text: '姓名：实际姓名', bbox, words },
      { text: '下一行', bbox: { x0: 10, y0: 50, x1: 90, y1: 70 }, words: [{ text: '下一行', bbox: { x0: 10, y0: 50, x1: 90, y1: 70 } }] },
    ] }] }] }, 200, 100);
    assert.equal(layout.text, '姓名：实际姓名\n下一行');
    assert.deepEqual(layout.location.lines.map(line => line.line), [2]);
    const material = { kind: 'image', ...formatPages([{ page: 1, method: 'ocr', ...layout }]) };
    assert.deepEqual(sourceLocation(material, { line: 2, quote: '实际姓名' }).boxes, []);
  }
});

test('global evidence lines resolve to the correct original PDF page and local measured line', () => {
  const material = locatedMaterial(), start = material.pages[1].pageLineStart;
  const location = sourceLocation(material, { line: start + 1, quote: '学校：岚川大学' });
  assert.equal(location.page, 2); assert.equal(location.pageLine, 2);
  assert.equal(location.kind, 'pdf-text'); assert.equal(location.boxes.length, 1);
});

test('manual correction, stale text or changed quotes invalidate original-page highlights', () => {
  const material = locatedMaterial(), line = material.pages[1].pageLineStart;
  assert.equal(sourceLocation({ ...material, edited: true }, { line }).kind, 'text');
  assert.deepEqual(sourceLocation(material, { line }, material.text.replace('罗舟', '许禾')).boxes, []);
  assert.deepEqual(sourceLocation(material, { line, quote: '另一人的姓名' }).boxes, []);
  assert.deepEqual(sourceLocation({ kind: 'text', text: material.text, pages: material.pages }, { line }).boxes, []);
});

test('legacy pages, missing page metadata and malicious boxes safely fall back without highlights', () => {
  const material = locatedMaterial(), line = material.pages[1].pageLineStart;
  assert.equal(sourceLocation({ ...material, pages: [{ page: 2, pageLineStart: line, text: '姓名：罗舟' }] }, { line }).kind, 'page-only');
  assert.equal(sourceLocation({ ...material, pages: [] }, { line }).kind, 'page-only');
  for (const bad of [{ x: -0.1, y: 0.1, width: 0.2, height: 0.1 }, { x: 0.9, y: 0.1, width: 0.3, height: 0.1 }, { x: 0.1, y: NaN, width: 0.2, height: 0.1 }, { x: '0.1', y: 0.1, width: 0.2, height: 0.1 }, { x: 0.1, y: 0.1, width: 0, height: 0.1 }]) {
    assert.equal(validSourceBox(bad), null);
    const damaged = structuredClone(material); damaged.pages[1].location.lines[0].boxes = [bad];
    assert.deepEqual(sourceLocation(damaged, { line }).boxes, []);
  }
});

test('normalized boxes reject out-of-page origins and remain positive after numerical edge clipping', () => {
  for (const box of [{ x: 1, y: 0.2, width: 0.0000002, height: 0.1 }, { x: 1.0000004, y: 0.2, width: 0.0000002, height: 0.1 }, { x: 0.2, y: 1.0000004, width: 0.1, height: 0.0000002 }]) assert.equal(validSourceBox(box), null);
  const clipped = validSourceBox({ x: 0.9999999, y: 0.2, width: 0.0000002, height: 0.1 });
  assert.ok(clipped.width > 0 && clipped.height > 0);
  close(clipped.x + clipped.width, 1);
});

test('preview session cancels superseded work and releases late canvases and current object URL', async () => {
  const pending = [], revoked = [];
  const session = createPreviewSession({ render: (_blob, options) => new Promise(resolve => pending.push({ resolve, signal: options.signal })), createURL: () => 'blob:current', revokeURL: url => revoked.push(url) });
  const first = session.show({}), second = session.show({});
  assert.equal(pending[0].signal.aborted, true);
  const fresh = { width: 200, height: 300 }, stale = { width: 100, height: 200 };
  pending[1].resolve({ canvas: fresh, mime: 'image/png', page: 2 });
  assert.equal((await second).page, 2);
  pending[0].resolve({ canvas: stale });
  assert.equal(await first, null); assert.equal(stale.width, 0); assert.equal(fresh.width, 200);
  session.dispose(); assert.equal(fresh.width, 0); assert.deepEqual(revoked, ['blob:current']);
});

test('closing a preview before rendering finishes prevents late URLs and canvas retention', async () => {
  let finish, urls = 0;
  const session = createPreviewSession({ render: () => new Promise(resolve => { finish = resolve; }), createURL: () => { urls++; return 'blob:late'; } });
  const request = session.show({}); session.dispose();
  const canvas = { width: 100, height: 100 }; finish({ canvas });
  assert.equal(await request, null); assert.equal(urls, 0); assert.equal(canvas.width, 0);
});
