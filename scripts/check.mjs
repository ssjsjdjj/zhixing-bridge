import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
for (const directory of ['dist', 'lib', 'worker', 'scripts', 'tests']) {
  for (const name of await readdir(new URL(`../${directory}/`, import.meta.url))) {
    if (!name.endsWith('.mjs')) continue;
    const file = fileURLToPath(new URL(`../${directory}/${name}`, import.meta.url));
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) { process.stderr.write(result.stderr || result.error?.message || 'Syntax check failed.'); process.exit(1); }
  }
}
console.log('All application, API, worker, script and test modules passed syntax checks.');
