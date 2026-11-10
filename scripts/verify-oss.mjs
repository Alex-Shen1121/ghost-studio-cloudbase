import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import OSS from 'ali-oss';
import { createOssStorage, ossConfig, OSS_PREFIX } from '../server/oss.mjs';

// 在部署构建环境验证生产 Secret，不读取或导出密钥值。
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlSAAAAAASUVORK5CYII=', 'base64');
const key = 'images/_connection/' + crypto.randomUUID();
const large = process.argv.includes('--large'), source = large ? await readFile(new URL('../public/assets/architecture.jpg', import.meta.url)) : pixel;
const bytes = large ? Buffer.concat(Array.from({ length: Math.ceil(1024 * 1024 / source.length) }, () => source)) : source, mime = large ? 'image/jpeg' : 'image/png';
let attempted = false, interrupted = false, stage = '读取配置', storage;
try {
  const config = ossConfig();
  const client = new OSS(config);
  for (const method of ['getBucketACL', 'put', 'multipartUpload', 'initMultipartUpload', 'completeMultipartUpload', 'abortMultipartUpload', 'head', 'getStream', 'deleteMulti']) {
    const original = client[method].bind(client);
    client[method] = async (...args) => {
      if (method === 'multipartUpload' && process.argv.includes('--interrupt')) {
        const options = args[2], progress = options.progress;
        options.progress = async (...values) => {
          await progress?.(...values);
          if (!interrupted && values[1]?.doneParts.length) { interrupted = true; console.log('OSS 验证：首块完成后注入一次中断，检查后续续传。'); throw Object.assign(new Error('验证中断'), { name: 'ResponseTimeoutError' }); }
        };
      }
      const started = Date.now();
      try { const result = await original(...args); console.log('OSS 诊断', { method, elapsedMs: Date.now() - started, result: '成功' }); return result; }
      catch (error) { console.error('OSS 诊断', { method, elapsedMs: Date.now() - started, name: error.name, code: error.code, status: error.status }); throw error; }
    };
  }
  storage = createOssStorage({ client });
  console.log('OSS 测试文件', { bytes: bytes.length, mime });
  stage = '检查 Bucket 访问'; const bucketAcl = await storage.ready();
  try {
    stage = '上传'; attempted = true; await storage.put(key, bytes, { httpMetadata: { contentType: mime } });
    stage = '下载'; const file = await storage.get(key); assert.ok(file);
    assert.equal(file.httpMetadata.contentType, mime);
    assert.equal(file.size, bytes.length);
    assert.deepEqual(Buffer.from(await new Response(file.body).arrayBuffer()), bytes);
    if (process.argv.includes('--interrupt')) assert.ok(interrupted, '必须实际覆盖分块中断与续传');
    stage = '列举'; const listing = await storage.list({ prefix: key, limit: 1 }); assert.equal(listing.objects[0]?.key, key);
    stage = '拒绝匿名访问';
    const anonymous = await fetch(`https://${config.bucket}.${config.region}.aliyuncs.com/${OSS_PREFIX}${key}`, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    await anonymous.body?.cancel(); assert.equal(anonymous.status, 403, '图片必须拒绝匿名读取');
  } finally { if (attempted) { try { await storage.delete(key); } catch (error) { stage = '删除'; console.error('临时测试对象待清理', { key }); throw error; } } }
  stage = '确认删除';
  assert.equal(await storage.get(key), null, '验证图片应已删除');
  console.log(`OSS 验证通过：Bucket 原权限为 ${bucketAcl}，未修改；图片上传、下载、列举和删除正常，私有图片拒绝匿名访问，临时图片已清理。`);
} catch (error) {
  console.error('OSS 验证未通过：', stage, error.code || error.name, '请核对 RAM 权限、对象私有权限和区域配置。');
  process.exitCode = 1;
}
