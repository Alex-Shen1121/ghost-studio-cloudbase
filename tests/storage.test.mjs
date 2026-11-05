import test from 'node:test';
import assert from 'node:assert/strict';
import { BlobPreconditionFailedError } from '@vercel/blob';
import { createStorage } from '../server/storage.mjs';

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
