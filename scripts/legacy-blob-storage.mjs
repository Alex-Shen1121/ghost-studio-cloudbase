import * as blob from '@vercel/blob';
import { imageKey } from '../server/oss.mjs';

// 私有存储仅由服务端访问；条件写入用于避免重复生成和跨实例并发。
export function createLegacyBlobStorage(client = blob) {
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
