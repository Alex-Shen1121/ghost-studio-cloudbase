import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import OSS from 'ali-oss';
import { createOssStorage, ossConfig, OSS_PREFIX } from './oss.mjs';
import { ApiError, safeErrorDetails } from './errors.mjs';

// 此次线上对照专用，验收后随管理入口一起移除。仅接收测试编号和固定场景，不能传对象路径、图像或账号。
export async function saveCheck({ group, id, action }) {
  if (!['old-single', 'new-single', 'old-batch', 'new-batch'].includes(group) ||
      typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) ||
      !['measure', 'inspect', 'cleanup'].includes(action)) throw new ApiError(400, 'invalid_probe', '测速参数不正确。');
  const batch = group.endsWith('batch'), legacy = group.startsWith('old');
  const count = batch ? 10 : 1, size = batch ? 892445 : 403724;
  const prefix = 'images/_connection/gs-save-' + group + '-' + id + '-';
  const keys = Array.from({ length: count }, (_, index) => prefix + index);
  const report = { group, id, count, size, region: process.env.VERCEL_REGION, started: Date.now() };
  const config = ossConfig(), client = new OSS(config);
  const store = createOssStorage({ client });
  await store.ready();
  report.aclMs = Date.now() - report.started;
  const list = async () => (await store.list({ prefix, limit: 20 })).objects.map(row => row.key).filter(key => keys.includes(key));
  const clear = async () => {
    const pending = await list();
    if (pending.length) await store.delete(pending);
    return { deleted: pending.length, remaining: (await list()).length };
  };
  if (action === 'inspect') return { group, id, remaining: (await list()).length };
  if (action === 'cleanup') return { group, id, ...await clear() };
  if ((await list()).length) throw new ApiError(409, 'probe_present', '已有测试文件，请先检查。');

  const template = await readFile(new URL('../public/assets/architecture.jpg', import.meta.url));
  const bytes = Buffer.concat(Array(Math.ceil(size / template.length)).fill(template), size);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const started = Date.now(), deadline = started + 180000, mime = 'image/jpeg';
  const results = [];
  try {
    const writes = await Promise.allSettled(keys.map(async key => {
      if (!legacy) await store.put(key, bytes, { deadline, httpMetadata: { contentType: mime } });
      else {
        const sdk = new OSS(config);
        const headers = { 'Cache-Control': 'private, max-age=3600', 'x-oss-object-acl': 'private', 'x-oss-forbid-overwrite': 'true' };
        const options = { headers, mime, timeout: 60000 };
        if (!batch) await sdk.put(OSS_PREFIX + key, bytes, options);
        else {
          headers['x-oss-meta-sha256'] = digest;
          let uploadId;
          try {
            await sdk.multipartUpload(OSS_PREFIX + key, bytes, { ...options, partSize: 256 * 1024, parallel: 1,
              progress: async (_, saved) => {
                if (!saved) return;
                uploadId = saved.uploadId;
                if (Date.now() >= deadline) throw new Error('到达测速时间上限');
              },
            });
          } catch (error) {
            if (uploadId) await sdk.abortMultipartUpload(OSS_PREFIX + key, uploadId, { timeout: 5000 });
            throw error;
          }
        }
      }
      return Date.now() - started;
    }));
    report.writeMs = Date.now() - started;
    report.writes = writes.map(item => item.status === 'fulfilled' ? item.value : safeErrorDetails(item.reason));
    const checked = await Promise.allSettled(keys.map(async key => {
      const file = await store.get(key);
      if (!file) return { match: false };
      const actual = Buffer.from(await new Response(file.body).arrayBuffer());
      const match = file.httpMetadata.contentType === mime && file.size === size && actual.equals(bytes);
      const r = await fetch('https://' + config.bucket + '.' + config.region + '.aliyuncs.com/' + OSS_PREFIX + key, {
        method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      return { match, anonymous: r.status };
    }));
    for (const row of checked) results.push(row.status === 'fulfilled' ? row.value : safeErrorDetails(row.reason));
    report.match = results.filter(row => row.match).length;
    report.private = results.filter(row => row.anonymous === 403).length;
    report.readMs = Date.now() - started - report.writeMs;
  } finally {
    Object.assign(report, await clear());
    console.info('成图隔离测速', report);
  }
  return report;
}
