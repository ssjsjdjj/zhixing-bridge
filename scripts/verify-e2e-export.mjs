// Audit the synthetic PDF/image end-to-end fixture export using Node built-ins only.
// Usage: node scripts/verify-e2e-export.mjs <download.zip> [report.json] [copy.zip]
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));
const sourcePath = process.argv[2] && path.resolve(process.argv[2]);
if (!sourcePath) throw new Error('Usage: node scripts/verify-e2e-export.mjs <download.zip> [report.json] [copy.zip]');
const reportPath = path.resolve(process.argv[3] || path.join(root, '../../outputs/zhixing-bridge-v0.5-export-audit.json'));
const copyPath = path.resolve(process.argv[4] || path.join(root, '../../outputs/zhixing-bridge-v0.5-tested-package.zip'));
if (sourcePath === copyPath) throw new Error('Audit copy must differ from the input ZIP.');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const crc32 = bytes => {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let index = 0; index < 8; index++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
};

function zipEntries(bytes) {
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < Math.max(0, bytes.length - 65557)) throw new Error('ZIP end directory was not found.');
  if (bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) throw new Error('Multi-disk ZIP is unsupported.');
  const count = bytes.readUInt16LE(end + 10), directorySize = bytes.readUInt32LE(end + 12), directoryOffset = bytes.readUInt32LE(end + 16);
  if (count === 0xffff || directoryOffset === 0xffffffff || directorySize === 0xffffffff) throw new Error('ZIP64 is unsupported.');
  if (directoryOffset + directorySize > end) throw new Error('Invalid ZIP directory bounds.');
  const entries = new Map(); let cursor = directoryOffset;
  for (let index = 0; index < count; index++) {
    if (bytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Invalid ZIP central directory.');
    const flags = bytes.readUInt16LE(cursor + 8), method = bytes.readUInt16LE(cursor + 10), crc = bytes.readUInt32LE(cursor + 16);
    const compressedSize = bytes.readUInt32LE(cursor + 20), size = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28), extraLength = bytes.readUInt16LE(cursor + 30), commentLength = bytes.readUInt16LE(cursor + 32);
    const localOffset = bytes.readUInt32LE(cursor + 42), name = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (flags & 1 || ![0, 8].includes(method)) throw new Error(`Unsupported ZIP encoding: ${name}`);
    if (entries.has(name)) throw new Error(`Duplicate ZIP entry: ${name}`);
    if (bytes.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`Missing local ZIP header: ${name}`);
    const contentOffset = localOffset + 30 + bytes.readUInt16LE(localOffset + 26) + bytes.readUInt16LE(localOffset + 28);
    if (contentOffset + compressedSize > directoryOffset) throw new Error(`Invalid content bounds: ${name}`);
    const compressed = bytes.subarray(contentOffset, contentOffset + compressedSize);
    const content = method === 0 ? compressed : inflateRawSync(compressed, { maxOutputLength: 32 * 1024 * 1024 });
    if (content.length !== size || crc32(content) !== crc) throw new Error(`ZIP entry CRC or size mismatch: ${name}`);
    entries.set(name, content);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== directoryOffset + directorySize) throw new Error('ZIP directory length mismatch.');
  return entries;
}

const checks = [];
const check = (id, passed, detail) => checks.push({ id, passed: !!passed, detail });
const input = await fs.readFile(sourcePath);
const entries = zipEntries(input), names = [...entries.keys()];
check('zip-integrity', true, { entries: entries.size, allEntryCRC32Valid: true });
const originalNames = names.filter(name => name.startsWith('原始通知/') || name.startsWith('原始材料/'));
check('original-count', originalNames.length === 5, { expected: 5, actual: originalNames.length });

