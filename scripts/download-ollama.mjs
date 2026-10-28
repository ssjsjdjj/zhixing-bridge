import { mkdir, stat, readFile, writeFile } from 'node:fs/promises';
import { createWriteStream, createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(root, '.runtime/downloads');
const release = 'v0.40.12';
const filename = 'ollama-windows-amd64.zip';
const origin = `https://github.com/ollama/ollama/releases/download/${release}`;
await mkdir(directory, { recursive: true });
const checksumResponse = await fetch(`${origin}/sha256sum.txt`);
if (!checksumResponse.ok) throw new Error('Cannot obtain official Ollama checksums.');
const checksumText = await checksumResponse.text();
const expected = checksumText.split(/\r?\n/).map(line => line.trim().split(/\s+/)).find(parts => parts.at(-1)?.replace(/^\*/, '').replace(/^\.\//, '') === filename)?.[0];
if (!/^[0-9a-f]{64}$/i.test(expected || '')) throw new Error('Official checksum is missing.');
const destination = path.join(directory, filename);
let existing = (await stat(destination).catch(() => null))?.size || 0;
let response = await fetch(`${origin}/${filename}`, { headers: existing ? { Range: `bytes=${existing}-` } : {} });
if (response.status === 416) { console.log('Existing archive is complete; verifying checksum.'); }
else {
  if (!response.ok) throw new Error(`Ollama download failed (${response.status}).`);
  if (response.status !== 206) existing = 0;
  const total = existing + Number(response.headers.get('content-length') || 0);
  let received = existing, last = 0;
  const meter = new Transform({ transform(chunk, encoding, callback) {
    received += chunk.length;
    if (Date.now() - last >= 5000) { last = Date.now(); console.log(`Ollama ${Math.round(received / 1048576)} / ${Math.round(total / 1048576)} MB (${total ? (100 * received / total).toFixed(1) : '?'}%)`); }
    callback(null, chunk);
  } });
  await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(destination, { flags: existing ? 'a' : 'w' }));
}
const hash = createHash('sha256');
for await (const chunk of createReadStream(destination)) hash.update(chunk);
if (hash.digest('hex') !== expected.toLowerCase()) throw new Error('Ollama archive checksum mismatch; do not run this download.');
await writeFile(path.join(directory, 'ollama-verified.json'), JSON.stringify({ release, archive: filename, sha256: expected, verifiedAt: new Date().toISOString() }, null, 2));
console.log(`Official ${release} archive verified (SHA-256).`);
