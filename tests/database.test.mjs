import test from 'node:test';
import assert from 'node:assert/strict';
import { neon } from '@neondatabase/serverless';
import { createDatabaseStorage, DATABASE_SCHEMA, MIGRATION_KEY } from '../server/database.mjs';
import { createApplicationStorage } from '../server/storage.mjs';
import { handleApi } from '../server/api.mjs';
import { reserveTask } from '../server/tasks.mjs';
import { captureSnapshot, importSnapshot, cleanupSnapshot } from '../scripts/migrate-records.mjs';

class Source {
  values = new Map(); version = 0;
  async get(key) { const row = this.values.get(key); return row ? { etag: row.etag, json: async () => JSON.parse(row.text), body: new Response(row.text).body } : null; }
  async put(key, text, options = {}) {
    const old = this.values.get(key);
    if (options.onlyIf?.etagDoesNotMatch === '*' && old || options.onlyIf?.etagMatches && old?.etag !== options.onlyIf.etagMatches) return null;
    const row = { text, etag: String(++this.version) }; this.values.set(key, row); return { etag: row.etag };
  }
  async list({ prefix }) { return { objects: [...this.values.keys()].filter(key => key.startsWith(prefix)).map(key => ({ key })), truncated: false }; }
  async delete(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) this.values.delete(key); }
}

test('旧存储被暂停或缺少管理员时，导出失败且不修改原数据', async () => {
  const source = new Source(); await source.put('works/one.json', '{}');
  await assert.rejects(captureSnapshot(source), /原账户与管理员/);
  assert.equal(source.values.size, 1);
  await assert.rejects(captureSnapshot({ list: async () => { throw new Error('403 Forbidden'); } }), /403/);
});

test('真实 PostgreSQL 校验迁移、原账号登录、原子并发及旧数据清理', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.match(url.pathname, /^\/ghost_studio_test_[a-f0-9]+$/, '仅允许隔离的临时测试库');
  const sql = neon(url.toString()), records = createDatabaseStorage(sql);
  await sql.query(DATABASE_SCHEMA);
  const [{ count }] = await sql.query('SELECT count(*)::int AS count FROM ghost_records'); assert.equal(count, 0);
  const source = new Source(), password = 'test-password-' + crypto.randomUUID();
  const env = { BUCKET: source, INVITE_CODE: 'migration-test-only', SESSION_SECRET: crypto.randomUUID(), ADMIN_INITIAL_PASSWORD: password };
  const request = (path, body, cookie) => new Request('https://ghost-studio.test/api/' + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const signup = await handleApi(request('auth/register', { username: 'migration_user', password, inviteCode: env.INVITE_CODE }), env);
  assert.equal(signup.status, 200); const cookie = signup.headers.get('set-cookie').split(';')[0], account = await signup.json();
  await source.put(`jobs/${account.user.id}/old-job.json`, JSON.stringify({ id: 'old-job', state: 'done', model: 'gpt-image-2.6-flare', prompt: '迁移前的提示词', workIds: [], started: 1, completed: 2 }));
  await source.put(`images/${account.user.id}/old-image`, '图片测试内容');
  const snapshot = await captureSnapshot(source);

  await t.test('导入后逐条内容一致，旧登录态与密码继续有效', async () => {
    const result = await importSnapshot(sql, snapshot); assert.equal(result.records, snapshot.records.length);
    const bucket = createApplicationStorage({ backend: 'postgres', records, client: { get: async () => assert.fail('账户或任务不应读取 Blob') } });
    const migrated = { ...env, BUCKET: bucket };
    const session = await handleApi(request('session', null, cookie), migrated); assert.equal(session.status, 200);
    assert.equal((await session.json()).user.id, account.user.id);
    const login = await handleApi(request('auth/login', { username: 'migration_user', password }), migrated); assert.equal(login.status, 200);
    assert.equal((await login.json()).user.id, account.user.id);
    assert.equal((await handleApi(request('admin/accounts', null, cookie), migrated)).status, 403);
    const tasks = await handleApi(request('tasks', null, cookie), migrated); assert.equal(tasks.status, 200);
    assert.equal((await tasks.json()).tasks[0].model, 'gpt-image-2.6-flare');
    await assert.rejects(importSnapshot(sql, snapshot), /数据库非空/);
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

  await t.test('旧记录被修改时停止清理，正常清理后只保留图片', async () => {
    const changed = new Source(); for (const [key, value] of source.values) changed.values.set(key, structuredClone(value));
    changed.values.get('auth/accounts.json').etag = 'changed';
    await assert.rejects(cleanupSnapshot(changed, records, snapshot), /仍在写入/);
    assert.equal(changed.values.size, source.values.size);
    const result = await cleanupSnapshot(source, records, snapshot); assert.equal(result.remainingRecords, 0);
    assert.equal(source.values.size, 1); assert.ok([...source.values.keys()][0].startsWith('images/'));
    assert.equal((await (await records.get(MIGRATION_KEY)).json()).state, 'ready');
  });
});
