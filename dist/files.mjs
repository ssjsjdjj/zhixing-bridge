/** Browser-only file parsing and real OCR. All libraries and language data are same-origin. */
import { pdfTextLayout, ocrTextLayout } from './source-preview.mjs';
export const FILE_LIMITS = Object.freeze({ bytes: 15 * 1024 * 1024, pages: 15, renderEdge: 2000, renderPixels: 6_000_000, sourcePixels: 50_000_000, sourceEdge: 16384, textCharacters: 150000 });
const asset = (path) => new URL(`./vendor/${path}`, import.meta.url).href;
const textExtensions = new Set(['txt', 'md', 'json', 'csv']);
const binaryExtensions = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp']);
let pdfLibraryPromise;
let tesseractScriptPromise;
let localWorker;
let localWorkerPromise;
let workerGeneration = 0;
let localQueue = Promise.resolve();
let progressListener;

const abortError = () => new DOMException('识别已取消。', 'AbortError');
const checkAbort = (signal) => { if (signal?.aborted) throw abortError(); };
const messageOf = (error) => error?.name === 'AbortError' ? '识别已取消。' : String(error?.message || '识别失败。');
const progress = (callback, stage, message, value, extra = {}) => { try { callback({ stage, message, progress: value, ...extra }); } catch { /* A UI progress callback cannot invalidate a recognized document. */ } };

