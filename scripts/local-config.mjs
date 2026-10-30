import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = fileURLToPath(new URL('../', import.meta.url));

function setting(environment, fileEnvironment, key) {
  for (const [source, values] of [['environment', environment], ['.env', fileEnvironment]]) {
    const value = values?.[key];
    if (typeof value === 'string' && value.trim()) return { value: value.trim(), source };
  }
  return null;
}

export function loopbackOrigin(value, label = '本地服务地址') {
  if (typeof value !== 'string' || !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?\/?$/i.test(value)) {
    throw new Error(`${label}必须是无认证、路径、查询参数的 HTTP loopback 根地址。`);
  }
  const url = new URL(value);
  if ((url.port && (Number(url.port) < 1 || Number(url.port) > 65535)) || /:0\/?$/.test(value)) throw new Error(`${label}端口必须为1–65535。`);
  return url.origin;
}

function modelName(value, label) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,149}$/.test(value) || /(^|\/)\.\.?(\/|$)/.test(value)) throw new Error(`${label}不是有效的模型名称。`);
  return value;
}

function sameProject(projectRoot, record) {
  if (!record || typeof record.projectRoot !== 'string' || !isAbsolute(record.projectRoot)) return false;
  const normalized = value => {
    const path = resolve(value);
    return process.platform === 'win32' ? path.toLowerCase() : path;
  };
  return normalized(projectRoot) === normalized(record.projectRoot);
}

/** Pure configuration resolution; no network requests or process environment changes. */
export function resolveLocalConfig({ environment = {}, fileEnvironment = {}, runtimeRecord = null, projectRoot = PROJECT_ROOT } = {}) {
  const explicitBase = setting(environment, fileEnvironment, 'OLLAMA_BASE_URL');
  const record = !explicitBase && sameProject(projectRoot, runtimeRecord) ? runtimeRecord : null;
  if (record && (typeof record.baseURL !== 'string' || !record.baseURL)) throw new Error('本项目运行时记录缺少baseURL，请重新运行启动脚本。');
  const base = explicitBase || (record ? { value: record.baseURL, source: 'project-runtime' } : { value: 'http://127.0.0.1:11434', source: 'default' });
  const baseURL = loopbackOrigin(base.value, 'OLLAMA_BASE_URL');
  const model = modelName(setting(environment, fileEnvironment, 'OLLAMA_MODEL')?.value || record?.model || 'qwen3.5:4b', 'OLLAMA_MODEL');
  const visionModel = modelName(setting(environment, fileEnvironment, 'OLLAMA_VISION_MODEL')?.value || record?.visionModel || model, 'OLLAMA_VISION_MODEL');
  const explicitApp = setting(environment, fileEnvironment, 'ZHIXING_LOCAL_URL');
  const port = setting(environment, fileEnvironment, 'PORT')?.value || '4173';
  if (!explicitApp && (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)) throw new Error('PORT必须为1–65535。');
  const appURL = loopbackOrigin(explicitApp?.value || `http://127.0.0.1:${port}`, 'ZHIXING_LOCAL_URL');
  return { projectRoot: resolve(projectRoot), appURL, baseURL, model, visionModel, baseSource: base.source };
}

async function readOptional(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function loadLocalConfig({ environment = process.env, projectRoot = PROJECT_ROOT } = {}) {
  const root = resolve(projectRoot);
  const source = await readOptional(resolve(root, '.env'));
  const fileEnvironment = source === null ? {} : parseEnv(source);
  let runtimeRecord = null;
  if (!setting(environment, fileEnvironment, 'OLLAMA_BASE_URL')) {
    const saved = await readOptional(resolve(root, '.local-state/runtime.json'));
    if (saved !== null) {
      try { runtimeRecord = JSON.parse(saved.replace(/^\uFEFF/, '')); }
      catch { throw new Error('本项目运行时记录不是有效JSON，请重新运行启动脚本。'); }
    }
  }
  return resolveLocalConfig({ environment, fileEnvironment, runtimeRecord, projectRoot: root });
}
