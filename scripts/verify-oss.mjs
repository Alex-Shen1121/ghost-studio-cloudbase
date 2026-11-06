import assert from 'node:assert/strict';
import { createOssStorage, ossConfig, OSS_PREFIX } from '../server/oss.mjs';

// 在部署构建环境验证生产 Secret，不读取或导出密钥值。
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlSAAAAAASUVORK5CYII=', 'base64');
const key = 'images/_connection/' + crypto.randomUUID(), storage = createOssStorage();
let uploaded = false, stage = '读取配置';
try {
  const config = ossConfig();
  stage = '检查 Bucket 访问'; const bucketAcl = await storage.ready();
  try {
    stage = '上传'; await storage.put(key, pixel, { httpMetadata: { contentType: 'image/png' } }); uploaded = true;
    stage = '下载'; const file = await storage.get(key); assert.ok(file);
    assert.equal(file.httpMetadata.contentType, 'image/png');
    assert.equal(file.size, pixel.length);
    assert.deepEqual(Buffer.from(await new Response(file.body).arrayBuffer()), pixel);
    stage = '列举'; const listing = await storage.list({ prefix: key, limit: 1 }); assert.equal(listing.objects[0]?.key, key);
    stage = '拒绝匿名访问';
    const anonymous = await fetch(`https://${config.bucket}.${config.region}.aliyuncs.com/${OSS_PREFIX}${key}`, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    await anonymous.body?.cancel(); assert.equal(anonymous.status, 403, '图片必须拒绝匿名读取');
  } finally { if (uploaded) { try { await storage.delete(key); } catch (error) { stage = '删除'; throw error; } } }
  stage = '确认删除';
  assert.equal(await storage.get(key), null, '验证图片应已删除');
  console.log(`OSS 验证通过：Bucket 原权限为 ${bucketAcl}，未修改；图片上传、下载、列举和删除正常，私有图片拒绝匿名访问，临时图片已清理。`);
} catch (error) {
  console.error('OSS 验证未通过：', stage, error.code || error.name, '请核对 RAM 权限、对象私有权限和区域配置。');
  process.exitCode = 1;
}
