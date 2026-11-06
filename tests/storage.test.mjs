import test from 'node:test';
import assert from 'node:assert/strict';
import { createApplicationStorage } from '../server/storage.mjs';
import { MIGRATION_KEY } from '../server/database.mjs';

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
  const bucket = createApplicationStorage({ records, images: {
    get: async key => { assert.equal(key, 'images/owner/one'); return { body: new Response('x').body }; },
    put: async key => { assert.equal(key, 'images/owner/two'); return { etag: 'image' }; },
    delete: async keys => { assert.deepEqual(keys, ['images/owner/one']); if (failDelete) throw new Error('图片存储暂停'); },
  } });
  await bucket.get('auth/accounts.json'); await bucket.list({ prefix: 'works/' });
  await bucket.put('jobs/owner/job.json', '{}'); assert.deepEqual(writes, ['jobs/owner/job.json']);
  await bucket.put('images/owner/two', new Uint8Array([1]), { httpMetadata: { contentType: 'image/jpeg' } });
  await assert.rejects(bucket.put('images/owner/two', '{}', { httpMetadata: { contentType: 'application/json' } }));
  await (await bucket.get('images/owner/one')).body.cancel();
  await assert.rejects(bucket.delete(['works/owner/one.json', 'images/owner/one']), /图片存储暂停/); assert.equal(deletes.length, 0);
  failDelete = false; await bucket.delete(['works/owner/one.json', 'images/owner/one']); assert.deepEqual(deletes, ['works/owner/one.json']);
  assert.equal(reads.filter(key => key === MIGRATION_KEY).length, 1);
});
