const DEFAULT_OPENAI_API_BASE = 'https://api.openai.com/v1';

export function openaiUrl(path, env = process.env) {
  const base = (env.OPENAI_API_BASE_URL || DEFAULT_OPENAI_API_BASE).replace(/\/+$/, '');
  if (base.endsWith('/api/openai-proxy')) return `${base}?path=${encodeURIComponent(path.startsWith('/') ? path : `/${path}`)}`;
  return base + (path.startsWith('/') ? path : `/${path}`);
}

export function openaiHeaders(key, env = process.env, extra = {}) {
  return {
    Authorization: `Bearer ${key}`,
    ...(env.OPENAI_PROXY_SECRET ? { 'X-Ghost-Proxy-Secret': env.OPENAI_PROXY_SECRET } : {}),
    ...extra,
  };
}
