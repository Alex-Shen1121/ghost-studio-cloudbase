import * as blob from '@vercel/blob';
import { neon } from '@neondatabase/serverless';
import { createDatabaseStorage, MIGRATION_KEY } from './database.mjs';
import { ApiError } from './errors.mjs';

export const imageKey = key => key.startsWith('images/') || key.startsWith('analysis-images/');

// 私有存储仅由服务端访问；条件写入用于避免重复生成和跨实例并发。
export function createStorage(client = blob) {
  return {
    async get(key) {
      // 压缩传输会把强 ETag 改成弱 ETag，导致后续 ifMatch 永远冲突。
      // 获取原始表示，同时让 Content-Length 对应文件的真实字节数。
      const result = await client.get(key, { access: 'private', useCache: imageKey(key), headers: { 'Accept-Encoding': 'identity' } });
      if (!result) return null;
      if (result.statusCode !== 200) throw new Error('存储返回了非预期状态');
      return {
        etag: result.blob.etag,
        size: result.blob.size,
        httpMetadata: { contentType: result.blob.contentType },
        body: result.stream,
        json: () => new Response(result.stream).json(),
      };
    },
    async put(key, value, options = {}) {
      const createOnly = options.onlyIf?.etagDoesNotMatch === '*';
      try {
        const result = await client.put(key, value, {
          access: 'private', addRandomSuffix: false,
          allowOverwrite: !createOnly,
          ...(options.onlyIf?.etagMatches ? { ifMatch: options.onlyIf.etagMatches } : {}),
          contentType: options.httpMetadata?.contentType || 'application/octet-stream',
        });
        return { etag: result.etag };
      } catch (error) {
        if (error instanceof blob.BlobPreconditionFailedError) return null;
        if (createOnly) {
          // 同名对象已由另一个请求创建时，按条件写入失败处理。
          const existing = await client.get(key, { access: 'private', useCache: false }).catch(() => null);
          if (existing) { await existing.stream?.cancel(); return null; }
        }
        console.error('私有存储写入失败：', error.name);
        throw error;
      }
    },
    async delete(keys) { await client.del(keys); },
    async list({ prefix, limit, cursor }) {
      const result = await client.list({ prefix, limit, ...(cursor ? { cursor } : {}) });
      return { objects: result.blobs.map(item => ({ key: item.pathname })), truncated: result.hasMore, cursor: result.cursor };
    },
  };
}

export function createApplicationStorage({ backend = process.env.RECORDS_BACKEND || 'postgres', databaseUrl = process.env.DATABASE_URL, client = blob, records } = {}) {
  const images = createStorage(client);
  if (backend === 'blob') return { ...images, ready: async () => {} };
  let verified = false;
  const database = () => {
    if (backend !== 'postgres' || (!records && !databaseUrl)) throw new ApiError(503, 'storage_unavailable', '存储服务尚未配置完成。');
    return records ||= createDatabaseStorage(neon(databaseUrl));
  };
  async function ready() {
    if (verified) return;
    try {
      const file = await database().get(MIGRATION_KEY), migration = file && await file.json();
      if (migration?.state !== 'ready' || !await database().get('auth/accounts.json')) throw new Error('迁移未完成');
      verified = true;
    } catch { throw new ApiError(503, 'storage_migration_pending', '存储升级尚未完成，请稍后再试。'); }
  }
  const storeFor = key => {
    if (imageKey(key)) return images;
    if (!key.endsWith('.json')) throw new Error('不支持的存储路径');
    return database();
  };
  return {
    ready,
    async get(key) { await ready(); return storeFor(key).get(key); },
    async put(key, value, options) {
      await ready();
      if (imageKey(key) && !options?.httpMetadata?.contentType?.startsWith('image/')) throw new Error('图片存储仅接收图片文件');
      return storeFor(key).put(key, value, options);
    },
    async list(options) { await ready(); return (imageKey(options.prefix || '') ? images : database()).list(options); },
    async delete(keys) {
      await ready();
      const paths = Array.isArray(keys) ? keys : [keys];
      paths.forEach(storeFor);
      const media = paths.filter(imageKey), data = paths.filter(key => !imageKey(key));
      // 图片删除失败时保留作品记录，用户仍可重试。
      if (media.length) await images.delete(media);
      if (data.length) await database().delete(data);
    },
  };
}
