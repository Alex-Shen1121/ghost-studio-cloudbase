import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { neon } from '@neondatabase/serverless';
import { createLegacyBlobStorage as createStorage } from './legacy-blob-storage.mjs';
import { imageKey } from '../server/oss.mjs';
import { createDatabaseStorage, DATABASE_SCHEMA, MIGRATION_KEY } from '../server/database.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const manifest = snapshot => snapshot.records.map(({ key, etag }) => ({ key, etag }));

async function pages(source) {
  const keys = []; let cursor;
  do {
    const page = await source.list({ prefix: '', limit: 1000, ...(cursor ? { cursor } : {}) });
    keys.push(...page.objects.map(row => row.key)); cursor = page.truncated ? page.cursor : null;
  } while (cursor);
  return keys.sort();
}

export async function captureSnapshot(source) {
  const keys = await pages(source), records = [];
  for (const key of keys.filter(key => !imageKey(key))) {
    assert.ok(key.endsWith('.json'), '发现未知类型的旧文件，停止迁移');
    const file = await source.get(key); assert.ok(file, '读取期间有记录被删除，停止迁移');
    records.push({ key, etag: file.etag, value: await file.json() });
  }
  const accounts = records.find(row => row.key === 'auth/accounts.json')?.value;
  assert.ok(accounts?.users?.some(user => user.role === 'admin'), '未读到原账户与管理员，禁止切换为空数据库');
  assert.ok(!records.some(({ key, value }) => key.startsWith('jobs/') && ['queued', 'running', 'saving'].includes(value.state) && !(value.analysisMode === 'background' && value.responseId) && (value.expires || value.started + 330000) > Date.now()), '仍有生图或提交中的任务，请等待完成后迁移');
  // 维护期间再次核对目录与版本，避免导出到一半时混入新写入。
  assert.deepEqual(await pages(source), keys, '旧存储目录发生变化，请重新迁移');
  for (const row of records) {
    const file = await source.get(row.key); assert.equal(file?.etag, row.etag, '旧记录发生变化，请重新迁移');
    await file.body?.cancel();
  }
  const imageKeys = keys.filter(imageKey);
  return { version: 1, id: crypto.randomUUID(), capturedAt: Date.now(), images: imageKeys.length, imageKeys, records };
}

function validateSnapshot(snapshot) {
  assert.equal(snapshot.version, 1, '备份版本不正确');
  assert.ok(typeof snapshot.id === 'string' && Array.isArray(snapshot.records) && snapshot.records.length, '备份内容不完整');
  assert.equal(new Set(snapshot.records.map(row => row.key)).size, snapshot.records.length, '备份存在重复路径');
  assert.ok(snapshot.records.every(row => typeof row.key === 'string' && row.key.endsWith('.json') && !imageKey(row.key) && row.key !== MIGRATION_KEY && typeof row.etag === 'string'), '备份路径或版本信息不正确');
  assert.ok(snapshot.records.find(row => row.key === 'auth/accounts.json')?.value?.users?.some(user => user.role === 'admin'), '备份缺少原管理员');
}

export async function importSnapshot(sql, snapshot) {
  validateSnapshot(snapshot);
  await sql.query(DATABASE_SCHEMA);
  const marker = { state: 'imported', snapshotId: snapshot.id, snapshotHash: digest(snapshot), count: snapshot.records.length, manifest: manifest(snapshot) };
  // 一次事务导入，已有数据库不覆盖；校验完成前不会标记为可上线。
  await sql.transaction([
    sql.query('LOCK TABLE ghost_records IN EXCLUSIVE MODE'),
    sql.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM ghost_records) THEN RAISE EXCEPTION '数据库非空，禁止覆盖原记录'; END IF; END $$"),
    sql.query('INSERT INTO ghost_records (path, value, etag) SELECT key, value, etag FROM jsonb_to_recordset($1::jsonb) AS records(key text, value jsonb, etag text)', [JSON.stringify(snapshot.records)]),
    sql.query('INSERT INTO ghost_records (path, value, etag) VALUES ($1, $2::jsonb, $3)', [MIGRATION_KEY, JSON.stringify(marker), crypto.randomUUID()]),
  ]);
  return verifySnapshot(sql, snapshot);
}

export async function verifySnapshot(sql, snapshot) {
  validateSnapshot(snapshot);
  const database = createDatabaseStorage(sql), file = await database.get(MIGRATION_KEY), marker = file && await file.json();
  assert.equal(marker?.snapshotHash, digest(snapshot), '数据库与备份不属于同一次迁移');
  const [{ count }] = await sql.query('SELECT count(*)::int AS count FROM ghost_records');
  assert.equal(count, snapshot.records.length + 1, '记录总数不一致');
  for (const row of snapshot.records) {
    const saved = await database.get(row.key); assert.ok(saved, '数据库缺少旧记录');
    assert.deepEqual(await saved.json(), row.value, '迁移内容校验不一致');
  }
  assert.ok(await database.put(MIGRATION_KEY, JSON.stringify({ ...marker, state: 'ready', verifiedAt: Date.now() }), { onlyIf: { etagMatches: file.etag } }), '迁移状态被其他进程修改');
  return { records: snapshot.records.length, images: snapshot.images, state: 'ready' };
}

export async function cleanupSnapshot(source, database, snapshot) {
  validateSnapshot(snapshot);
  const file = await database.get(MIGRATION_KEY), marker = file && await file.json();
  assert.ok(marker?.state === 'ready' && marker.snapshotHash === digest(snapshot), '尚未完成迁移校验，禁止删除旧记录');
  assert.deepEqual(marker.manifest, manifest(snapshot), '迁移清单与备份不一致');
  const keys = [];
  for (const row of snapshot.records) {
    const old = await source.get(row.key);
    if (!old) continue;
    assert.equal(old.etag, row.etag, '旧系统仍在写入，停止清理');
    await old.body?.cancel(); keys.push(row.key);
  }
  if (keys.length) await source.delete(keys);
  return { removed: keys.length, remainingRecords: (await pages(source)).filter(key => !imageKey(key)).length };
}

export async function runMigration(args = process.argv.slice(2)) {
  const [mode, location] = args;
  assert.ok(['--backup', '--verify', '--cleanup'].includes(mode) && location && args.length === 2, '用法：node scripts/migrate-records.mjs --backup|--verify|--cleanup 受限备份文件路径');
  assert.ok(process.env.DATABASE_URL, '缺少 DATABASE_URL');
  assert.equal(process.env.STORAGE_MAINTENANCE, '1', '请先将正式网站设为维护状态，确认旧任务结束后再迁移');
  const sql = neon(process.env.DATABASE_URL), source = createStorage(), path = resolve(location);
  let result;
  if (mode === '--backup') {
    const snapshot = await captureSnapshot(source);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600 });
    result = await importSnapshot(sql, snapshot);
  } else {
    assert.equal((await stat(path)).mode & 0o077, 0, '备份文件必须仅当前用户可读取，请先设置权限为 600');
    const snapshot = JSON.parse(await readFile(path, 'utf8'));
    result = mode === '--verify' ? await verifySnapshot(sql, snapshot) : await cleanupSnapshot(source, createDatabaseStorage(sql), snapshot);
  }
  console.log(JSON.stringify({ 迁移结果: result }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runMigration().catch(error => {
    console.error('迁移未完成：', error.code || error.name, error.name === 'AssertionError' ? error.message.split('\n')[0] : '请检查数据库、旧存储权限及网络；原数据未自动覆盖。');
    process.exitCode = 1;
  });
}
