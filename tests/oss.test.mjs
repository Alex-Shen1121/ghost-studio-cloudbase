import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { createOssStorage, ossConfig } from '../server/oss.mjs';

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

test('图片上传临时断线只重传同一对象一次，权限错误不重试', async () => {
  const bytes = Buffer.from('GIF89a'), options = { httpMetadata: { contentType: 'image/gif' } };
  const timeout = Object.assign(new Error('连接中断'), { status: -2, name: 'ConnectionTimeoutError' });
  const uploads = []; let failure = timeout;
  const storage = createOssStorage({ env, client: {
    getBucketACL: async () => ({ acl: 'public-read' }),
    put: async (key, body, config) => { uploads.push({ key, body, config }); if (failure) { const error = failure; failure = null; throw error; } return { res: { headers: { etag: 'saved' } } }; },
    head: async () => { throw { code: 'NoSuchKey' }; },
  } });
  assert.equal((await storage.put('images/user/retry', bytes, options)).etag, 'saved');
  assert.equal(uploads.length, 2);
  assert.equal(uploads[0].key, uploads[1].key); assert.deepEqual(uploads[0].body, uploads[1].body);
  for (const upload of uploads) { assert.equal(upload.config.headers['x-oss-forbid-overwrite'], 'true'); assert.equal(upload.config.headers['x-oss-object-acl'], 'private'); }
  failure = { code: 'AccessDenied', status: 403 };
  await assert.rejects(storage.put('images/user/denied', bytes, options)); assert.equal(uploads.length, 3);
});

test('上传响应丢失时核对已保存对象的摘要、大小与格式，不重复写入或覆盖', async () => {
  const bytes = Buffer.from('GIF89a'), digest = createHash('md5').update(bytes).digest('hex').toUpperCase();
  let uploads = 0, headers = { etag: `"${digest}"`, 'content-length': String(bytes.length), 'content-type': 'image/gif' };
  const storage = createOssStorage({ env, client: {
    getBucketACL: async () => ({ acl: 'private' }),
    put: async () => { uploads++; throw { status: -2 }; },
    head: async () => ({ res: { headers } }),
  } });
  assert.equal((await storage.put('images/user/saved', bytes, { httpMetadata: { contentType: 'image/gif' } })).etag, headers.etag);
  assert.equal(uploads, 1);
  for (const change of [{ etag: 'different' }, { 'content-length': '100' }, { 'content-type': 'image/jpeg' }]) {
    const original = headers; headers = { ...headers, ...change };
    await assert.rejects(storage.put('images/user/mismatch', bytes, { httpMetadata: { contentType: 'image/gif' } }));
    headers = original;
  }
  assert.equal(uploads, 4);
});

test('存储访问检查临时失败可以恢复，超过保存截止时间不再上传', async () => {
  let checks = 0, uploads = 0;
  const storage = createOssStorage({ env, client: {
    getBucketACL: async () => { if (++checks === 1) throw { status: -2 }; return { acl: 'private' }; },
    put: async () => { uploads++; return { res: { headers: { etag: 'saved' } } }; },
  } });
  const options = { httpMetadata: { contentType: 'image/gif' } };
  await storage.put('images/user/retry', new Uint8Array([1]), options); assert.equal(checks, 2); assert.equal(uploads, 1);
  await assert.rejects(storage.put('images/user/expired', new Uint8Array([1]), { ...options, deadline: Date.now() - 1 }));
  assert.equal(uploads, 1);
});

test('较大图片分块上传，失败后使用同一上传编号续传已完成的块', async () => {
  const bytes = Buffer.alloc(900000, 5), checkpoint = { uploadId: 'upload-one', doneParts: [{ number: 1, etag: 'part-one' }] };
  let attempts = 0;
  const storage = createOssStorage({ env, client: {
    getBucketACL: async () => ({ acl: 'private' }),
    put: async () => assert.fail('较大图片不应整张重传'),
    multipartUpload: async (key, body, options) => {
      assert.equal(key, 'ghost-studio/images/user/large'); assert.deepEqual(body, bytes);
      assert.equal(options.partSize, 256 * 1024); assert.equal(options.parallel, 1);
      assert.equal(options.headers['x-oss-object-acl'], 'private'); assert.equal(options.headers['x-oss-forbid-overwrite'], 'true');
      if (++attempts === 1) { await options.progress(0.25, checkpoint); throw Object.assign(new Error(), { name: 'ResponseTimeoutError' }); }
      assert.equal(options.checkpoint, checkpoint); return { res: { headers: { etag: 'multipart-etag' } } };
    },
    head: async () => { throw { code: 'NoSuchKey' }; },
    abortMultipartUpload: async () => assert.fail('成功的上传不能取消'),
  } });
  assert.equal((await storage.put('images/user/large', bytes, { httpMetadata: { contentType: 'image/gif' } })).etag, 'multipart-etag');
  assert.equal(attempts, 2);
});

test('每个分块按图片保存的剩余时间调整超时，合并成功后不再触发超时',async t=>{
  let now=10_000;
  t.mock.method(Date,'now',()=>now);
  const storage=createOssStorage({env,client:{
    getBucketACL:async()=>({acl:'private'}),
    multipartUpload:async(_,bytes,options)=>{
      assert.equal(options.timeout,60000);
      now+=73_000;await options.progress(0.25,{uploadId:'mock',doneParts:[{number:1}]});
      assert.equal(options.timeout,17000);
      now+=17000;await options.progress(1,null);
      return {res:{headers:{etag:'saved'}}};
    },
  }});
  await storage.put('images/user/large',Buffer.alloc(892445),{deadline:now+90_000,httpMetadata:{contentType:'image/jpeg'}});
});