/** Verify bytes, rather than trusting a filename or a browser-provided MIME type. */
export function validateFileSignature(input, expected = '') {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const begins = (values, at = 0) => values.every((value, i) => bytes[at + i] === value);
  let detected;
  if (begins([0x25, 0x50, 0x44, 0x46, 0x2d])) detected = { kind: 'pdf', mime: 'application/pdf', extension: 'pdf' };
  else if (begins([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) detected = { kind: 'image', mime: 'image/png', extension: 'png' };
  else if (begins([0xff, 0xd8, 0xff])) detected = { kind: 'image', mime: 'image/jpeg', extension: 'jpg' };
  else if (begins([0x52, 0x49, 0x46, 0x46]) && begins([0x57, 0x45, 0x42, 0x50], 8)) detected = { kind: 'image', mime: 'image/webp', extension: 'webp' };
  else throw new Error('文件内容与支持的 PDF、PNG、JPEG、WEBP 格式不符。SVG、GIF 和改名文件不受支持。');
  const normalized = String(expected).toLowerCase().replace(/^\./, '').replace('jpeg', 'jpg');
  const aliases = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpg', webp: 'image/webp', 'image/jpeg': 'image/jpg' };
  if (normalized && !['pdf', 'image', detected.extension, detected.mime, detected.mime.replace('jpeg', 'jpg')].includes(normalized) && aliases[normalized] !== detected.mime.replace('jpeg', 'jpg')) {
    throw new Error('文件扩展名与实际内容不一致，请上传原始格式的文件。');
  }
  if (normalized === 'pdf' && detected.kind !== 'pdf' || normalized === 'image' && detected.kind !== 'image') throw new Error('文件类型与实际内容不一致。');
  return detected;
}

/** Preserve real PDF text baselines and insert spaces only at visible word gaps. */
export function joinPdfText(items) {
  return pdfTextLayout(items).text;
}

export function hasReadableText(text) {
  const value = String(text || '').trim();
  if (/^(?:抱歉|对不起|很遗憾|sorry\b|i(?:'m| am) sorry\b|i (?:cannot|can't|am unable)\b)/i.test(value) && /识别|读取|辨认|提供|无法|unable|cannot|can't|image|picture/i.test(value)) return false;
  return value.replace(/\[(?:无法辨认|不可辨认|空白页|无文字|unreadable|illegible)[^\]]*\]/gi, '').replace(/第\s*\d+\s*页/g, '').match(/[\p{L}\p{N}]/gu)?.length >= 2;
}

/** Each page carries the 1-based first body line in the combined source text. */
export function formatPages(input) {
  let line = 1;
  const chunks = [], pages = [];
  for (const [index, raw] of input.entries()) {
    const page = Number(raw.page) || index + 1;
    const body = String(raw.text || '').replace(/\r\n?/g, '\n').trim();
    const prefix = `[第 ${page} 页]\n`;
    pages.push({ ...raw, page, text: body, warnings: Array.isArray(raw.warnings) ? raw.warnings : [], pageLineStart: line + 1 });
    chunks.push(`${prefix}${body}`);
    line += body.split('\n').length + 2;
  }
  return { text: chunks.join('\n\n'), pages };
}

function ensureSourceDimensions(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) throw new Error('图片尺寸无效。');
  if (width > FILE_LIMITS.sourceEdge || height > FILE_LIMITS.sourceEdge || width * height > FILE_LIMITS.sourcePixels) throw new Error('图片尺寸过大，请缩小到 16384 像素以内且总像素不超过 5000 万。');
}

/** Header/container preflight, not a replacement for the codec's compressed-stream validation.
 * https://developers.google.com/speed/webp/docs/riff_container
 * https://developers.google.com/speed/webp/docs/webp_lossless_bitstream_specification
 * https://www.rfc-editor.org/rfc/rfc6386#section-9.1
 */
export function readWebPDimensions(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const malformed = () => { throw new Error('WebP 容器或图像头损坏、截断或格式无效，请重新导出。'); };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fourCC = at => String.fromCharCode(...bytes.subarray(at, at + 4));
  const uint24 = at => bytes[at] + bytes[at + 1] * 256 + bytes[at + 2] * 65536;
  if (bytes.length < 20 || fourCC(0) !== 'RIFF' || fourCC(8) !== 'WEBP' || view.getUint32(4, true) + 8 !== bytes.length || bytes.length % 2) malformed();
  const chunks = (start, end) => {
    const result = [];
    for (let at = start; at < end;) {
      if (at + 8 > end) malformed();
      const size = view.getUint32(at + 4, true), data = at + 8, next = data + size + (size & 1);
      if (next > end || size & 1 && bytes[data + size] !== 0) malformed();
      result.push({ type: fourCC(at), size, data }); at = next;
    }
    return result;
  };
  const codecSize = chunk => {
    const { type, size, data } = chunk; let width, height;
    if (type === 'VP8 ') {
      if (size < 10 || bytes[data] & 1 || (bytes[data] >> 1 & 7) > 3 || bytes[data + 3] !== 0x9d || bytes[data + 4] !== 0x01 || bytes[data + 5] !== 0x2a) malformed();
      const firstPartition = (bytes[data] | bytes[data + 1] << 8 | bytes[data + 2] << 16) >>> 5;
      if (firstPartition > size - 10) malformed();
      width = view.getUint16(data + 6, true) & 0x3fff; height = view.getUint16(data + 8, true) & 0x3fff;
    } else if (type === 'VP8L') {
      if (size < 5 || bytes[data] !== 0x2f) malformed();
      const bits = view.getUint32(data + 1, true); if (bits >>> 29) malformed();
      width = (bits & 0x3fff) + 1; height = (bits >>> 14 & 0x3fff) + 1;
    } else malformed();
    if (!width || !height) malformed();
    return { width, height };
  };
  const imageSize = list => {
    const images = list.filter(chunk => ['VP8 ', 'VP8L'].includes(chunk.type));
    const alpha = list.filter(chunk => chunk.type === 'ALPH');
    if (images.length !== 1 || alpha.length > 1 || alpha.length && (images[0].type !== 'VP8 ' || !alpha[0].size || list.indexOf(alpha[0]) > list.indexOf(images[0]))) malformed();
    return codecSize(images[0]);
  };
  const list = chunks(12, bytes.length), header = list[0]; if (!header) malformed();
  if (header.type !== 'VP8X') {
    if (!['VP8 ', 'VP8L'].includes(header.type) || list.some(chunk => ['VP8X', 'ANIM', 'ANMF', 'ALPH'].includes(chunk.type))) malformed();
    return { ...imageSize(list), format: header.type, animated: false };
  }
  if (header.size < 10 || list.filter(chunk => chunk.type === 'VP8X').length !== 1) malformed();
  const flags = bytes[header.data];
  if (flags & 0xc1 || bytes[header.data + 1] || bytes[header.data + 2] || bytes[header.data + 3]) malformed();
  const width = uint24(header.data + 4) + 1, height = uint24(header.data + 7) + 1;
  if (width * height > 0xffffffff) malformed();
  const animated = !!(flags & 2), animation = list.filter(chunk => chunk.type === 'ANIM'), frames = list.filter(chunk => chunk.type === 'ANMF');
  if (!animated) {
    if (animation.length || frames.length) malformed();
    const size = imageSize(list); if (size.width !== width || size.height !== height) malformed();
  } else {
    if (animation.length !== 1 || animation[0].size !== 6 || !frames.length || list.some(chunk => ['VP8 ', 'VP8L', 'ALPH'].includes(chunk.type)) || list.indexOf(animation[0]) > list.indexOf(frames[0])) malformed();
    for (const frame of frames) {
      if (frame.size < 16 || bytes[frame.data + 15] & 0xfc) malformed();
      const frameWidth = uint24(frame.data + 6) + 1, frameHeight = uint24(frame.data + 9) + 1;
      if (uint24(frame.data) * 2 + frameWidth > width || uint24(frame.data + 3) * 2 + frameHeight > height) malformed();
      const nested = chunks(frame.data + 16, frame.data + frame.size);
      if (nested.some(chunk => ['VP8X', 'ANIM', 'ANMF'].includes(chunk.type))) malformed();
      const size = imageSize(nested); if (size.width !== frameWidth || size.height !== frameHeight) malformed();
    }
  }
  return { width, height, format: 'VP8X', animated };
}

function checkRasterHeader(bytes, mime) {
  if (mime === 'image/webp') {
    const { width, height } = readWebPDimensions(bytes); ensureSourceDimensions(width, height);
  }
  if (mime === 'image/png' && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    ensureSourceDimensions(view.getUint32(16), view.getUint32(20));
  }
  if (mime === 'image/jpeg') {
    let at = 2;
    while (at + 8 < bytes.length) {
      if (bytes[at++] !== 0xff) continue;
      while (bytes[at] === 0xff) at++;
      const marker = bytes[at++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      const size = (bytes[at] << 8) | bytes[at + 1];
      if (size < 2 || at + size > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        ensureSourceDimensions((bytes[at + 5] << 8) | bytes[at + 6], (bytes[at + 3] << 8) | bytes[at + 4]); break;
      }
      at += size;
    }
  }
}

async function pdfLibrary() {
  pdfLibraryPromise ??= import(asset('pdfjs/pdf.mjs')).then((library) => {
    library.GlobalWorkerOptions.workerSrc = asset('pdfjs/pdf.worker.mjs');
    return library;
  }).catch(() => { pdfLibraryPromise = undefined; throw new Error('PDF 解析组件加载失败，请检查本地资源或重新部署。'); });
  return pdfLibraryPromise;
}

async function loadTesseract() {
  if (globalThis.Tesseract?.createWorker) return globalThis.Tesseract;
  tesseractScriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => { script.remove(); reject(new Error('本地 OCR 组件加载超时，请检查资源后重试。')); }, 20000);
    script.src = asset('tesseract/tesseract.min.js');
    script.onload = () => { clearTimeout(timer); globalThis.Tesseract?.createWorker ? resolve(globalThis.Tesseract) : reject(new Error('OCR 组件未正确加载。')); };
    script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('本地 OCR 组件加载失败。')); };
    document.head.append(script);
  }).catch((error) => { tesseractScriptPromise = undefined; throw error; });
  return tesseractScriptPromise;
}

