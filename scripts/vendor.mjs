import { mkdir, copyFile, cp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const vendor = path.join(root, 'dist/vendor');
const modules = path.join(root, 'node_modules');
await mkdir(path.join(vendor, 'pdfjs'), { recursive: true });
for (const [source, target] of [['pdf.min.mjs', 'pdf.mjs'], ['pdf.worker.min.mjs', 'pdf.worker.mjs']]) {
  await copyFile(path.join(modules, 'pdfjs-dist/build', source), path.join(vendor, 'pdfjs', target));
}
for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(path.join(modules, 'pdfjs-dist', directory), path.join(vendor, 'pdfjs', directory), { recursive: true });
}
await mkdir(path.join(vendor, 'tesseract'), { recursive: true });
for (const filename of ['tesseract.min.js', 'worker.min.js', 'tesseract.min.js.LICENSE.txt', 'worker.min.js.LICENSE.txt']) {
  await copyFile(path.join(modules, 'tesseract.js/dist', filename), path.join(vendor, 'tesseract', filename));
}
await mkdir(path.join(vendor, 'tesseract-core'), { recursive: true });
for (const filename of await readdir(path.join(modules, 'tesseract.js-core'))) {
  if (filename.startsWith('tesseract-core') && /\.(js|wasm)$/.test(filename) || filename === 'LICENSE') {
    await copyFile(path.join(modules, 'tesseract.js-core', filename), path.join(vendor, 'tesseract-core', filename));
  }
}
await mkdir(path.join(vendor, 'tessdata'), { recursive: true });
for (const language of ['chi_sim', 'eng']) {
  await copyFile(path.join(modules, '@tesseract.js-data', language, '4.0.0_best_int', `${language}.traineddata.gz`), path.join(vendor, 'tessdata', `${language}.traineddata.gz`));
}
await copyFile(path.join(modules, 'pdfjs-dist/LICENSE'), path.join(vendor, 'pdfjs/LICENSE'));
const versions = {};
for (const name of ['pdfjs-dist', 'tesseract.js', 'tesseract.js-core', '@tesseract.js-data/chi_sim', '@tesseract.js-data/eng']) versions[name] = JSON.parse(await readFile(path.join(modules, name, 'package.json'), 'utf8')).version;
await writeFile(path.join(vendor, 'versions.json'), JSON.stringify(versions, null, 2) + '\n');
console.log('PDF and Chinese/English OCR assets prepared locally.');
