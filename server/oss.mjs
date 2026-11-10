import OSS from 'ali-oss';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { ApiError } from './errors.mjs';

export const OSS_PREFIX = 'ghost-studio/';
export const imageKey = key => typeof key === 'string' && (key.startsWith('images/') || key.startsWith('analysis-images/'));
const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const transientError = error => [-1, -2, 408, 429, 500, 502, 503, 504].includes(error.status) || ['ResponseTimeoutError', 'ConnectionTimeoutError'].includes(error.name);
const objectKey = key => {
  if (typeof key !== 'string' || !/^(images|analysis-images)\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(key)) throw new Error('图片存储路径不正确');
  return OSS_PREFIX + key;
};

export function ossConfig(env = process.env) {
  const { OSS_BUCKET: bucket, OSS_REGION: region, OSS_ENDPOINT: endpoint, OSS_ACCESS_KEY_ID: accessKeyId, OSS_ACCESS_KEY_SECRET: accessKeySecret } = env;
  if (!bucket || !region || !endpoint || !accessKeyId || !accessKeySecret) throw new ApiError(503, 'oss_not_configured', '图片存储尚未配置完成。');
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !/^oss-[a-z0-9-]+$/.test(region) || endpoint.replace(/\/$/, '') !== `https://${region}.aliyuncs.com`) throw new ApiError(503, 'oss_invalid_config', '图片存储配置不正确。');
  return { bucket, region, endpoint, accessKeyId, accessKeySecret, secure: true, authorizationV4: true, timeout: 60000 };
}

export function createOssStorage({ client, env = process.env } = {}) {
  let accessCheck;
  const connection = () => client ||= new OSS(ossConfig(env));
  async function ready(timeout = 60000) {
    if (!accessCheck) accessCheck = (async () => {
      const sdk = connection(), result = await sdk.getBucketACL(env.OSS_BUCKET, { timeout });
      if (!['private', 'public-read', 'public-read-write'].includes(result.acl)) throw new ApiError(503, 'oss_acl_unavailable', '无法确认图片存储访问权限。');
      return result.acl;
    })().catch(error => { accessCheck = null; throw error; });
    return accessCheck;
  }
  return {
    ready,
    async get(key) {
      const name = objectKey(key); await ready();
      let result;
      try { result = await connection().getStream(name); }
      catch (error) { if (error.code === 'NoSuchKey') return null; throw error; }
      if (result.res.status !== 200 || !result.stream) { result.stream?.destroy(); throw new Error('图片存储返回了非预期状态'); }
      const headers = result.res.headers;
      return { etag: headers.etag, size: headers['content-length'] === undefined ? undefined : Number(headers['content-length']), httpMetadata: { contentType: headers['content-type'] }, body: Readable.toWeb(result.stream) };
    },
    async put(key, value, options = {}) {
      const name = objectKey(key), mime = options.httpMetadata?.contentType;
      if (!(value instanceof Uint8Array) || !allowedTypes.has(mime)) throw new Error('图片存储仅接收受支持的图片字节');
      const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength), deadline = options.deadline ?? Date.now() + 180000;
      const timeout = maximum => { const remaining = deadline - Date.now(); if (remaining <= 0) throw new ApiError(504, 'image_save_timeout', '图片保存超时，请先检查我的作品，避免重复生成。'); return Math.min(maximum, remaining); };
      for (let attempt = 0; attempt < 2; attempt++) {
        let uploading = false;
        try {
          await ready(timeout(60000));
          // 重传沿用相同对象和原始字节，保持私有与禁止覆盖，不重新调用模型。
          const config = { timeout: timeout(60000), mime, headers: { 'Cache-Control': 'private, max-age=3600', 'x-oss-object-acl': 'private', 'x-oss-forbid-overwrite': 'true' } };
          uploading = true;
          const result = await connection().put(name, bytes, config);
          return { etag: result.res.headers.etag };
        } catch (error) {
          const transient = transientError(error);
          if (!transient && !(attempt && error.code === 'FileAlreadyExists')) throw error;
          if (uploading) {
            let saved;
            try { saved = await connection().head(name, { timeout: timeout(10000) }); }
            catch (checkError) { if (checkError.code !== 'NoSuchKey' && !transientError(checkError)) throw error; }
            if (saved) {
              const headers = saved.res.headers, digest = createHash('md5').update(bytes).digest('hex');
              if (headers.etag?.replaceAll('"', '').toLowerCase() === digest && Number(headers['content-length']) === bytes.length && headers['content-type'] === mime) return { etag: headers.etag };
              throw error;
            }
          }
          if (attempt) throw error;
        }
      }
    },
    async delete(keys) {
      const names = [...new Set((Array.isArray(keys) ? keys : [keys]).map(objectKey))];
      if (!names.length) return;
      await ready();
      for (let offset = 0; offset < names.length; offset += 1000) {
        const batch = names.slice(offset, offset + 1000), result = await connection().deleteMulti(batch, { quiet: false });
        const deleted = new Set(result.deleted.map(row => row.Key));
        if (!batch.every(name => deleted.has(name))) throw new Error('部分图片删除失败，请重试');
      }
    },
    async list({ prefix, limit = 200, cursor }) {
      if (!imageKey(prefix) || !/^[A-Za-z0-9_/-]+$/.test(prefix) || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('图片列表参数不正确');
      await ready();
      const result = await connection().listV2({ prefix: OSS_PREFIX + prefix, 'max-keys': limit, ...(cursor ? { 'continuation-token': cursor } : {}) });
      const objects = (result.objects || []).map(row => {
        if (!row.name.startsWith(OSS_PREFIX + prefix)) throw new Error('图片列表超出授权目录');
        return { key: row.name.slice(OSS_PREFIX.length), size: row.size, etag: row.etag };
      });
      return { objects, truncated: result.isTruncated, cursor: result.nextContinuationToken };
    },
  };
}