async function ensureLocalWorker(onProgress) {
  progressListener = onProgress;
  if (localWorkerPromise) return localWorkerPromise;
  const generation = workerGeneration;
  localWorkerPromise = loadTesseract().then((Tesseract) => Tesseract.createWorker('chi_sim+eng', 1, {
    workerPath: asset('tesseract/worker.min.js'), corePath: asset('tesseract-core/'), langPath: asset('tessdata/'), workerBlobURL: false,
    logger: (event) => {
      const status = String(event.status || '');
      const label = status.includes('recognizing') ? '正在识别中英文文字' : status.includes('language') ? '正在载入中英文识别模型' : '正在初始化本地 OCR';
      progress(progressListener || (() => {}), 'ocr', label, Math.min(1, Math.max(0, Number(event.progress) || 0)));
    },
    errorHandler: () => { /* Errors are returned by the job promise; do not expose vendor internals in UI. */ },
  })).then((worker) => {
    if (generation !== workerGeneration) { void worker.terminate(); throw abortError(); }
    localWorker = worker; return worker;
  }).catch((error) => {
    if (generation === workerGeneration) { localWorker = undefined; localWorkerPromise = undefined; }
    if (error?.name === 'AbortError') throw error;
    throw new Error(`本地 OCR 初始化失败：${messageOf(error)}`);
  });
  return localWorkerPromise;
}

