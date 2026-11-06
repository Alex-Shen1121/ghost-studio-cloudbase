import test from 'node:test';
import assert from 'node:assert/strict';
import { neon } from '@neondatabase/serverless';
import { createDatabaseStorage, DATABASE_SCHEMA, MIGRATION_KEY } from '../server/database.mjs';
import { createApplicationStorage } from '../server/storage.mjs';
import { handleApi } from '../server/api.mjs';
import { reserveTask } from '../server/tasks.mjs';
import { initializeFreshDatabase } from '../scripts/initialize-database.mjs';
import { createInitialAdministrator } from '../server/accounts.mjs';

test('真实 PostgreSQL 校验新账户、原子并发与分页隔离', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.match(url.pathname, /^\/ghost_studio_test_[a-f0-9]+$/, '仅允许隔离的临时测试库');
  const sql = neon(url.toString()), records = createDatabaseStorage(sql);
  await sql.query(DATABASE_SCHEMA);
  const [{ count }] = await sql.query('SELECT count(*)::int AS count FROM ghost_records'); assert.equal(count, 0);
  const password = 'test-only-' + crypto.randomUUID(), admin = await createInitialAdministrator('new_admin', password);
  const env = { BUCKET: records, INVITE_CODE: 'old-invite-must-not-import', SESSION_SECRET: crypto.randomUUID() };
  const request = (path, body, cookie) => new Request('https://ghost-studio.test/api/' + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const account = { user: admin };
  await t.test('全新管理员可登录，凭据哈希保存，旧邀请码不会导入', async () => {
    assert.equal(JSON.stringify(admin).includes(password), false);
    await initializeFreshDatabase(sql, admin);
    assert.equal((await (await records.get(MIGRATION_KEY)).json()).mode, 'fresh');
    assert.deepEqual((await (await records.get('settings/invites.json')).json()).invites, []);
    const bucket = createApplicationStorage({ records, images: { get: async () => assert.fail('账户不应读取图片') } });
    const login = await handleApi(request('auth/login', { username: admin.username, password }), { ...env, BUCKET: bucket });
    assert.equal(login.status, 200); const result = await login.json(); assert.equal(result.role, 'admin'); assert.equal(result.user.mustChangePassword, true);
    const session = await handleApi(request('session', null, login.headers.get('set-cookie').split(';')[0]), { ...env, BUCKET: bucket });
    assert.equal((await session.json()).authenticated, true);
    await assert.rejects(initializeFreshDatabase(sql, admin), /数据库非空/);
  });

  await t.test('数据库条件写入确保只允许一个创建者和三个生成名额', async () => {
    const created = await Promise.all(Array.from({ length: 8 }, () => records.put('tests/atomic.json', '{"count":1}', { onlyIf: { etagDoesNotMatch: '*' } })));
    assert.equal(created.filter(Boolean).length, 1);
    const file = await records.get('tests/atomic.json');
    const changed = await Promise.all(Array.from({ length: 6 }, (_, i) => records.put('tests/atomic.json', JSON.stringify({ count: i }), { onlyIf: { etagMatches: file.etag } })));
    assert.equal(changed.filter(Boolean).length, 1);
    const outcomes = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => reserveTask(records, account.user.id, 'migration-request-' + i)));
    const admitted = outcomes.filter(row => row.status === 'fulfilled'); assert.equal(admitted.length, 3);
    assert.ok(outcomes.filter(row => row.status === 'rejected').every(row => row.reason.code === 'task_limit'));
    for (const row of admitted) await row.value();
  });

  await t.test('列表分页按前缀隔离，恶意游标和路径不能改变 SQL', async () => {
    await records.put("tests/pages/a'quote.json", '{"label":"中文"}'); await records.put('tests/pages/b.json', '{}');
    const first = await records.list({ prefix: 'tests/pages/', limit: 1 }); assert.equal(first.truncated, true);
    const next = await records.list({ prefix: 'tests/pages/', limit: 1, cursor: first.cursor }); assert.equal(next.truncated, false); assert.notEqual(first.objects[0].key, next.objects[0].key);
    await assert.rejects(records.list({ prefix: 'auth/', cursor: first.cursor }), error => error.code === 'invalid_cursor');
    await assert.rejects(records.list({ prefix: 'auth/', cursor: 'invalid' }), error => error.code === 'invalid_cursor');
    assert.equal((await records.get("tests/pages/a'quote.json")).httpMetadata.contentType, 'application/json');
    await records.delete([first.objects[0].key, next.objects[0].key]); assert.equal((await records.list({ prefix: 'tests/pages/' })).objects.length, 0);
  });

});
