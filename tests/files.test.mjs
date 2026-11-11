import test from 'node:test';
import assert from 'node:assert/strict';
import { readWebPDimensions, renderOriginalPage } from '../dist/files.mjs';

// Actual 3x2 WebP encodings: lossy, lossless, and extended lossy+alpha.
const fixtures = [
  ['VP8 ', 'UklGRjQAAABXRUJQVlA4ICgAAACQAQCdASoDAAIAAgA0JaACdLoAA5gA/vDo9+1KIKS1L/sWctgWIAAA'],
  ['VP8L', 'UklGRh4AAABXRUJQVlA4TBEAAAAvAkAAAAdQrXoUr/+BiOh/AAA='],
  ['VP8X', 'UklGRlYAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAgICAgICAAFZQOCAoAAAAkAEAnQEqAwACAAIANCWgAnS6AAOYAP7w6PftSiCktS/7FnLYFiAAAA=='],
].map(([format, base64]) => ({ format, bytes: new Uint8Array(Buffer.from(base64, 'base64')) }));

function chunk(type, payload) {
  const value = new Uint8Array(8 + payload.length + (payload.length & 1));
  value.set(Buffer.from(type), 0); new DataView(value.buffer).setUint32(4, payload.length, true); value.set(payload, 8); return value;
}
function container(parts) {
  const bytes = new Uint8Array(12 + parts.reduce((sum, value) => sum + value.length, 0));
  bytes.set(Buffer.from('RIFF'), 0); new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true); bytes.set(Buffer.from('WEBP'), 8);
  let at = 12; for (const part of parts) { bytes.set(part, at); at += part.length; } return bytes;
}
function vp8(width, height) {
  const payload = new Uint8Array(10); payload.set([0x10, 0, 0, 0x9d, 1, 0x2a]);
  const view = new DataView(payload.buffer); view.setUint16(6, width, true); view.setUint16(8, height, true); return chunk('VP8 ', payload);
}
function vp8l(width, height) {
  const payload = new Uint8Array(5); payload[0] = 0x2f;
  new DataView(payload.buffer).setUint32(1, (width - 1) | (height - 1) << 14, true); return chunk('VP8L', payload);
}
function vp8x(width, height, flags = 0) {
  const payload = new Uint8Array(10); payload[0] = flags;
  for (const [at, value] of [[4, width - 1], [7, height - 1]]) { payload[at] = value & 255; payload[at + 1] = value >> 8 & 255; payload[at + 2] = value >> 16 & 255; }
  return chunk('VP8X', payload);
}

test('WebP dimensions are read from actual VP8, VP8L and VP8X encoded headers', () => {
  for (const { format, bytes } of fixtures) assert.deepEqual(readWebPDimensions(bytes), { width: 3, height: 2, format, animated: false });
  const wrapped = new Uint8Array(fixtures[1].bytes.length + 8); wrapped.set(fixtures[1].bytes, 4);
  assert.equal(readWebPDimensions(wrapped.subarray(4, -4)).width, 3, 'typed-array byteOffset must be honored');
});

test('RIFF length, chunk boundaries, padding and codec header corruption are rejected', () => {
  const cases = [new Uint8Array(), fixtures[0].bytes.slice(0, -1), container([chunk('JUNK', new Uint8Array(1))]), container([vp8l(3, 2), vp8l(3, 2)])];
  const incorrectRiff = fixtures[0].bytes.slice(); new DataView(incorrectRiff.buffer).setUint32(4, incorrectRiff.length - 10, true); cases.push(incorrectRiff);
  const overflowingChunk = fixtures[0].bytes.slice(); new DataView(overflowingChunk.buffer).setUint32(16, 0xffffffff, true); cases.push(overflowingChunk);
  const padding = container([vp8l(3, 2)]); padding[padding.length - 1] = 1; cases.push(padding);
  const badVP8 = container([vp8(3, 2)]); badVP8[23] = 0; cases.push(badVP8);
  const badVersion = container([vp8l(3, 2)]); badVersion[24] |= 0xe0; cases.push(badVersion);
  cases.push(container([chunk('VP8L', new Uint8Array(4))]), container([chunk('VP8X', new Uint8Array(9))]));
  for (const bytes of cases) assert.throws(() => readWebPDimensions(bytes), /WebP.*损坏|WebP.*无效/);
});

test('extended dimensions cannot hide a larger codec image or omit its image stream', () => {
  assert.throws(() => readWebPDimensions(container([vp8x(3, 2), vp8(10000, 10000)])), /WebP.*无效/);
  assert.throws(() => readWebPDimensions(container([vp8x(3, 2)])), /WebP.*无效/);
  assert.throws(() => readWebPDimensions(container([vp8x(3, 2), vp8x(3, 2), vp8(3, 2)])), /WebP.*无效/);
});

test('animated extended containers verify bounded frame headers and nested image dimensions', () => {
  const animation = chunk('ANIM', new Uint8Array(6));
  const frame = new Uint8Array(16 + vp8l(3, 2).length); frame[6] = 2; frame[9] = 1; frame.set(vp8l(3, 2), 16);
  const valid = container([vp8x(3, 2, 2), animation, chunk('ANMF', frame)]);
  assert.deepEqual(readWebPDimensions(valid), { width: 3, height: 2, format: 'VP8X', animated: true });
  const outside = frame.slice(); outside[0] = 1;
  assert.throws(() => readWebPDimensions(container([vp8x(3, 2, 2), animation, chunk('ANMF', outside)])), /WebP.*无效/);
  const oversizedNested = frame.slice(); oversizedNested[16 + 8 + 1] = 0xff;
  assert.throws(() => readWebPDimensions(container([vp8x(3, 2, 2), animation, chunk('ANMF', oversizedNested)])), /WebP.*无效/);
});

test('tiny compressed-size containers declaring huge canvases are stopped before native decoding', async t => {
  const previous = globalThis.createImageBitmap; let decodes = 0;
  globalThis.createImageBitmap = async () => { decodes++; throw new Error('native decoder must not run'); };
  t.after(() => { if (previous === undefined) delete globalThis.createImageBitmap; else globalThis.createImageBitmap = previous; });
  const cases = [container([vp8(10000, 10000)]), container([vp8l(10000, 10000)]), container([vp8x(10000, 10000), vp8(10000, 10000)])];
  for (const bytes of cases) {
    assert.ok(bytes.length < 100);
    await assert.rejects(renderOriginalPage(new File([bytes], 'oversized.webp', { type: 'image/webp' })), /图片尺寸过大/);
  }
  await assert.rejects(renderOriginalPage(new File([fixtures[0].bytes.slice(0, -1)], 'broken.webp', { type: 'image/webp' })), /WebP.*损坏/);
  assert.equal(decodes, 0);
});
