/** Original-page geometry. Boxes are measured from PDF/OCR output, never inferred from text. */
export const LOCATION_VERSION = 1;
export const LOCATION_LIMITS = Object.freeze({ lines: 4000, boxesPerLine: 128 });

export function validSourceBox(box) {
  if (!box || !['x', 'y', 'width', 'height'].every(key => typeof box[key] === 'number' && Number.isFinite(box[key]))) return null;
  const { x, y, width, height } = box;
  if (x < 0 || y < 0 || x >= 1 || y >= 1 || width <= 0 || height <= 0 || x + width > 1.000001 || y + height > 1.000001) return null;
  const clipped = { x, y, width: Math.min(width, 1 - x), height: Math.min(height, 1 - y) };
  return clipped.width > 0 && clipped.height > 0 ? clipped : null;
}

function measuredBox(left, top, right, bottom, width, height) {
  if (![left, top, right, bottom, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const x0 = Math.max(0, left), y0 = Math.max(0, top), x1 = Math.min(width, right), y1 = Math.min(height, bottom);
  return validSourceBox({ x: x0 / width, y: y0 / height, width: (x1 - x0) / width, height: (y1 - y0) / height });
}

const multiply = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

function pdfItemBox(item, viewport, style = {}) {
  if (!viewport || !Array.isArray(viewport.transform) || viewport.transform.length !== 6 || !Array.isArray(item.transform) || item.transform.length !== 6 || item.dir === 'ttb' || style.vertical) return null;
  if (![...viewport.transform, ...item.transform, item.width].every(Number.isFinite)) return null;
  const tx = multiply(viewport.transform, item.transform);
  const along = Math.hypot(tx[0], tx[1]), height = Math.hypot(tx[2], tx[3]);
  const width = Math.abs(item.width) * Math.hypot(viewport.transform[0], viewport.transform[1]);
  if (!along || !height || !width) return null;
  const ascent = Number.isFinite(style.ascent) && style.ascent > 0 && style.ascent <= 2 ? style.ascent : 0.9;
  const descent = Number.isFinite(style.descent) && style.descent <= 0 && style.descent >= -1 ? style.descent : -0.1;
  const points = [ascent, descent].flatMap(offset => [0, width].map(advance => [tx[4] + tx[0] / along * advance + tx[2] * offset, tx[5] + tx[1] / along * advance + tx[3] * offset]));
  return measuredBox(Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1])), viewport.width, viewport.height);
}

/** Preserve extraction order and the same body-line numbering used by formatPages. */
export function pdfTextLayout(items, viewport, styles = {}) {
  const lines = []; let current = [], baseline;
  const flush = () => {
    if (!current.length) return;
    current.sort((a, b) => a.x - b.x);
    let text = '', previous;
    for (const item of current) {
      const gap = previous ? item.x - (previous.x + previous.width) : 0;
      const threshold = Math.max(1.5, Math.min(item.height, previous?.height || item.height) * 0.15);
      const space = text && !/\s$/.test(text) && !/^\s/.test(item.str) && gap > threshold;
      text += `${space ? ' ' : ''}${item.str}`; previous = item;
    }
    const tokens = current.filter(item => item.str.trim());
    const fullyLocated = tokens.length > 0 && tokens.length <= LOCATION_LIMITS.boxesPerLine && tokens.every(item => item.box);
    if (text.trim()) lines.push({ text: text.trimEnd(), boxes: fullyLocated ? tokens.map(item => item.box) : [] });
    current = []; baseline = undefined;
  };
  for (const raw of Array.isArray(items) ? items : []) {
    if (!raw || typeof raw.str !== 'string') continue;
    const height = Math.abs(Number(raw.height) || Number(raw.transform?.[3]) || 10), y = Number(raw.transform?.[5]);
    if (current.length && Number.isFinite(y) && Number.isFinite(baseline) && Math.abs(y - baseline) > Math.max(2, height * 0.4)) flush();
    if (raw.str) current.push({ str: raw.str.replace(/\u0000/g, ''), x: Number(raw.transform?.[4]) || 0, width: Number(raw.width) || raw.str.length * height * 0.5, height, box: pdfItemBox(raw, viewport, styles?.[raw.fontName]) });
    if (Number.isFinite(y)) baseline = y;
    if (raw.hasEOL) flush();
  }
  flush();
  if (lines.length) lines[0].text = lines[0].text.trimStart();
  const text = lines.map(line => line.text).join('\n').trim();
  const located = lines.slice(0, LOCATION_LIMITS.lines).map((line, index) => ({ line: index + 1, ...line })).filter(line => line.boxes.length);
  return { text, location: { version: LOCATION_VERSION, kind: located.length ? 'pdf-text' : 'page-only', width: Number(viewport?.width) || 0, height: Number(viewport?.height) || 0, lines: located } };
}