function withOcrDeadline(promise, timeoutMessage, signal) {
  checkAbort(signal);
  let timer, cancel;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => { void shutdownRecognition(); reject(new Error(timeoutMessage)); }, 90000); });
  const cancellation = signal ? new Promise((_, reject) => { cancel = () => { void shutdownRecognition(); reject(abortError()); }; signal.addEventListener('abort', cancel, { once: true }); }) : new Promise(() => {});
  return Promise.race([promise, deadline, cancellation]).finally(() => { clearTimeout(timer); if (cancel) signal.removeEventListener('abort', cancel); });
}

async function localOcr(canvas, options) {
  const job = localQueue.catch(() => {}).then(async () => {
    checkAbort(options.signal);
    const worker = await withOcrDeadline(ensureLocalWorker(options.onProgress), '本地 OCR 初始化超过 90 秒，请检查模型资源后重试。', options.signal);
    checkAbort(options.signal);
    try {
      // Tesseract v7 defaults to text only; measured line boxes require explicit blocks output.
      const result = await withOcrDeadline(worker.recognize(canvas, {}, { text: true, blocks: true }), '本页 OCR 识别超过 90 秒，请裁切或缩小图片后重试。', options.signal);
      checkAbort(options.signal);
      return { ...ocrTextLayout(result?.data, canvas.width, canvas.height), confidence: Number(result?.data?.confidence) || 0 };
    } catch (error) { checkAbort(options.signal); throw error; }
    finally { progressListener = undefined; }
  });
  localQueue = job.catch(() => {});
  return job;
}

async function visionOcr(canvas, page, options) {
  progress(options.onProgress, 'vision', `正在用${options.modelProvider === 'ollama' ? '本地千问' : '视觉模型'}识别第 ${page} 页`, 0, { page });
  const timeout = AbortSignal.timeout(200000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const response = await fetch('/api/ocr', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ name: options.name, pages: [{ page, imageDataUrl: canvas.toDataURL('image/jpeg', 0.92) }] }),
  });
  let result;
  try { result = await response.json(); } catch { throw new Error('视觉服务未返回有效结果。'); }
  if (!response.ok) throw new Error(String(result.error || '视觉服务识别失败。'));
  const output = result.pages?.find((item) => Number(item.page) === page) || result.pages?.[0];
  if (!output || typeof output.text !== 'string' || !hasReadableText(output.text)) throw new Error('视觉模型没有识别到可读文字，请确认图片清晰。');
  return { text: output.text.trim(), method: 'vision', warnings: Array.isArray(output.warnings) ? output.warnings.map(String) : [], model: result.model, provider: result.provider, location: { version: 1, kind: 'page-only', width: canvas.width, height: canvas.height, lines: [] } };
}

async function recognizeCanvas(canvas, page, options) {
  const warnings = [];
  if (options.ocrMode !== 'local' && options.apiAvailable && options.visionAvailable) {
    try { return await visionOcr(canvas, page, options); }
    catch (error) {
      checkAbort(options.signal);
      if (options.ocrMode === 'vision') throw error;
      warnings.push(`视觉模型识别未成功，已回退本地 OCR：${messageOf(error)}`);
      progress(options.onProgress, 'fallback', warnings[0], 0, { page });
    }
  } else if (options.ocrMode === 'vision') throw new Error('尚未连接可用的视觉模型，请先配置模型或改用本地 OCR。');
  const result = await localOcr(canvas, options);
  if (!hasReadableText(result.text)) throw new Error(`第 ${page} 页未识别到可读文字，请上传清晰图片或可复制文字的 PDF。`);
  if (result.confidence < 65) warnings.push(`第 ${page} 页本地 OCR 置信度较低，请对照原图检查。`);
  return { text: result.text, method: 'ocr', warnings, confidence: result.confidence, location: result.location };
}

