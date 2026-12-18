import OSS from 'ali-oss';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { ApiError, safeErrorDetails } from './errors.mjs';

export const OSS_PREFIX = 'ghost-studio/';
export const imageKey = key => typeof key === 'string' && (key.startsWith('images/') || key.startsWith('analysis-images/') || key.startsWith('agent-images/'));
const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const transientError = error => [-1, -2, 408, 429, 500, 502, 503, 504].includes(error.status) || ['ResponseTimeoutError', 'ConnectionTimeoutError'].includes(error.name);
const objectKey = key => {
  if (typeof key !== 'string' || !/^(images|analysis-images|agent-images)\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(key)) throw new Error('图片存储路径不正确');
  return OSS_PREFIX + key;
};

export function ossConfig(env = process.env) {
  const { OSS_BUCKET: bucket, OSS_REGION: region, OSS_ENDPOINT: endpoint, OSS_ACCESS_KEY_ID: accessKeyId, OSS_ACCESS_KEY_SECRET: accessKeySecret } = env;
  if (!bucket || !region || !endpoint || !accessKeyId || !accessKeySecret) throw new ApiError(503, 'oss_not_configured', '图片存储尚未配置完成。');
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !/^oss-[a-z0-9-]+$/.test(region) || endpoint.replace(/\/$/, '') !== `https://${region}.aliyuncs.com`) throw new ApiError(503, 'oss_invalid_config', '图片存储配置不正确。');
  return { bucket, region, endpoint, accessKeyId, accessKeySecret, secure: true, authorizationV4: true, timeout: 60000 };
}

export function createOssStorage({ client, env = process.env } = {}) {
  const providedClient = client;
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
    signReferenceUpload(key, mime, size) {
      const name = objectKey(key);
      if (!key.startsWith('agent-images/') && !key.startsWith('analysis-images/')) throw new Error('直传仅支持参考图和反推原图');
      const sdk = connection(), { bucket, region, accessKeyId } = sdk.options;
      const date = new Date();
      const timestamp = date.toISOString().replace(/[-:]|\.\d{3}/g, '');
      const fields = {
        key: name, 'content-type': mime, 'x-oss-object-acl': 'private', 'x-oss-forbid-overwrite': 'true',
        'x-oss-signature-version': 'OSS4-HMAC-SHA256', 'x-oss-date': timestamp,
        'x-oss-credential': `${accessKeyId}/${timestamp.slice(0, 8)}/${region.slice(4)}/oss/aliyun_v4_request`,
      };
      const policy = {
        expiration: new Date(date.getTime() + 120_000).toISOString(),
        conditions: [{ bucket }, ...Object.entries(fields).map(([k, value]) => ({ [k]: value })), ['content-length-range', size, size]],
      };
      return { url: `https://${bucket}.${region}.aliyuncs.com/`, fields: {
        ...fields, policy: Buffer.from(JSON.stringify(policy)).toString('base64'),
        'x-oss-signature': sdk.signPostObjectPolicyV4(policy, date),
      } };
    },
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
      const multipart = bytes.length > 512 * 1024;
      // SDK 的取消状态属于客户端实例，分块上传单独建实例，避免影响其他生成任务。
      const uploader = multipart ? providedClient || new OSS(ossConfig(env)) : connection();
      const digest = multipart ? createHash('sha256').update(bytes).digest('hex') : null;
      let checkpoint, completed = false;
      try { for (let attempt = 0; attempt < 2; attempt++) {
        let uploading = false, stage = 'access';
        const started = Date.now();
        try {
          await ready(timeout(60000));
          // 重传沿用相同对象和原始字节，保持私有与禁止覆盖，不重新调用模型。
          const config = { timeout: timeout(60000), mime, headers: { 'Cache-Control': 'private, max-age=3600', 'x-oss-object-acl': 'private', 'x-oss-forbid-overwrite': 'true' } };
          if (multipart) {
            config.headers['x-oss-meta-sha256'] = digest;
            Object.assign(config, { checkpoint, partSize: 256 * 1024, parallel: 1, progress: async (_, saved) => {
              // 合并成功的最终回调不再发请求，不能因刚到截止时间把成功误判为失败。
              if (!saved) return;
              checkpoint = saved;
              config.timeout = timeout(60000);
            } });
          }
          uploading = true;
          stage = 'upload';
          const result = await uploader[multipart ? 'multipartUpload' : 'put'](name, bytes, config);
          completed = true;
          return { etag: result.res.headers.etag };
        } catch (error) {
          console.warn('图片存储请求失败', { stage, attempt: attempt + 1, elapsedMs: Date.now() - started, bytes: bytes.length, multipart, completedParts: checkpoint?.doneParts.length || 0, ...safeErrorDetails(error) });
          const transient = transientError(error);
          if (!transient && !(attempt && ['FileAlreadyExists', 'NoSuchUpload'].includes(error.code))) throw error;
          if (uploading) {
            let saved;
            try { saved = await uploader.head(name, { timeout: timeout(10000) }); }
            catch (checkError) {
              if (checkError.code !== 'NoSuchKey') console.warn('图片存储确认失败', { stage: 'confirm', attempt: attempt + 1, ...safeErrorDetails(checkError) });
              if (checkError.code !== 'NoSuchKey' && !transientError(checkError)) throw error;
            }
            if (saved) {
              const headers = saved.res.headers;
              // 分块 ETag 不是文件 MD5，使用上传时写入的完整内容摘要确认。
              const matches = multipart ? headers['x-oss-meta-sha256'] === digest : headers.etag?.replaceAll('"', '').toLowerCase() === createHash('md5').update(bytes).digest('hex');
              if (matches && Number(headers['content-length']) === bytes.length && headers['content-type'] === mime) { completed = true; return { etag: headers.etag }; }
              throw error;
            }
          }
          if (attempt) throw error;
        }
      } } finally {
        if (checkpoint?.uploadId && !completed) {
          try { await uploader.abortMultipartUpload(name, checkpoint.uploadId, { timeout: 5000 }); }
          catch (error) { if (error.code !== 'NoSuchUpload') console.error('图片分块清理失败', { key: name, uploadId: checkpoint.uploadId, ...safeErrorDetails(error) }); }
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
