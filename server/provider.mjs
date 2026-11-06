import { ApiError } from './errors.mjs';

const KEY = 'settings/openai.json';
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
const masked = value => value ? '••••••••' + value.slice(-4) : '';

async function encryptionKey(env) {
  if (!env.SESSION_SECRET) throw new ApiError(503, 'settings_unavailable', '服务端配置暂时不可用。');
  // 前缀参与既有密钥派生，品牌更名时保留，确保已保存的密钥仍可解密。
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('yingjian-provider:' + env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function storedSettings(env) {
  if (!env.BUCKET) throw new ApiError(503, 'storage_unavailable', '配置存储暂时不可用。');
  const file = await env.BUCKET.get(KEY);
  return file ? { data: await file.json(), etag: file.etag } : { data: null, etag: null };
}
function view(data, env) {
  return { configured: Boolean(data?.ciphertext || env.OPENAI_API_KEY), source: data ? 'saved' : 'environment', maskedKey: data?.maskedKey || masked(env.OPENAI_API_KEY), revision: data?.revision || null, updatedAt: data?.updatedAt || null, modelCount: data?.modelCount ?? null };
}
export async function providerInfo(env) { return view((await storedSettings(env)).data, env); }
export async function activeApiKey(env) {
  const { data } = await storedSettings(env);
  if (!data) return env.OPENAI_API_KEY || '';
  try {
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(data.iv) }, await encryptionKey(env), decode(data.ciphertext));
    return new TextDecoder().decode(clear);
  } catch { throw new ApiError(503, 'settings_unreadable', 'API 配置无法读取，请超级管理员重新保存密钥。'); }
}
export async function saveProvider(env, input, validate) {
  const key = typeof input.key === 'string' ? input.key.trim() : '';
  if (!/^sk-[A-Za-z0-9_-]{20,4090}$/.test(key)) throw new ApiError(400, 'invalid_api_key', '请输入完整的 OpenAI API Key。');
  const previous = await storedSettings(env);
  if (input.revision !== (previous.data?.revision || null)) throw new ApiError(409, 'provider_conflict', 'API 配置已在另一处更新，请刷新后重试。');
  const modelCount = await validate(key);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encryptionKey(env), new TextEncoder().encode(key));
  const data = { schema: 1, revision: crypto.randomUUID(), updatedAt: Date.now(), maskedKey: masked(key), modelCount, iv: encode(iv), ciphertext: encode(ciphertext) };
  const saved = await env.BUCKET.put(KEY, JSON.stringify(data), { onlyIf: previous.etag ? { etagMatches: previous.etag } : { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
  if (!saved) throw new ApiError(409, 'provider_conflict', 'API 配置已在另一处更新，请刷新后重试。');
  return view(data, env);
}
