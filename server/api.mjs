import { ApiError } from './errors.mjs';
import { adminEntry, memberEntries, loadInvites, changeInvites } from './invites.mjs';
import { activeApiKey, providerInfo, saveProvider } from './provider.mjs';
import { modelCapabilities, sizeError, ratioOf, dimensions } from '../public/image-options.mjs';
export { ApiError } from './errors.mjs';

const API_ORIGIN = 'https://api.openai.com/v1';
const MAX_BODY = 4 * 1024 * 1024;
const MAX_IMAGE = 3 * 1024 * 1024;
const ID = /^[a-zA-Z0-9_-]{12,80}$/;
const QUALITY_NAMES = { low: '快速', medium: '标准', high: '精细', xhigh: '极精细', max: '最高' };
let modelCache = null;
const SESSION_COOKIE = 'yingjian_session';
const accessAttempts = new Map();

function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

export const capabilities = modelCapabilities;

function configured(env) {
  if (!env.BUCKET) throw new ApiError(503, 'storage_unavailable', '作品存储尚未就绪，请稍后再试。');
}

function hex(bytes) { return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join(''); }
async function digest(value) { return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))); }
async function signingKey(env) { return crypto.subtle.importKey('raw', new TextEncoder().encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']); }
async function sessionToken(id, expires, env, version) {
  const payload = `${id}.${expires}.${version}`;
  return payload + '.' + hex(await crypto.subtle.sign('HMAC', await signingKey(env), new TextEncoder().encode(payload)));
}
async function readSession(request, env, allowExpired = false) {
  if (!env.SESSION_SECRET) return null;
  const raw = request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(SESSION_COOKIE + '='))?.slice(SESSION_COOKIE.length + 1);
  if (!raw) return null;
  const [id, expires, version, signature, extra] = raw.split('.');
  if (extra || !ID.test(id || '') || !/^\d{1,16}$/.test(expires || '') || !/^[a-f0-9]{16}$/.test(version || '') || !/^[a-f0-9]{64}$/.test(signature || '')) return null;
  const bytes = Uint8Array.from(signature.match(/../g), v => parseInt(v, 16));
  const valid = await crypto.subtle.verify('HMAC', await signingKey(env), bytes, new TextEncoder().encode(`${id}.${expires}.${version}`));
  if (!valid) return null;
  if (allowExpired) return { id, expires: Number(expires), version };
  if (Number(expires) < Date.now()) return null;
  const administrator = await adminEntry(env);
  if (administrator?.version === version) return { id, expires: Number(expires), version, role: 'admin' };
  if (!(await memberEntries(env)).some(entry => entry.version === version)) return null;
  return { id, expires: Number(expires), version, role: 'member' };
}
function cookieHeader(token) { return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`; }
async function unlock(request, env) {
  const administrator = await adminEntry(env);
  const entries = [...(await memberEntries(env)), ...(administrator ? [administrator] : [])];
  if (!entries.length || !env.SESSION_SECRET) throw new ApiError(503, 'access_not_configured', '访问入口尚未配置，请稍后再试。');
  const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const attempt = accessAttempts.get(ip);
  if (attempt?.until > Date.now() && attempt.count >= 8) throw new ApiError(429, 'too_many_attempts', '尝试次数较多，请一分钟后再试。');
  const input = await bodyJSON(request);
  const code = typeof input.code === 'string' ? input.code.trim() : '';
  if (!code || code.length > 128) throw new ApiError(400, 'invalid_code', '请输入邀请码。');
  const supplied = await digest(code);
  let matched;
  // 遍历全部固定长度摘要，避免匹配位置影响比较次数。
  for (const entry of entries) {
    let different = 0; for (let i = 0; i < entry.hash.length; i++) different |= supplied[i] ^ entry.hash[i];
    if (!different) matched = entry;
  }
  if (!matched) {
    if (accessAttempts.size > 5000) accessAttempts.clear();
    accessAttempts.set(ip, { count: attempt?.until > Date.now() ? attempt.count + 1 : 1, until: Date.now() + 60_000 });
    throw new ApiError(401, 'invalid_code', '邀请码不正确，请检查后重试。');
  }
  accessAttempts.delete(ip);
  const previous = await readSession(request, env, true);
  const token = await sessionToken(previous?.id || crypto.randomUUID(), Date.now() + 30 * 86400_000, env, matched.version);
  const response = json({ authenticated: true, role: matched.role });
  response.headers.set('Set-Cookie', cookieHeader(token));
  return response;
}

async function bodyJSON(request) {
  if (!request.headers.get('content-type')?.includes('application/json')) throw new ApiError(415, 'invalid_content_type', '请求格式不正确。');
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw new ApiError(413, 'body_too_large', '图片过大，请压缩后再试。');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'empty_body', '请求内容不能为空。');
  const chunks = []; let size = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); throw new ApiError(413, 'body_too_large', '图片过大，请压缩后再试。'); }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new ApiError(400, 'invalid_json', '请求内容无法读取。'); }
}

function upstreamError(status, code) {
  if (status === 401) return new ApiError(502, 'invalid_api_key', 'OpenAI 密钥验证失败，请联系管理员更新。');
  if (code === 'insufficient_quota' || status === 402) return new ApiError(402, 'insufficient_quota', 'OpenAI 账户额度不足，请联系管理员充值或调整预算。');
  if (status === 403) return new ApiError(403, 'model_access_denied', '当前账号暂不能调用所选图像模型，请检查模型权限或组织验证。');
  if (code === 'moderation_blocked' || code === 'content_policy_violation') return new ApiError(400, 'content_blocked', '这次图片请求未通过内容检查，请调整描述或参考图。');
  if (status === 429) return new ApiError(429, 'rate_limited', '模型当前请求较多，请稍后重试。');
  if (status === 404) return new ApiError(400, 'model_unavailable', '所选模型当前不可用，请刷新模型列表后重试。');
  if (status === 400 || status === 422) return new ApiError(400, 'invalid_image_request', '模型未接受这组图片参数，请检查图片格式、比例或改用其他画质。');
  return new ApiError(502, 'upstream_error', 'OpenAI 暂时未能完成请求，请稍后重试。');
}

async function upstream(env, path, body, timeout = 240_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(API_ORIGIN + path, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: controller.signal,
      headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw upstreamError(response.status, data.error?.code);
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.name === 'AbortError') throw new ApiError(504, 'upstream_timeout', '生成等待超时。请先检查作品库，避免立即重复提交。');
    throw new ApiError(502, 'connection_failed', '暂时无法连接图片服务，请稍后再试。');
  } finally { clearTimeout(timer); }
}

async function availableModels(env, refresh = false) {
  if (!refresh && modelCache?.key === env.OPENAI_API_KEY && Date.now() - modelCache.at < 300_000) return modelCache.models;
  const data = await upstream(env, '/models', undefined, 20_000);
  const models = (data.data || []).map(row => row.id).filter(id => /^gpt-image-/.test(id) || id === 'chatgpt-image-latest').sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(capabilities);
  modelCache = { key: env.OPENAI_API_KEY, at: Date.now(), models };
  return models;
}

function validateImage(data, mask = false) {
  if (typeof data !== 'string' || data.length > MAX_IMAGE * 1.38) throw new ApiError(413, 'image_too_large', '图片过大，请缩小后再试。');
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);
  if (!match || (mask && match[1] !== 'png')) throw new ApiError(400, 'invalid_image', mask ? '选区需要带透明通道的 PNG 图片。' : '请使用 PNG、JPEG 或 WebP 图片。');
  return data;
}

export function imagePayload(input, model, owner) {
  if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 2000) throw new ApiError(400, 'invalid_prompt', '请填写 1 到 2000 字的图片描述。');
  if (![1, 2, 4].includes(input.count)) throw new ApiError(400, 'invalid_count', '每次可以生成 1、2 或 4 张图片。');
  if (!model.ratios.includes(input.ratio) && !(model.customSize && input.ratio === 'custom')) throw new ApiError(400, 'invalid_ratio', '所选模型不支持这个比例。');
  const size = input.size === undefined ? model.sizes[input.ratio] : input.size;
  const error = sizeError(size, model);
  if (error) throw new ApiError(400, 'invalid_size', error);
  if (input.ratio !== 'custom') {
    const [a, b] = input.ratio.split(':').map(Number), value = dimensions(size);
    if (value.width * b !== value.height * a) throw new ApiError(400, 'invalid_size', '图片尺寸与所选比例不一致。');
  }
  if (!model.qualities.includes(input.quality)) throw new ApiError(400, 'invalid_quality', '所选模型不支持这个画质。');
  if (!['generate', 'edit'].includes(input.mode)) throw new ApiError(400, 'invalid_mode', '请选择生图或编辑模式。');
  if (input.mode === 'edit' && !input.image) throw new ApiError(400, 'missing_image', '请先选择要编辑的图片。');
  if (input.mask && !input.image) throw new ApiError(400, 'missing_image', '局部编辑需要原图。');
  const style = ['摄影', '插画', '3D'].includes(input.style) ? `\n画面风格：${input.style}。` : '';
  const payload = { model: model.id, prompt: input.prompt.trim() + style, n: input.count, size, quality: input.quality, output_format: 'jpeg', output_compression: 90, safety_identifier: owner };
  if (input.image) payload.images = [{ image_url: validateImage(input.image) }];
  if (input.mask) payload.mask = { image_url: validateImage(input.mask, true) };
  return payload;
}

async function getJSON(bucket, key) { const obj = await bucket.get(key); return obj ? obj.json() : null; }
async function putJSON(bucket, key, data, options = {}) { return bucket.put(key, JSON.stringify(data), { ...options, httpMetadata: { contentType: 'application/json' } }); }

async function lease(bucket, key, requestId) {
  const existing = await bucket.get(key);
  if (existing) {
    const content = await existing.json();
    if (content.expires > Date.now()) throw new ApiError(409, 'generation_busy', '你有一项生成正在进行，请完成后再试。');
  }
  const lock = await putJSON(bucket, key, { requestId, expires: Date.now() + 600_000 }, { onlyIf: existing ? { etagMatches: existing.etag } : { etagDoesNotMatch: '*' } });
  if (!lock) throw new ApiError(409, 'generation_busy', '你有一项生成正在进行，请完成后再试。');
  return async () => { await putJSON(bucket, key, { expires: 0 }, { onlyIf: { etagMatches: lock.etag } }); };
}

function dateText(time) { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(time)); }
function decodeImage(data) {
  if (typeof data !== 'string' || data.length > 24 * 1024 * 1024) throw new ApiError(502, 'invalid_output', '生成结果格式不正确。');
  let bytes;
  try { bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); } catch { throw new ApiError(502, 'invalid_output', '生成结果无法读取。'); }
  const mime = bytes[0] === 255 && bytes[1] === 216 ? 'image/jpeg' : bytes[0] === 137 && bytes[1] === 80 ? 'image/png' : bytes[0] === 82 && bytes[1] === 73 ? 'image/webp' : null;
  if (!mime) throw new ApiError(502, 'invalid_output', '生成结果不是支持的图片。');
  return { bytes, mime };
}

async function generate(request, env, owner) {
  const input = await bodyJSON(request);
  if (!ID.test(input.requestId || '')) throw new ApiError(400, 'invalid_request_id', '请求标识不正确，请刷新页面后重试。');
  const models = await availableModels(env);
  const selected = models.find(model => model.id === input.model);
  if (!selected) throw new ApiError(400, 'model_unavailable', '这个模型不在当前账号的可用图像模型列表中。');
  const payload = imagePayload(input, selected, owner);
  const jobKey = `jobs/${owner}/${input.requestId}.json`;
  const previous = await getJSON(env.BUCKET, jobKey);
  if (previous?.state === 'done') return json(previous.result);
  if (previous) throw new ApiError(409, 'duplicate_request', '这个请求已提交，请检查作品库后再开始新的生成。');
  const created = await putJSON(env.BUCKET, jobKey, { state: 'running', started: Date.now() }, { onlyIf: { etagDoesNotMatch: '*' } });
  if (!created) throw new ApiError(409, 'duplicate_request', '这个请求已提交。');
  let release;
  try {
    release = await lease(env.BUCKET, `locks/${owner}.json`, input.requestId);
    const data = await upstream(env, payload.images ? '/images/edits' : '/images/generations', payload);
    if (!Array.isArray(data.data) || !data.data.length) throw new ApiError(502, 'empty_output', '模型没有返回图片，请调整描述后再试。');
    const works = [];
    for (const [index, result] of data.data.slice(0, input.count).entries()) {
      const { bytes, mime } = decodeImage(result.b64_json);
      const id = crypto.randomUUID();
      const timestamp = Date.now();
      const record = { id, title: input.prompt.trim().slice(0, 16) + (input.count > 1 ? ` · ${index + 1}` : ''), prompt: input.prompt.trim(), image: `/api/assets/${id}`, ratio: input.ratio === 'custom' ? ratioOf(payload.size) : input.ratio, customSize: input.ratio === 'custom', quality: QUALITY_NAMES[input.quality], qualityCode: input.quality, style: input.style || '不限定', model: input.model, created: dateText(timestamp), timestamp, favorite: false, sample: false, live: true, mime, size: data.size || payload.size, parentId: input.parentId || null };
      await env.BUCKET.put(`images/${owner}/${id}`, bytes, { httpMetadata: { contentType: mime, cacheControl: 'private, max-age=3600' } });
      await putJSON(env.BUCKET, `works/${owner}/${id}.json`, record);
      works.push(record);
    }
    const result = { works, usage: data.usage || null, model: input.model };
    await putJSON(env.BUCKET, jobKey, { state: 'done', result, completed: Date.now() });
    return json(result);
  } catch (error) {
    await putJSON(env.BUCKET, jobKey, { state: 'failed', code: error.code || 'internal_error', completed: Date.now() }).catch(() => {});
    throw error;
  } finally { if (release) await release().catch(() => {}); }
}

export async function handleApi(request, env) {
  const url = new URL(request.url);
  try {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) throw new ApiError(403, 'origin_denied', '请从本站页面发起操作。');
    }
    if (url.pathname === '/api/unlock' && request.method === 'POST') return await unlock(request, env);
    if (url.pathname === '/api/session' && request.method === 'DELETE') {
      const previous = await readSession(request, env, true);
      const response = json({ authenticated: false });
      if (previous) response.headers.set('Set-Cookie', cookieHeader(await sessionToken(previous.id, 1, env, previous.version)));
      return response;
    }
    const session = await readSession(request, env);
    if (url.pathname === '/api/session' && request.method === 'GET') return json({ authenticated: Boolean(session), role: session?.role || null });
    if (!session) throw new ApiError(401, 'invite_required', '请先输入邀请码。');
    if (url.pathname.startsWith('/api/admin/')) {
      if (session.role !== 'admin') throw new ApiError(403, 'admin_required', '只有超级管理员可以使用后台设置。');
      if (url.pathname === '/api/admin/provider' && request.method === 'GET') return json(await providerInfo(env));
      if (url.pathname === '/api/admin/provider' && request.method === 'PUT') {
        return json(await saveProvider(env, await bodyJSON(request), async key => {
          let models;
          try { models = await availableModels({ ...env, OPENAI_API_KEY: key }, true); }
          catch (error) { if (error.code === 'invalid_api_key') throw new ApiError(400, 'invalid_api_key', '密钥验证失败，请检查复制是否完整。'); throw error; }
          if (!models.length) throw new ApiError(400, 'no_image_models', '这个密钥没有返回可用的 GPT Image 模型。');
          return models.length;
        }));
      }
      if (url.pathname === '/api/admin/invites' && request.method === 'GET') return json((await loadInvites(env)).data);
      if (url.pathname === '/api/admin/invites' && request.method === 'POST') return json(await changeInvites(env, await bodyJSON(request)));
      const invitation = /^\/api\/admin\/invites\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
      if (invitation && ['PATCH', 'DELETE'].includes(request.method)) return json(await changeInvites(env, await bodyJSON(request), invitation[1], request.method === 'DELETE'));
      throw new ApiError(404, 'not_found', '没有找到这个管理接口。');
    }
    configured(env);
    const owner = session.id;
    if (url.pathname === '/api/config' || url.pathname === '/api/images') {
      const key = await activeApiKey(env);
      if (!key) throw new ApiError(503, 'not_configured', '图片服务尚未配置，请联系管理员。');
      env = { ...env, OPENAI_API_KEY: key };
    }
    if (url.pathname === '/api/config' && request.method === 'GET') {
      const models = await availableModels(env, url.searchParams.get('refresh') === '1');
      return json({ enabled: true, role: session.role, models, defaultModel: models.find(m => m.id === 'gpt-image-2.5-flare')?.id || models[0]?.id, qualityNames: QUALITY_NAMES });
    }
    if (url.pathname === '/api/images' && request.method === 'POST') return await generate(request, env, owner);
    if (url.pathname === '/api/works' && request.method === 'GET') {
      const objects = await env.BUCKET.list({ prefix: `works/${owner}/`, limit: 200, ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor') } : {}) });
      const works = (await Promise.all(objects.objects.map(o => getJSON(env.BUCKET, o.key)))).filter(Boolean).sort((a, b) => b.timestamp - a.timestamp);
      return json({ works, cursor: objects.truncated ? objects.cursor : null });
    }
    const asset = /^\/api\/assets\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
    if (asset && request.method === 'GET') {
      const file = await env.BUCKET.get(`images/${owner}/${asset[1]}`);
      if (!file) throw new ApiError(404, 'not_found', '图片不存在或你没有访问权限。');
      return new Response(file.body, { headers: { 'Content-Type': file.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
    }
    const work = /^\/api\/works\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
    if (work && ['PATCH', 'DELETE'].includes(request.method)) {
      const key = `works/${owner}/${work[1]}.json`;
      const record = await getJSON(env.BUCKET, key);
      if (!record) throw new ApiError(404, 'not_found', '作品不存在或你没有访问权限。');
      if (request.method === 'DELETE') { await env.BUCKET.delete([key, `images/${owner}/${work[1]}`]); return json({ ok: true }); }
      const data = await bodyJSON(request);
      if (typeof data.favorite !== 'boolean') throw new ApiError(400, 'invalid_favorite', '收藏状态不正确。');
      record.favorite = data.favorite;
      await putJSON(env.BUCKET, key, record);
      return json({ work: record });
    }
    throw new ApiError(404, 'not_found', '没有找到这个接口。');
  } catch (error) {
    // 不返回上游原始报错、请求头或堆栈，避免泄漏密钥。
    return json({ error: { code: error instanceof ApiError ? error.code : 'internal_error', message: error instanceof ApiError ? error.message : '服务暂时不可用，请稍后再试。' } }, error instanceof ApiError ? error.status : 500);
  }
}
