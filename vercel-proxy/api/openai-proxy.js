export default async function handler(request, response) {
  if (request.headers['x-ghost-proxy-secret'] !== process.env.GHOST_PROXY_SECRET) {
    response.status(403).json({ error: { message: 'Forbidden' } });
    return;
  }
  let suffix = new URL(request.url || '/', 'https://proxy.invalid').searchParams.get('path') || '/';
  if (!suffix.startsWith('/v1/')) suffix = '/v1' + (suffix.startsWith('/') ? suffix : `/${suffix}`);
  if (!suffix.startsWith('/v1/')) {
    response.status(404).json({ error: { message: 'Not found' } });
    return;
  }
  const method = request.method || 'GET';
  const headers = {};
  for (const name of ['authorization', 'content-type', 'idempotency-key']) if (request.headers[name]) headers[name] = request.headers[name];
  try {
    const body = ['GET', 'HEAD'].includes(method) ? undefined : await readBody(request);
    const upstream = await fetch(`https://api.openai.com${suffix}`, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(240_000) });
    console.log(JSON.stringify({ event: 'openai_proxy', path: suffix.split('?')[0], status: upstream.status }));
    response.statusCode = upstream.status;
    const contentType = upstream.headers.get('content-type');
    if (contentType) response.setHeader('content-type', contentType);
    const requestId = upstream.headers.get('x-request-id');
    if (requestId) response.setHeader('x-request-id', requestId);
    response.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    console.error(JSON.stringify({ event: 'openai_proxy_error', path: suffix.split('?')[0], name: error.name }));
    response.statusCode = error.name === 'TimeoutError' ? 504 : 502;
    response.json({ error: { message: 'OpenAI 上游连接失败' } });
  }
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw new Error('request_too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
