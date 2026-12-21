import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { neon } from '@neondatabase/serverless';
import { createInitialAdministrator } from '../server/accounts.mjs';
import { importLegacyRecords } from './migrate-business-tables.mjs';
import { createCloudBaseSql } from '../server/cloudbase-storage.mjs';

export async function initializeFreshDatabase(sql, administrator) {
  assert.equal(administrator.role, 'admin');
  assert.ok(administrator.password?.hash && administrator.mustChangePassword);
  await importLegacyRecords(sql, [
    { path: 'auth/accounts.json', value: { schema: 1, revision: crypto.randomUUID(), users: [administrator] }, etag: crypto.randomUUID() },
    { path: 'settings/invites.json', value: { schema: 1, revision: crypto.randomUUID(), updatedAt: Date.now(), invites: [] }, etag: crypto.randomUUID() },
  ]);
  return { username: administrator.username, accountId: administrator.id, initialInvites: 0 };
}

export async function initializeDatabase(args = process.argv.slice(2)) {
  assert.ok(args.length === 2 && args[0] === '--credentials', '用法：node scripts/initialize-database.mjs --credentials 受限凭据文件路径');
  assert.equal(process.env.CONFIRM_FRESH_START, '1', '仅在用户明确同意重建账户后设置 CONFIRM_FRESH_START=1');
  assert.ok(process.env.CLOUDBASE_NATIVE === '1' || process.env.DATABASE_URL, '缺少数据库连接');
  const sql = process.env.CLOUDBASE_NATIVE === '1' ? createCloudBaseSql() : neon(process.env.DATABASE_URL);
  if (process.env.CLOUDBASE_NATIVE === '1') {
    const [row] = await sql.query('SELECT count(*)::integer AS accounts FROM accounts');
    assert.equal(Number(row?.accounts || 0), 0, 'CloudBase 数据库已有账户，禁止覆盖');
  } else {
    const tables = await sql.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('accounts','ghost_records')");
    assert.equal(tables.length, 0, '数据库已有账户结构，禁止覆盖');
  }
  const name = process.env.ADMIN_USERNAME || 'admin', password = randomBytes(24).toString('base64url');
  const admin = await createInitialAdministrator(name, password), location = resolve(args[1]);
  await mkdir(dirname(location), { recursive: true, mode: 0o700 });
  // 先安全保存凭据，避免事务提交后网络中断导致管理员无法取得初始密码。
  await writeFile(location, `Ghost Studio 新管理员登录资料\n\n网站：https://image.codingshen.top\n用户名：${admin.username}\n临时密码：${password}\n\n首次登录后请修改密码。\n此账户属于重新建立的账户系统，旧账户和图片未导入。\n`, { flag: 'wx', mode: 0o600 });
  const result = await initializeFreshDatabase(sql, admin);
  console.log(JSON.stringify({ 初始化结果: result, 凭据已保存: true, 旧Blob已修改: false }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  initializeDatabase().catch(error => { console.error('初始化未确认：', error.code || error.name, '请核验数据库与受限凭据文件，禁止覆盖现有账户。'); process.exitCode = 1; });
}