async function imageCanvas(bytes, mime) {
  checkRasterHeader(bytes, mime);
  const blob = new Blob([bytes], { type: mime });
  let image, cleanup = () => {};
  if (typeof createImageBitmap === 'function') {
    image = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    cleanup = () => image.close();
  } else {
    const url = URL.createObjectURL(blob);
    try { image = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('图片解码失败，请重新导出为 PNG 或 JPEG。')); img.src = url; }); }
    catch (error) { URL.revokeObjectURL(url); throw error; }
    cleanup = () => URL.revokeObjectURL(url);
  }
  try {
    const width = image.width, height = image.height; ensureSourceDimensions(width, height);
    const scale = Math.min(1, FILE_LIMITS.renderEdge / Math.max(width, height), Math.sqrt(FILE_LIMITS.renderPixels / (width * height)));
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('当前浏览器无法创建图片识别画布。');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { cleanup(); }
}

async function recognizePdf(bytes, options) {
  const library = await pdfLibrary(); checkAbort(options.signal);
  let task, pdf;
  const pages = [], warnings = [];
  const cancel = () => { void task?.destroy(); };
  options.signal?.addEventListener('abort', cancel, { once: true });
  try {
    progress(options.onProgress, 'pdf', '正在读取 PDF 结构', 0);
    task = library.getDocument({ data: bytes, cMapUrl: asset('pdfjs/cmaps/'), cMapPacked: true, standardFontDataUrl: asset('pdfjs/standard_fonts/'), wasmUrl: asset('pdfjs/wasm/'), isEvalSupported: false, useSystemFonts: true });
    task.onPassword = (_updatePassword, reason) => { void reason; void task.destroy(); };
    pdf = await task.promise;
    if (pdf.numPages > FILE_LIMITS.pages) throw new Error(`PDF 共 ${pdf.numPages} 页，当前最多支持 ${FILE_LIMITS.pages} 页，请拆分后上传。`);
    for (let number = 1; number <= pdf.numPages; number++) {
      checkAbort(options.signal);
      progress(options.onProgress, 'pdf', `正在读取第 ${number} / ${pdf.numPages} 页`, (number - 1) / pdf.numPages, { page: number, totalPages: pdf.numPages });
      const page = await pdf.getPage(number);
      let canvas;
      try {
        const content = await page.getTextContent();
        const layout = pdfTextLayout(content.items, page.getViewport({ scale: 1 }), content.styles);
        const extracted = layout.text;
        // Scanned pages can have an embedded page-number/watermark text layer.
        const length = extracted.replace(/\s/g, '').length;
        let imageWithSparseText = false;
        if (length < 80) {
          const operations = await page.getOperatorList();
          const imageOperations = new Set(['paintImageXObject', 'paintInlineImageXObject', 'paintImageXObjectRepeat', 'paintImageMaskXObject'].map((key) => library.OPS[key]).filter((value) => Number.isFinite(value)));
          imageWithSparseText = operations.fnArray.some((operation) => imageOperations.has(operation));
        }
        if (hasReadableText(extracted) && length >= 8 && !imageWithSparseText) pages.push({ page: number, ...layout, method: 'text', warnings: [] });
        else {
          const basic = page.getViewport({ scale: 1 });
          if (!Number.isFinite(basic.width) || !Number.isFinite(basic.height) || basic.width <= 0 || basic.height <= 0) throw new Error('PDF 页面尺寸无效。');
          const scale = Math.min(2.5, FILE_LIMITS.renderEdge / Math.max(basic.width, basic.height), Math.sqrt(FILE_LIMITS.renderPixels / (basic.width * basic.height)));
          const viewport = page.getViewport({ scale }); canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.ceil(viewport.width)); canvas.height = Math.max(1, Math.ceil(viewport.height));
          const context = canvas.getContext('2d', { willReadFrequently: true }); if (!context) throw new Error('当前浏览器无法渲染 PDF 页面。');
          await page.render({ canvasContext: context, viewport, background: '#ffffff' }).promise;
          const result = await recognizeCanvas(canvas, number, options);
          pages.push({ page: number, ...result }); warnings.push(...result.warnings);
        }
      } catch (error) { checkAbort(options.signal); throw new Error(`PDF 第 ${number} 页识别失败，未导入不完整材料。${messageOf(error)}`); }
      finally { if (canvas) { canvas.width = 0; canvas.height = 0; } page.cleanup(); }
    }
    return { ...formatPages(pages), warnings, pageCount: pdf.numPages, incomplete: false };
  } catch (error) {
    checkAbort(options.signal);
    if (error?.name === 'PasswordException' || /password|Password|加密/.test(messageOf(error)) || !pdf && /destroyed|Worker was destroyed/.test(messageOf(error))) throw new Error('此 PDF 需要密码或受到加密保护，请先另存为无密码 PDF 后上传。');
    if (error?.name === 'InvalidPDFException' || /Invalid PDF/.test(messageOf(error))) throw new Error('PDF 文件损坏或格式无效，请重新导出后上传。');
    throw error;
  } finally { options.signal?.removeEventListener('abort', cancel); await releasePdfResources(task); }
}

