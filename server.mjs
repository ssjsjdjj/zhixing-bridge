import http from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiHandler } from './lib/api.mjs';
import { environmentConfig } from './lib/model.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('./dist/', import.meta.url)));
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf',
  '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.ttf': 'font/ttf',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.gz': 'application/gzip',
};
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
function json(response, status, body) { response.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); response.end(JSON.stringify(body)); }

function assertLocalRequest(request) {
  const host = request.headers.host;
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) throw new HttpError(403, '本地服务只接受 localhost 或 127.0.0.1 请求。');
  if (request.method === 'POST') {
    if (request.headers.origin && request.headers.origin !== `http://${host}` || request.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, '只接受同源请求。');
  }
}
async function serveStatic(request, response, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { throw new HttpError(400, '路径编码不正确。'); }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some(p => p.startsWith('.'))) throw new HttpError(403, '无法访问该路径。');
  const requested = path.resolve(ROOT, `.${decoded === '/' ? '/index.html' : decoded}`);
  if (!requested.startsWith(`${ROOT}${path.sep}`) && requested !== path.join(ROOT, 'index.html')) throw new HttpError(403, '无法访问该路径。');
  let resolved;
  try { resolved = await realpath(requested); } catch { throw new HttpError(404, '文件不存在。'); }
  const rootPath = await realpath(ROOT);
  if (!resolved.startsWith(`${rootPath}${path.sep}`)) throw new HttpError(403, '无法访问该路径。');
  const info = await stat(resolved);
  if (!info.isFile()) throw new HttpError(404, '文件不存在。');
  const file = await readFile(resolved);
  response.writeHead(200, { 'Content-Type': MIME[path.extname(resolved)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Content-Length': file.length });
  response.end(request.method === 'HEAD' ? undefined : file);
}

export function createServer({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  // A local restart invalidates browser session credentials. No API keys are persisted.
  const runtimeEnv = { ...env, SESSION_SECRET: env.SESSION_SECRET || Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('') };
  const api = createApiHandler({ env: runtimeEnv, fetchImpl, allowLocalModels: true });
  return http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('Referrer-Policy', 'same-origin');
    try {
      assertLocalRequest(request);
      const url = new URL(request.url, `http://${request.headers.host}`);
      if (url.pathname.startsWith('/api/')) {
        const init = { method: request.method, headers: request.headers };
        if (!['GET', 'HEAD'].includes(request.method)) { init.body = Readable.toWeb(request); init.duplex = 'half'; }
        const result = await api(new Request(url, init));
        response.writeHead(result.status, Object.fromEntries(result.headers.entries()));
        response.end(Buffer.from(await result.arrayBuffer())); return;
      }
      if (!['GET', 'HEAD'].includes(request.method)) throw new HttpError(405, '不支持此请求方法。');
      await serveStatic(request, response, url.pathname);
    } catch (error) {
      if (!response.headersSent) json(response, error instanceof HttpError ? error.status : 500, { error: error instanceof HttpError ? error.message : '处理失败，请检查输入后重试。' });
      else response.end();
    }
  });
}

const direct = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) {
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须在 1—65535 之间。');
  const server = createServer();
  server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用，请修改 PORT。` : '本地服务启动失败。'); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => {
    console.log(`知行桥已启动：http://127.0.0.1:${port}`);
    console.log(environmentConfig(process.env, { allowLocalModels: true }) ? '模型服务端配置已加载。' : '可在应用内连接模型；未配置时使用规则解析。');
  });
}
