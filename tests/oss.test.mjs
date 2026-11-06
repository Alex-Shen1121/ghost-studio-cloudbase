import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createOssStorage, ossConfig } from '../server/oss.mjs';
import { copyImages } from '../scripts/migrate-to-oss.mjs';

const env = { OSS_BUCKET: 'codingshen-image', OSS_REGION: 'oss-cn-shanghai', OSS_ENDPOINT: 'https://oss-cn-shanghai.aliyuncs.com', OSS_ACCESS_KEY_ID: 'test-id', OSS_ACCESS_KEY_SECRET: 'test-secret' };

test('OSS 仅使用 HTTPS 官方区域节点和 V4 签名，缺少凭据不发请求', () => {
  const config = ossConfig(env); assert.equal(config.authorizationV4, true); assert.equal(config.secure, true);
  assert.throws(() => ossConfig({ ...env, OSS_ENDPOINT: 'https://example.com' }), error => error.code === 'oss_invalid_config');
  assert.throws(() => ossConfig({ ...env, OSS_ACCESS_KEY_SECRET: '' }), error => error.code === 'oss_not_configured');
});

test('共用公开 Bucket 中的图片显式设置私有，只写入专用目录并携带禁止覆盖头', async () => {
  let aclCalls = 0, uploads = 0;
  const storage = createOssStorage({ env, client: {
    getBucketACL: async name => { assert.equal(name, env.OSS_BUCKET); aclCalls++; return { acl: 'public-read' }; },
    put: async (key, bytes, options) => { uploads++; assert.equal(key, 'ghost-studio/images/user/one'); assert.deepEqual([...bytes], [2, 3]); assert.equal(options.headers['x-oss-forbid-overwrite'], 'true'); assert.equal(options.headers['x-oss-object-acl'], 'private'); return { res: { headers: { etag: 'image-version' } } }; },
  } });
  const view = new Uint8Array([1, 2, 3, 4]).subarray(1, 3);
  assert.equal((await storage.put('images/user/one', view, { httpMetadata: { contentType: 'image/png' } })).etag, 'image-version');
  await storage.ready(); assert.equal(aclCalls, 1);
  for (const key of ['../images/user/one', 'images/../one', 'auth/accounts.json']) await assert.rejects(storage.put(key, view, { httpMetadata: { contentType: 'image/png' } }));
  await assert.rejects(storage.put('images/user/one', '/private/file', { httpMetadata: { contentType: 'image/png' } })); assert.equal(uploads, 1);
  const unavailable = createOssStorage({ env, client: { getBucketACL: async () => ({}) } });
  await assert.rejects(unavailable.ready(), error => error.code === 'oss_acl_unavailable');
});

test('流式读取保留大小与类型，仅不存在的对象返回空，访问拒绝保持失败', async () => {
  let error;
  const storage = createOssStorage({ env, client: { getBucketACL: async () => ({ acl: 'private' }), getStream: async () => {
    if (error) throw error;
    return { res: { status: 200, headers: { 'content-length': '3', 'content-type': 'image/gif', etag: 'original' } }, stream: Readable.from([Buffer.from('gif')]) };
  } } });
  const image = await storage.get('analysis-images/user/one'); assert.equal(image.size, 3); assert.equal(image.httpMetadata.contentType, 'image/gif'); assert.equal(await new Response(image.body).text(), 'gif');
  error = { code: 'NoSuchKey' }; assert.equal(await storage.get('images/user/missing'), null);
  error = { code: 'AccessDenied' }; await assert.rejects(storage.get('images/user/denied'), value => value.code === 'AccessDenied');
});

test('列表限制专用前缀，批量删除必须确认每一个对象成功', async () => {
  const storage = createOssStorage({ env, client: {
    getBucketACL: async () => ({ acl: 'private' }),
    listV2: async options => { assert.equal(options.prefix, 'ghost-studio/images/user/'); assert.equal(options['continuation-token'], 'page-2'); return { objects: [{ name: 'ghost-studio/images/user/one', size: 3 }], isTruncated: true, nextContinuationToken: 'page-3' }; },
    deleteMulti: async names => ({ deleted: names.slice(0, 1).map(Key => ({ Key })) }),
  } });
  const result = await storage.list({ prefix: 'images/user/', cursor: 'page-2' }); assert.equal(result.objects[0].key, 'images/user/one'); assert.equal(result.cursor, 'page-3');
  await assert.rejects(storage.list({ prefix: '' }));
  await assert.rejects(storage.delete(['images/user/one', 'images/user/two']), /部分图片删除失败/);
  await storage.delete('images/user/one');
});

test('图片迁移逐字节校验，重跑复用相同图片，同名冲突不覆盖', async () => {
  const values = new Map(); let writes = 0;
  const source = { get: async () => ({ body: new Response('原图').body, httpMetadata: { contentType: 'image/png' } }) };
  const destination = { get: async key => values.has(key) ? { body: new Response(values.get(key)).body } : null, put: async (key, bytes) => { writes++; values.set(key, bytes); } };
  assert.equal((await copyImages(source, destination, ['images/user/one'])).copied, 1);
  assert.equal((await copyImages(source, destination, ['images/user/one'])).reused, 1); assert.equal(writes, 1);
  values.set('images/user/one', '其他内容'); await assert.rejects(copyImages(source, destination, ['images/user/one']), /禁止覆盖/); assert.equal(writes, 1);
});