/** PDF.js 6 exposes destroy on PDFDocumentLoadingTask, not PDFDocumentProxy. */
export async function releasePdfResources(loadingTask) {
  if (!loadingTask || loadingTask.destroyed || typeof loadingTask.destroy !== 'function') return;
  try { await loadingTask.destroy(); } catch { /* Cleanup must not hide a valid result or the original parsing error. */ }
}

/** Render a fresh bounded canvas from the retained original; no page screenshot is stored. */
export async function renderOriginalPage(file, { page: requestedPage = 1, signal } = {}) {
  if (!file || typeof file.arrayBuffer !== 'function' || !file.size || file.size > FILE_LIMITS.bytes) throw new Error('原件不可读取或超过15 MB，已保留文字供核对。');
  checkAbort(signal);
  const bytes = new Uint8Array(await file.arrayBuffer()); checkAbort(signal);
  if (bytes.byteLength > FILE_LIMITS.bytes) throw new Error('原件超过15 MB，无法预览。');
  const signature = validateFileSignature(bytes);
  if (signature.kind === 'image') {
    const canvas = await imageCanvas(bytes, signature.mime);
    if (signal?.aborted) { canvas.width = 0; canvas.height = 0; throw abortError(); }
    return { canvas, pageCount: 1, page: 1, mime: signature.mime };
  }
  const library = await pdfLibrary(); checkAbort(signal);
  let task, pdf, pdfPage, canvas, renderTask;
  const cancel = () => { renderTask?.cancel(); void releasePdfResources(task); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    task = library.getDocument({ data: bytes, cMapUrl: asset('pdfjs/cmaps/'), cMapPacked: true, standardFontDataUrl: asset('pdfjs/standard_fonts/'), wasmUrl: asset('pdfjs/wasm/'), isEvalSupported: false, useSystemFonts: true });
    task.onPassword = () => { void releasePdfResources(task); };
    pdf = await task.promise; checkAbort(signal);
    if (pdf.numPages > FILE_LIMITS.pages) throw new Error(`原件超过${FILE_LIMITS.pages}页，请拆分后重新上传。`);
    const number = Number.isInteger(Number(requestedPage)) ? Math.min(pdf.numPages, Math.max(1, Number(requestedPage))) : 1;
    pdfPage = await pdf.getPage(number); checkAbort(signal);
    const basic = pdfPage.getViewport({ scale: 1 });
    if (![basic.width, basic.height].every(Number.isFinite) || basic.width <= 0 || basic.height <= 0) throw new Error('PDF页面尺寸无效。');
    const scale = Math.min(2.5, FILE_LIMITS.renderEdge / Math.max(basic.width, basic.height), Math.sqrt(FILE_LIMITS.renderPixels / (basic.width * basic.height)));
    const viewport = pdfPage.getViewport({ scale });
    canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.floor(viewport.width)); canvas.height = Math.max(1, Math.floor(viewport.height));
    const context = canvas.getContext('2d'); if (!context) throw new Error('浏览器无法创建原件预览。');
    renderTask = pdfPage.render({ canvasContext: context, viewport, background: '#ffffff' });
    await renderTask.promise; checkAbort(signal);
    return { canvas, pageCount: pdf.numPages, page: number, mime: signature.mime };
  } catch (error) {
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    checkAbort(signal);
    if (/password|destroyed/i.test(messageOf(error))) throw new Error('原件加密或无法打开；可继续核对识别文字。');
    throw error;
  } finally { signal?.removeEventListener('abort', cancel); pdfPage?.cleanup(); await releasePdfResources(task); }
}

