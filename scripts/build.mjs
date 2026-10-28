import { mkdir, cp, copyFile, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import './vendor.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
// Only owned, fixed generated directories are replaced. Frontend source is retained.
for (const name of ['client', 'server']) {
  const target = path.resolve(dist, name);
  if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error('Build target escaped project.');
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
}
for (const entry of await readdir(dist, { withFileTypes: true })) {
  if (entry.isFile() && /\.(html|css|mjs|json|svg|png|jpg)$/.test(entry.name)) await copyFile(path.join(dist, entry.name), path.join(dist, 'client', entry.name));
}
await cp(path.join(dist, 'vendor'), path.join(dist, 'client/vendor'), { recursive: true });
await build({ absWorkingDir: root, entryPoints: ['./worker/index.mjs'], outfile: path.join(dist, 'server/index.js'), tsconfigRaw: {}, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, legalComments: 'eof' });
const manifest = JSON.parse(await readFile(path.join(root, '.openai/hosting.json'), 'utf8'));
if (manifest.static) throw new Error('Remove static declaration when switching to Worker deployment.');
await mkdir(path.join(dist, '.openai'), { recursive: true });
await writeFile(path.join(dist, '.openai/hosting.json'), JSON.stringify(manifest, null, 2) + '\n');
await writeFile(path.join(dist, 'server/wrangler.json'), JSON.stringify({ name: 'zhixing-bridge', main: 'index.js', compatibility_date: '2026-05-01', assets: { directory: '../client', binding: 'ASSETS', run_worker_first: ['/api/*'] } }, null, 2) + '\n');
const worker = await import(new URL('../dist/server/index.js', import.meta.url));
if (typeof worker.default?.fetch !== 'function') throw new Error('Worker has no fetch entry point.');
const response = await worker.default.fetch(new Request('https://test.example/api/health'), {});
if (!response.ok) throw new Error('Worker health check failed.');
console.log('Worker and local PDF/OCR assets built; API health check passed.');
