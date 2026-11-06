import test from 'node:test';
import assert from 'node:assert/strict';
import { BlobPreconditionFailedError } from '@vercel/blob';
import { createLegacyBlobStorage as createStorage } from '../scripts/legacy-blob-storage.mjs';
import { createApplicationStorage } from '../server/storage.mjs';
import { MIGRATION_KEY } from '../server/database.mjs';

test('私有存储读取绕过缓存，保留内容类型和条件写入凭据', async () => {
  const bucket = createStorage({
    get: async (key, options) => {
      assert.equal(key, 'works/one.json');
      assert.deepEqual(options, { access: 'private', useCache: false, headers: { 'Accept-Encoding': 'identity' } });
      return { statusCode: 200, blob: { etag: 'version-1', contentType: 'application/json' }, stream: new Response('{"favorite":true}').body };
    },
  });
  const file = await bucket.get('works/one.json');
  assert.equal(file.etag, 'version-1');
  assert.equal(file.httpMetadata.contentType, 'application/json');
  assert.deepEqual(await file.json(), { favorite: true });
});

test('较大的 JSON 取原始表示，保留可用于条件写入的强 ETag', async () => {
  const strong = '"original-version"';
  const content = JSON.stringify({ users: Array.from({ length: 10 }, (_, i) => ({ id: i, name: '测试账户'.repeat(20) })) });
  const bucket = createStorage({
    get: async (key, options) => ({ statusCode: 200, blob: { etag: options.headers?.['Accept-Encoding'] === 'identity' ? strong : 'W/' + strong, contentType: 'application/json', size: Buffer.byteLength(content) }, stream: new Response(content).body }),
    put: async (key, value, options) => { if (options.ifMatch !== strong) throw new BlobPreconditionFailedError(); return { etag: '"updated-version"' }; },
  });
  const file = await bucket.get('auth/accounts.json');
  assert.equal(file.size, Buffer.byteLength(content));
  const data = await file.json();data.users.pop();
  const saved = await bucket.put('auth/accounts.json', JSON.stringify(data), { onlyIf: { etagMatches: file.etag } });
  assert.ok(saved);
});

test('创建和更新锁分别使用禁止覆盖与 ETag 比对，冲突不覆盖已有对象', async () => {
  let captured;
  const bucket = createStorage({
    put: async (key, value, options) => { captured = options; return { etag: 'version-2' }; },
  });
  await bucket.put('jobs/new', '{}', { onlyIf: { etagDoesNotMatch: '*' } });
  assert.equal(captured.allowOverwrite, false);
  assert.equal(captured.addRandomSuffix, false);
  assert.equal(captured.access, 'private');
  await bucket.put('locks/one', '{}', { onlyIf: { etagMatches: 'version-1' } });
  assert.equal(captured.ifMatch, 'version-1');
  const conflict = createStorage({ put: async () => { throw new BlobPreconditionFailedError(); } });
  assert.equal(await conflict.put('locks/one', '{}', { onlyIf: { etagMatches: 'old' } }), null);
  const exists = createStorage({
    put: async () => { throw new Error('对象已存在'); },
    get: async () => ({ stream: new Response('{}').body }),
  });
  assert.equal(await exists.put('jobs/new', '{}', { onlyIf: { etagDoesNotMatch: '*' } }), null);
});

test('作品列表保留分页游标，读取和写入故障不会伪装成成功', async () => {
  const bucket = createStorage({
    list: async options => { assert.equal(options.cursor, 'next'); return { blobs: [{ pathname: 'works/one.json' }], hasMore: true, cursor: 'next-2' }; },
    get: async () => null,
  });
  assert.deepEqual(await bucket.list({ prefix: 'works/', limit: 200, cursor: 'next' }), { objects: [{ key: 'works/one.json' }], truncated: true, cursor: 'next-2' });
  assert.equal(await bucket.get('missing'), null);
});

test('迁移未完成时拒绝切换，不能退回旧存储或初始化空账户', async () => {
  const bucket = createApplicationStorage({ records: { get: async () => null }, images: { get: async () => assert.fail('不得读取旧账户') } });
  await assert.rejects(bucket.get('auth/accounts.json'), error => error.code === 'storage_migration_pending');
});

test('数据库承担元数据和列表，图片写入与删除独立分流', async () => {
  const reads = [], writes = [], deletes = [];
  const records = {
    get: async key => { reads.push(key); return { json: async () => key === MIGRATION_KEY ? { state: 'ready' } : { users: [] } }; },
    put: async key => { writes.push(key); return { etag: 'new' }; },
    list: async options => { assert.equal(options.prefix, 'works/'); return { objects: [], truncated: false }; },
    delete: async keys => deletes.push(...keys),
  };
  let failDelete = true;
  const bucket = createApplicationStorage({ records, images: createStorage({
    get: async (key, options) => { assert.equal(key, 'images/owner/one'); assert.equal(options.useCache, true); return { statusCode: 200, blob: { etag: 'image', size: 1, contentType: 'image/jpeg' }, stream: new Response('x').body }; },
    put: async key => { assert.equal(key, 'images/owner/two'); return { etag: 'image' }; },
    del: async keys => { assert.deepEqual(keys, ['images/owner/one']); if (failDelete) throw new Error('图片存储暂停'); },
  }) });
  await bucket.get('auth/accounts.json'); await bucket.list({ prefix: 'works/' });
  await bucket.put('jobs/owner/job.json', '{}'); assert.deepEqual(writes, ['jobs/owner/job.json']);
  await bucket.put('images/owner/two', new Uint8Array([1]), { httpMetadata: { contentType: 'image/jpeg' } });
  await assert.rejects(bucket.put('images/owner/two', '{}', { httpMetadata: { contentType: 'application/json' } }));
  await (await bucket.get('images/owner/one')).body.cancel();
  await assert.rejects(bucket.delete(['works/owner/one.json', 'images/owner/one']), /图片存储暂停/); assert.equal(deletes.length, 0);
  failDelete = false; await bucket.delete(['works/owner/one.json', 'images/owner/one']); assert.deepEqual(deletes, ['works/owner/one.json']);
  assert.equal(reads.filter(key => key === MIGRATION_KEY).length, 1);
});