test('分块上传确认使用内容摘要，合并响应丢失不覆盖已保存文件，失败时清理分块', async () => {
  const bytes = Buffer.alloc(900000, 5), checkpoint = { uploadId: 'upload-two', doneParts: [] };
  let saved = true, aborted = 0, attempts = 0;
  const storage = createOssStorage({ env, client: {
    getBucketACL: async () => ({ acl: 'private' }),
    multipartUpload: async (key, body, options) => { attempts++; assert.equal(options.headers['x-oss-meta-sha256'], createHash('sha256').update(bytes).digest('hex')); await options.progress(0, checkpoint); throw Object.assign(new Error(), { name: 'ResponseTimeoutError' }); },
    head: async () => { if (!saved) throw { code: 'NoSuchKey' }; return { res: { headers: { etag: 'multipart-etag-4', 'content-length': String(bytes.length), 'content-type': 'image/gif', 'x-oss-meta-sha256': createHash('sha256').update(bytes).digest('hex') } } }; },
    abortMultipartUpload: async (key, id) => { assert.equal(key, 'ghost-studio/images/user/large'); assert.equal(id, checkpoint.uploadId); aborted++; },
  } });
  const options = { httpMetadata: { contentType: 'image/gif' } };
  assert.equal((await storage.put('images/user/large', bytes, options)).etag, 'multipart-etag-4');
  assert.equal(attempts, 1); assert.equal(aborted, 0);
  saved = false;
  await assert.rejects(storage.put('images/user/large', bytes, options), error => error.name === 'ResponseTimeoutError');
  assert.equal(attempts, 3); assert.equal(aborted, 1);
});

test('合并成功但响应与首次确认均丢失时仍能找回完整对象', async () => {
  const bytes = Buffer.alloc(900000, 6), checkpoint = { uploadId: 'already-completed', doneParts: [] };
  let attempts = 0, checks = 0;
  const storage = createOssStorage({ env, client: {
    getBucketACL: async () => ({ acl: 'private' }),
    multipartUpload: async (_, __, options) => { if (++attempts === 1) { await options.progress(0, checkpoint); throw { status: -2 }; } throw { code: 'NoSuchUpload', status: 404 }; },
    head: async () => { if (++checks === 1) throw { status: -2 }; return { res: { headers: { etag: 'completed-etag', 'content-length': String(bytes.length), 'content-type': 'image/gif', 'x-oss-meta-sha256': createHash('sha256').update(bytes).digest('hex') } } }; },
    abortMultipartUpload: async () => assert.fail('已完成对象不应取消'),
  } });
  assert.equal((await storage.put('images/user/completed', bytes, { httpMetadata: { contentType: 'image/gif' } })).etag, 'completed-etag');
  assert.equal(attempts, 2); assert.equal(checks, 2);
});

test('上传预算耗尽后不再续传，并保留有限清理时间', async t => {
  let now = Date.now(), attempts = 0, aborted = 0;
  t.mock.method(Date, 'now', () => now);
  const storage = createOssStorage({ env, client: {
    getBucketACL: async () => ({ acl: 'private' }),
    multipartUpload: async (_, __, options) => { attempts++; now += 2000; await options.progress(0.5, { uploadId: 'expired', doneParts: [] }); assert.fail('截止时间必须生效'); },
    abortMultipartUpload: async (_, id, options) => { assert.equal(id, 'expired'); assert.equal(options.timeout, 5000); aborted++; },
  } });
  await assert.rejects(storage.put('images/user/expired', Buffer.alloc(900000), { deadline: now + 1000, httpMetadata: { contentType: 'image/gif' } }), error => error.code === 'image_save_timeout');
  assert.equal(attempts, 1); assert.equal(aborted, 1);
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

test('OSS 直传表单仅允许短时写入指定的私有参考图，锁定路径、格式、大小和禁止覆盖', async () => {
  const storage = createOssStorage({ env });
  const grant = await storage.signReferenceUpload('agent-images/test-user/one', 'image/webp', 430864);
  assert.equal(grant.url, 'https://codingshen-image.oss-cn-shanghai.aliyuncs.com/');
  const { fields } = grant;
  assert.equal(fields.key, 'ghost-studio/agent-images/test-user/one');
  assert.equal(fields['x-oss-signature-version'], 'OSS4-HMAC-SHA256');
  assert.match(fields['x-oss-signature'], /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(grant).includes(env.OSS_ACCESS_KEY_SECRET), false);
  const policy = JSON.parse(Buffer.from(fields.policy, 'base64').toString());
  assert.ok(Date.parse(policy.expiration) > Date.now() && Date.parse(policy.expiration) <= Date.now() + 300_000);
  assert.ok(policy.conditions.some(c => c.bucket === env.OSS_BUCKET));
  assert.ok(policy.conditions.some(c => c.key === fields.key));
  for (const [key, value] of [['x-oss-object-acl', 'private'], ['x-oss-forbid-overwrite', 'true'], ['content-type', 'image/webp']]) {
    assert.equal(fields[key], value);
    assert.ok(policy.conditions.some(c => c[key] === value));
  }
  assert.ok(policy.conditions.some(c => c[0] === 'content-length-range' && c[1] === 430864 && c[2] === 430864));
  const analysis = storage.signReferenceUpload('analysis-images/test-user/task-one', 'image/jpeg', 128000);
  assert.equal(analysis.fields.key, 'ghost-studio/analysis-images/test-user/task-one');
  assert.equal(analysis.fields['x-oss-object-acl'], 'private');
  assert.equal(analysis.fields['x-oss-forbid-overwrite'], 'true');
  for (const key of ['agent-images/a/../b', 'images/a/b', 'agent-images/one']) {
    await assert.rejects(async () => storage.signReferenceUpload(key, 'image/png', 128));
  }
});
