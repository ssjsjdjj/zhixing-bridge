import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { loadLocalConfig, loopbackOrigin, resolveLocalConfig } from '../scripts/local-config.mjs';

const projectRoot = resolve('synthetic-project');
const record = { projectRoot, baseURL: 'http://127.0.0.1:11437', model: 'test-text:4b', visionModel: 'test-vision:4b' };

async function temporaryProject(t) {
  const root = await mkdtemp(join(tmpdir(), 'zhixing-local-config-'));
  t.after(async () => {
    if (dirname(root) !== resolve(tmpdir()) || !basename(root).startsWith('zhixing-local-config-')) throw new Error('Unexpected temporary test directory.');
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

test('local configuration defaults use loopback ports and the bundled model', () => {
  const config = resolveLocalConfig({ projectRoot });
  assert.equal(config.baseURL, 'http://127.0.0.1:11434');
  assert.equal(config.appURL, 'http://127.0.0.1:4173');
  assert.equal(config.model, 'qwen3.5:4b');
  assert.equal(config.visionModel, config.model);
  assert.equal(config.baseSource, 'default');
});

test('explicit environment configuration wins over .env and a recorded runtime', () => {
  const config = resolveLocalConfig({ projectRoot, runtimeRecord: record,
    environment: { OLLAMA_BASE_URL: 'http://localhost:11438', OLLAMA_MODEL: 'environment:4b', ZHIXING_LOCAL_URL: 'http://[::1]:4181', PORT: 'invalid-ignored' },
    fileEnvironment: { OLLAMA_BASE_URL: 'http://127.0.0.1:11436', OLLAMA_MODEL: 'file:4b', PORT: '4180' },
  });
  assert.equal(config.baseURL, 'http://localhost:11438');
  assert.equal(config.baseSource, 'environment');
  assert.equal(config.model, 'environment:4b');
  assert.equal(config.appURL, 'http://[::1]:4181');
});

test('.env explicit service wins over a runtime record and supplies PORT and model', () => {
  const config = resolveLocalConfig({ projectRoot, runtimeRecord: record, fileEnvironment: { OLLAMA_BASE_URL: 'http://127.0.0.1:11435/', OLLAMA_MODEL: 'chosen:3b', PORT: '4182' } });
  assert.equal(config.baseURL, 'http://127.0.0.1:11435');
  assert.equal(config.baseSource, '.env');
  assert.equal(config.model, 'chosen:3b');
  assert.equal(config.appURL, 'http://127.0.0.1:4182');
});

test('same-project runtime supplies the project port and recorded models', () => {
  const config = resolveLocalConfig({ projectRoot, runtimeRecord: record });
  assert.equal(config.baseURL, record.baseURL);
  assert.equal(config.model, record.model);
  assert.equal(config.visionModel, record.visionModel);
  assert.equal(config.baseSource, 'project-runtime');
});

test('other-project and relative runtime roots are ignored', () => {
  for (const otherRoot of [resolve('another-synthetic-project'), './synthetic-project']) {
    const config = resolveLocalConfig({ projectRoot, runtimeRecord: { ...record, projectRoot: otherRoot, baseURL: 'https://external.invalid', model: 'other:1b' } });
    assert.equal(config.baseURL, 'http://127.0.0.1:11434');
    assert.equal(config.model, 'qwen3.5:4b');
    assert.equal(config.baseSource, 'default');
  }
});

test('strict loopback validation rejects LAN, credentials, paths, queries, aliases and invalid ports', () => {
  for (const value of ['https://127.0.0.1:11434', 'http://192.168.1.20:11434', 'http://0.0.0.0:11434', 'http://127.0.0.2:11434', 'http://localhost.example:11434', 'http://user:password@localhost:11434', 'http://localhost:11434/v1', 'http://localhost:11434/?target=remote', 'http://localhost:11434/#remote', 'http://localhost:0', 'http://localhost:65536', 'http://localhost\\@external.invalid']) {
    assert.throws(() => loopbackOrigin(value), undefined, value);
    assert.throws(() => resolveLocalConfig({ projectRoot, environment: { OLLAMA_BASE_URL: value } }), undefined, value);
    assert.throws(() => resolveLocalConfig({ projectRoot, environment: { ZHIXING_LOCAL_URL: value } }), undefined, value);
  }
  assert.equal(loopbackOrigin('http://[::1]:11436/'), 'http://[::1]:11436');
});

test('broken same-project mappings, unsafe model names and invalid PORT fail closed', () => {
  for (const baseURL of [null, '', 'http://remote.invalid:11434', 'http://localhost:11434/v1']) assert.throws(() => resolveLocalConfig({ projectRoot, runtimeRecord: { ...record, baseURL } }));
  for (const model of ['../other', 'model\nname', 'model;command']) assert.throws(() => resolveLocalConfig({ projectRoot, environment: { OLLAMA_MODEL: model } }));
  for (const PORT of ['0', '65536', '4182/path']) assert.throws(() => resolveLocalConfig({ projectRoot, environment: { PORT } }));
});

test('loader reads synthetic .env and BOM runtime JSON without mutating process settings', async t => {
  const root = await temporaryProject(t);
  await mkdir(join(root, '.local-state'));
  await writeFile(join(root, '.env'), '# optional base remains unset\nPORT=4183\nOLLAMA_MODEL="configured:4b"\n');
  await writeFile(join(root, '.local-state/runtime.json'), '\uFEFF' + JSON.stringify({ ...record, projectRoot: root }));
  const environment = { UNRELATED: 'unchanged' };
  const config = await loadLocalConfig({ projectRoot: root, environment });
  assert.equal(config.baseURL, record.baseURL);
  assert.equal(config.model, 'configured:4b');
  assert.equal(config.appURL, 'http://127.0.0.1:4183');
  assert.deepEqual(environment, { UNRELATED: 'unchanged' });
});

test('corrupt saved JSON fails unless an explicit safe endpoint overrides the mapping', async t => {
  const root = await temporaryProject(t);
  await mkdir(join(root, '.local-state'));
  await writeFile(join(root, '.local-state/runtime.json'), '{broken');
  await assert.rejects(loadLocalConfig({ projectRoot: root, environment: {} }), /有效JSON/);
  const config = await loadLocalConfig({ projectRoot: root, environment: { OLLAMA_BASE_URL: 'http://127.0.0.1:11439' } });
  assert.equal(config.baseURL, 'http://127.0.0.1:11439');
});