const originals = [
  ['报名通知_文字版.pdf', '原始通知/报名通知_文字版.pdf'],
  ['在读证明_图片.png', '原始材料/01_在读证明_图片.png'],
  ['在读证明_扫描版.pdf', '原始材料/02_在读证明_扫描版.pdf'],
  ['报名表.txt', '原始材料/03_报名表.txt'],
  ['项目说明书.txt', '原始材料/04_项目说明书.txt'],
];
for (const [fixture, entry] of originals) {
  const source = await fs.readFile(path.join(root, 'tmp/fixtures', fixture)), archived = entries.get(entry);
  check(`original-sha256:${fixture}`, !!archived && sha256(source) === sha256(archived), {
    fixture, entry, inputBytes: source.length, exportedBytes: archived?.length ?? null,
    inputSHA256: sha256(source), exportedSHA256: archived ? sha256(archived) : null,
  });
}

function jsonEntry(name) {
  try {
    if (!entries.has(name)) throw new Error('Missing ZIP entry');
    return JSON.parse(entries.get(name).toString('utf8'));
  } catch (error) { check(`json-readable:${name}`, false, error.message); return null; }
}
const draft = jsonEntry('报名草稿.json'), verification = jsonEntry('核验报告.json'), recognition = jsonEntry('识别记录/01_分页与来源.json');
check('draft-phone', draft?.fields?.phone === '13800000001', { expected: '13800000001', actual: draft?.fields?.phone ?? null });
check('draft-team-name', draft?.fields?.teamName === '完整流程体验队', { expected: '完整流程体验队', actual: draft?.fields?.teamName ?? null });
check('draft-manual-overrides', ['phone', 'teamName'].every(key => draft?.manualOverrides?.includes(key)), { expectedIncludes: ['phone', 'teamName'], actual: draft?.manualOverrides ?? null });
check('verification-passed', verification?.passed === true, { passed: verification?.passed ?? null, summary: verification?.summary ?? null });
const proofText = entries.get('识别文本/01_在读证明_图片.png.txt')?.toString('utf8') || '';
check('corrected-proof-text', proofText.includes('核对备注：已人工复核原图（测试）'), { expectedContains: '核对备注：已人工复核原图（测试）' });
check('corrected-provenance-edited', recognition?.edited === true, { actual: recognition?.edited ?? null });
check('corrected-provenance-pages-empty', Array.isArray(recognition?.pages) && recognition.pages.length === 0, { actual: recognition?.pages ?? null });
check('corrected-provenance-mapping-invalidated', /人工校正/.test(recognition?.sourceText || '') && /(?:映射|定位).*失效/.test(recognition?.sourceText || ''), { sourceText: recognition?.sourceText ?? null });
const notice = entries.get('通知识别文本.txt')?.toString('utf8') || '';
const pageMarkers = notice.match(/\[第\s*\d+\s*页\]/g) || [];
check('notice-both-pages', pageMarkers.length === 2 && /\[第\s*1\s*页\]/.test(notice) && /\[第\s*2\s*页\]/.test(notice) && notice.includes('补充说明（第二页）'), { pageMarkers, secondPageTextPresent: notice.includes('补充说明（第二页）') });
const excluded = names.filter(name => /重复证明|空白图片|通知原文（材料）/.test(name));
check('excluded-materials-absent', excluded.length === 0, { forbiddenMatches: excluded });

await fs.mkdir(path.dirname(copyPath), { recursive: true });
await fs.copyFile(sourcePath, copyPath);
const copied = await fs.readFile(copyPath);
check('audit-copy-identical', sha256(copied) === sha256(input), { destination: copyPath, sha256: sha256(copied) });
const report = {
  checkedAt: new Date().toISOString(), fixtureData: 'synthetic', sourceZIP: sourcePath,
  sourceZIPBytes: input.length, sourceZIPSHA256: sha256(input), copiedZIP: copyPath,
  entryCount: entries.size, originalCount: originalNames.length, entries: names,
  passed: checks.every(item => item.passed), checkCount: checks.length, checks,
};
await fs.mkdir(path.dirname(reportPath), { recursive: true });
await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
console.log(`Audit report: ${reportPath}`);
if (!report.passed) process.exitCode = 1;