export async function recognizeFile(file, { onProgress = () => {}, ocrMode = 'auto', signal, apiAvailable = false, visionAvailable = false, modelProvider = '' } = {}) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new TypeError('请提供可读取的文件。');
  if (!['auto', 'local', 'vision'].includes(ocrMode)) throw new Error('请选择自动、本地 OCR 或视觉模型识别。');
  if (file.size > FILE_LIMITS.bytes) throw new Error('单份文件不能超过 15 MB。');
  if (file.size === 0) throw new Error('文件为空，未添加。');
  checkAbort(signal);
  const name = String(file.name || '未命名材料'); const extension = name.split('.').pop().toLowerCase();
  if (!textExtensions.has(extension) && !binaryExtensions.has(extension)) throw new Error('支持 PDF、PNG、JPEG、WEBP、TXT、MD、JSON、CSV；请将其他格式另存后上传。');
  progress(onProgress, 'read', `正在读取 ${name}`, 0);
  const bytes = new Uint8Array(await file.arrayBuffer()); checkAbort(signal);
  if (bytes.byteLength > FILE_LIMITS.bytes) throw new Error('单份文件不能超过 15 MB。');
  const options = { name, onProgress, ocrMode, signal, apiAvailable, visionAvailable, modelProvider };
  let result, kind;
  if (textExtensions.has(extension)) {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { try { text = new TextDecoder('gb18030', { fatal: true }).decode(bytes); } catch { throw new Error('文本编码无法识别，请另存为 UTF-8。'); } }
    if (text.includes('\0')) throw new Error('该文件不是有效文本，请上传原始格式的文件。');
    if (!text.trim()) throw new Error('文件中没有可读取的文字。');
    kind = 'text'; result = { text, pages: [{ page: 1, text, method: 'text', warnings: [], pageLineStart: 1 }], warnings: [], pageCount: 1, incomplete: false };
  } else {
    const signature = validateFileSignature(bytes, extension); kind = signature.kind;
    if (kind === 'pdf') result = await recognizePdf(bytes, options);
    else {
      const canvas = await imageCanvas(bytes, signature.mime);
      try { checkAbort(signal); const page = { page: 1, ...await recognizeCanvas(canvas, 1, options) }; result = { ...formatPages([page]), warnings: page.warnings, pageCount: 1, incomplete: false }; }
      finally { canvas.width = 0; canvas.height = 0; }
    }
  }
  checkAbort(signal);
  if (result.text.length > FILE_LIMITS.textCharacters) throw new Error('识别文字超过 150000 字，请拆分材料后上传；系统未截断或导入不完整结果。');
  progress(onProgress, 'done', `${name} 识别完成`, 1, { totalPages: result.pageCount });
  return { name, ...result, kind, ocrUsed: result.pages.some((page) => page.method !== 'text') };
}

export async function shutdownRecognition() {
  workerGeneration++;
  const worker = localWorker;
  localWorker = undefined; localWorkerPromise = undefined; progressListener = undefined;
  if (worker) { try { await worker.terminate(); } catch { /* Termination after a failed or cancelled worker is best effort. */ } }
}