/** Tesseract v7 blocks -> paragraphs -> real line bbox, matched back to its exact text output. */
export function ocrTextLayout(data, width, height) {
  const text = String(data?.text || '').replace(/\r\n?/g, '\n').trim(), body = text.split('\n');
  const lines = []; let cursor = 0;
  if (Math.abs(Number(data?.rotateRadians) || 0) < 0.001) {
    for (const block of Array.isArray(data?.blocks) ? data.blocks : []) for (const paragraph of Array.isArray(block?.paragraphs) ? block.paragraphs : []) for (const line of Array.isArray(paragraph?.lines) ? paragraph.lines : []) {
      const value = String(line?.text || '').trim(); if (!value) continue;
      let index = cursor; while (index < body.length && body[index].trim() !== value) index++;
      if (index === body.length) continue;
      cursor = index + 1;
      const box = line.bbox && measuredBox(line.bbox.x0, line.bbox.y0, line.bbox.x1, line.bbox.y1, width, height);
      // A line bbox is the measured unit. If word geometry is supplied, reject partial
      // or excessive token data instead of presenting a complete-looking line highlight.
      const words = Array.isArray(line.words) ? line.words.filter(word => String(word?.text || '').trim()) : [];
      const wordsLocated = line.words === undefined || Array.isArray(line.words) && words.length <= LOCATION_LIMITS.boxesPerLine && words.every(word => word.bbox && measuredBox(word.bbox.x0, word.bbox.y0, word.bbox.x1, word.bbox.y1, width, height));
      if (box && wordsLocated && lines.length < LOCATION_LIMITS.lines) lines.push({ line: index + 1, text: body[index], boxes: [box] });
    }
  }
  return { text, location: { version: LOCATION_VERSION, kind: lines.length ? 'ocr-lines' : 'page-only', width, height, lines } };
}

/** Resolve an evidence line only if page text, current source text and measured metadata still agree. */
export function sourceLocation(material, evidence = {}, currentText = material?.text || '') {
  const line = Number.isInteger(Number(evidence.line)) && Number(evidence.line) > 0 ? Number(evidence.line) : 1;
  const fallback = { page: 1, line, boxes: [], kind: 'text', reason: '此来源为文本，没有原图坐标。' };
  if (!material || material.kind === 'text') return fallback;
  if (material.edited) return { ...fallback, reason: '识别文字已人工校正，原图定位已失效；原件仅供对照。' };
  const pages = Array.isArray(material.pages) ? material.pages : [];
  const page = pages.find(item => Number.isInteger(item.pageLineStart) && line >= item.pageLineStart && line < item.pageLineStart + String(item.text || '').split('\n').length);
  if (!page) return { ...fallback, kind: 'page-only', reason: '此行没有可靠页码映射；可手动翻页对照原件。' };
  const localLine = line - page.pageLineStart + 1;
  const result = { ...fallback, page: Number(page.page) || 1, pageLine: localLine, kind: 'page-only', reason: '仅有页级定位，未提供可验证的原图行框。' };
  const pageText = String(page.text || '').split('\n')[localLine - 1], actual = String(currentText).replace(/\r\n?/g, '\n').split('\n')[line - 1];
  if (typeof actual !== 'string' || pageText !== actual || evidence.quote && !actual.includes(String(evidence.quote).trim())) return { ...result, reason: '当前文字与保存的定位依据不一致，未显示原图高亮。' };
  const location = page.location;
  if (!location || location.version !== LOCATION_VERSION || !['pdf-text', 'ocr-lines'].includes(location.kind) || !Number.isFinite(location.width) || !Number.isFinite(location.height) || location.width <= 0 || location.height <= 0 || !Array.isArray(location.lines) || location.lines.length > LOCATION_LIMITS.lines) return result;
  const measured = location.lines.find(item => item?.line === localLine && item.text === actual);
  if (!measured || !Array.isArray(measured.boxes) || !measured.boxes.length || measured.boxes.length > LOCATION_LIMITS.boxesPerLine) return result;
  const boxes = measured.boxes.map(validSourceBox);
  if (boxes.some(box => !box)) return { ...result, reason: '保存的定位框损坏，已安全退回页级对照。' };
  return { ...result, kind: location.kind, boxes, width: location.width, height: location.height, reason: location.kind === 'pdf-text' ? '高亮来自PDF文字坐标；框表示对应文字范围。' : '高亮来自浏览器OCR实测行框；请核对识别文字。' };
}

const clearCanvas = canvas => { if (canvas) { canvas.width = 0; canvas.height = 0; } };

/** One active render owns its canvas and object URL; late renders can never replace a newer page. */
export function createPreviewSession({ render, createURL = (blob) => URL.createObjectURL(blob), revokeURL = (url) => URL.revokeObjectURL(url) }) {
  let generation = 0, controller, canvas, url;
  const dispose = () => {
    generation++; controller?.abort(); controller = null;
    clearCanvas(canvas); canvas = null;
    if (url) revokeURL(url); url = null;
  };
  return {
    dispose,
    async show(blob, options = {}) {
      dispose(); const run = generation; controller = new AbortController();
      try {
        const result = await render(blob, { ...options, signal: controller.signal });
        if (run !== generation) { clearCanvas(result?.canvas); return null; }
        canvas = result.canvas;
        url = createURL(blob, result.mime);
        return { ...result, originalURL: url };
      } catch (error) { if (run !== generation) return null; dispose(); throw error; }
    },
  };
}
