import cloudbase from '@cloudbase/node-sdk';
import { createDatabaseStorage } from './database.mjs';
import { ApiError } from './errors.mjs';

const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const imageKey = key => typeof key === 'string' && (key.startsWith('images/') || key.startsWith('analysis-images/') || key.startsWith('agent-images/'));
const objectKey = key => {
  if (typeof key !== 'string' || !/^(images|analysis-images|agent-images)\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9]+)?$/.test(key)) throw new Error('图片存储路径不正确');
  return key;
};

function cloudBaseApp(env = process.env) {
  const envId = env.GHOST_CLOUDBASE_ENV_ID || env.CLOUDBASE_ENV_ID;
  const apiKey = env.GHOST_CLOUDBASE_APIKEY || env.CLOUDBASE_APIKEY;
  if (!envId || !apiKey) throw new ApiError(503, 'cloudbase_not_configured', 'CloudBase 环境或服务密钥尚未配置完成。');
  return cloudbase.init({ env: envId, accessKey: apiKey });
}

function cloudBaseError(error, fallback = 'CloudBase 存储请求失败。') {
  const code = error?.statusCode || error?.code;
  if (code === 'STORAGE_OBJECT_NOT_FOUND' || error?.status === 404) return null;
  return new ApiError(503, 'cloudbase_storage_error', error?.message || fallback);
}

export function createCloudBaseSql({ app = cloudBaseApp() } = {}) {
  const rdb = app.rdb();
  const query = async (statement, values = []) => {
    const result = await rdb.rpc('gs_query', { statement, args: values });
    if (result.error) throw result.error;
    return Array.isArray(result.data) ? result.data : [];
  };
  return {
    cloudbase: true,
    query,
    async transaction(queries) {
      if (queries.some(item => item && typeof item.then === 'function')) return Promise.all(queries);
      const result = [];
      for (const item of queries) result.push(await query(item.text, item.values));
      return result;
    },
  };
}

export function createCloudBaseImages({ app = cloudBaseApp(), bucketId = process.env.GHOST_CLOUDBASE_STORAGE_BUCKET || process.env.CLOUDBASE_STORAGE_BUCKET || 'ghost-studio' } = {}) {
  const bucket = app.storage.from(bucketId);
  let checked = false;
  async function ready() {
    if (checked) return;
    const result = await bucket.list('', { limit: 1 });
    if (result.error) throw cloudBaseError(result.error) || new ApiError(503, 'cloudbase_storage_error', 'CloudBase 图片存储不可用。');
    checked = true;
  }
  return {
    ready,
    async get(key) {
      const name = objectKey(key);
      await ready();
      const downloaded = await bucket.download(name);
      if (downloaded.error) {
        if (cloudBaseError(downloaded.error) === null) return null;
        throw cloudBaseError(downloaded.error);
      }
      const metadata = await bucket.info(name);
      if (metadata.error) throw cloudBaseError(metadata.error) || new ApiError(404, 'not_found', '图片不存在。');
      const blob = downloaded.data;
      return { etag: metadata.data.etag, size: blob.size, httpMetadata: { contentType: metadata.data.contentType, cacheControl: metadata.data.cacheControl }, body: blob.stream() };
    },
    async put(key, value, options = {}) {
      const name = objectKey(key), mime = options.httpMetadata?.contentType;
      if (!(value instanceof Uint8Array) || !allowedTypes.has(mime)) throw new Error('图片存储仅接收受支持的图片字节');
      await ready();
      const cacheControl = Number(/max-age=(\d+)/.exec(options.httpMetadata?.cacheControl || '')?.[1] || 3600);
      const result = await bucket.upload(name, Buffer.from(value.buffer, value.byteOffset, value.byteLength), { contentType: mime, cacheControl, upsert: false });
      if (result.error) throw cloudBaseError(result.error) || new Error('图片上传失败');
      return { etag: result.data?.etag || result.data?.id || null };
    },
    async delete(keys) {
      const names = [...new Set((Array.isArray(keys) ? keys : [keys]).map(objectKey))];
      if (!names.length) return;
      await ready();
      const result = await bucket.remove(names);
      if (result.error) throw cloudBaseError(result.error) || new Error('图片删除失败');
    },
    async list({ prefix, limit = 200 }) {
      if (!imageKey(prefix) || !/^[A-Za-z0-9_/-]+$/.test(prefix) || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('图片列表参数不正确');
      await ready();
      const result = await bucket.list(prefix, { limit });
      if (result.error) throw cloudBaseError(result.error) || new Error('图片列表失败');
      return { objects: (result.data?.objects || []).map(item => ({ key: item.name, size: item.metadata?.size ?? item.metadata?.contentLength, etag: item.metadata?.eTag || item.etag })), truncated: Boolean(result.data?.hasNext) };
    },
  };
}

export function createCloudBaseStorage({ env = process.env } = {}) {
  const app = cloudBaseApp(env);
  return { database: createDatabaseStorage(createCloudBaseSql({ app })), images: createCloudBaseImages({ app, bucketId: env.GHOST_CLOUDBASE_STORAGE_BUCKET || env.CLOUDBASE_STORAGE_BUCKET || 'ghost-studio' }) };
}

export function isCloudBaseNativeConfigured(env = process.env) {
  return (env.GHOST_CLOUDBASE_NATIVE || env.CLOUDBASE_NATIVE) === '1' && Boolean((env.GHOST_CLOUDBASE_ENV_ID || env.CLOUDBASE_ENV_ID) && (env.GHOST_CLOUDBASE_APIKEY || env.CLOUDBASE_APIKEY));
}
