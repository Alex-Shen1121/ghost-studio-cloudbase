import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { handleRequest } from '../api/index.js';
import { runDurableWorker } from '../server/cloudbase-queue.mjs';

const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../public');
const port = Number(process.env.PORT || ((process.env.GHOST_CLOUDBASE_FUNCTION || process.env.CLOUDBASE_FUNCTION) === '1' ? 9000 : 8080));
const mime = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.woff2': 'font/woff2',
};

function headersOf(request) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(',') : value);
  return headers;
}

function webRequest(request) {
  const proto = request.headers['x-forwarded-proto'] || request.headers['x-forwarded-scheme'] || 'http';
  const host = request.headers['x-forwarded-host'] || request.headers.host || 'localhost';
  const url = `${proto}://${host}${request.url || '/'}`;
  const method = request.method || 'GET';
  const body = ['GET', 'HEAD'].includes(method) ? undefined : Readable.toWeb(request);
  return new Request(url, { method, headers: headersOf(request), body, duplex: body ? 'half' : undefined });
}

async function staticResponse(pathname) {
  let path;
  try { path = decodeURIComponent(pathname === '/' ? '/index.html' : pathname); }
  catch { return new Response('请求路径不正确', { status: 400 }); }
  const file = resolve(publicRoot, '.' + path);
  if (file !== publicRoot && !file.startsWith(publicRoot + sep)) return new Response('禁止访问', { status: 403 });
  try {
    const body = await readFile(file);
    return new Response(body, { headers: { 'Content-Type': mime[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': extname(file) === '.html' ? 'no-store' : 'public, max-age=3600' } });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return new Response('未找到页面', { status: 404 });
  }
}

async function responseFor(request) {
  const url = new URL(request.url);
  if (url.pathname === '/healthz') return Response.json({ ok: true, service: 'ghost-studio-cloudbase' });
  if (url.pathname === '/__cloudbase/agent-worker' && request.method === 'POST') {
    if (request.headers.get('x-ghost-queue-secret') !== (process.env.GHOST_QUEUE_SECRET || '')) return new Response('Forbidden', { status: 403 });
    const body = await request.json().catch(() => ({}));
    if (!/^[A-Za-z0-9_-]{12,100}$/.test(body.id || '')) return new Response('Bad Request', { status: 400 });
    await runDurableWorker(body.id);
    return Response.json({ accepted: true });
  }
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    const pending = new Set();
    const response = await handleRequest(request, { waitUntil(task) { const promise = Promise.resolve(task); pending.add(promise); promise.finally(() => pending.delete(promise)); } });
    return response;
  }
  return staticResponse(url.pathname);
}

const server = createServer(async (incoming, outgoing) => {
  try {
    const response = await responseFor(webRequest(incoming));
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('CloudBase HTTP 请求失败', { code: error.code, message: error.message });
    if (!outgoing.headersSent) outgoing.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    outgoing.end(JSON.stringify({ error: 'internal_error' }));
  }
});

server.listen(port, '0.0.0.0', () => console.log(`Ghost Studio CloudBase service listening on ${port}`));
