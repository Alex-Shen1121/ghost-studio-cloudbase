import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { neon } from '@neondatabase/serverless';
import { createLegacyBlobStorage } from './legacy-blob-storage.mjs';
import { createOssStorage } from '../server/oss.mjs';
import { captureSnapshot, importSnapshot, verifySnapshot } from './migrate-records.mjs';
import { createDatabaseStorage, DATABASE_SCHEMA, MIGRATION_KEY } from '../server/database.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export async function copyImages(source, destination, keys) {
  let copied = 0, reused = 0, bytes = 0;
  for (const key of keys) {
    const original = await source.get(key); assert.ok(original, '旧图片缺失，停止迁移');
    const content = new Uint8Array(await new Response(original.body).arrayBuffer()), expected = hash(content);
    const existing = await destination.get(key);
    if (existing) {
      assert.equal(hash(Buffer.from(await new Response(existing.body).arrayBuffer())), expected, 'OSS 已有不同内容的同名图片，禁止覆盖');
      reused++;
    } else {
      await destination.put(key, content, { httpMetadata: { contentType: original.httpMetadata.contentType } });
      const saved = await destination.get(key); assert.ok(saved, '图片上传后未找到');
      assert.equal(hash(Buffer.from(await new Response(saved.body).arrayBuffer())), expected, '图片迁移校验失败');
      copied++;
    }
    bytes += content.byteLength;
  }
  return { copied, reused, bytes };
}

export async function migrateToOss(args = process.argv.slice(2)) {
  assert.ok(args.length === 2 && args[0] === '--backup', '用法：node scripts/migrate-to-oss.mjs --backup 受限备份文件路径');
  assert.equal(process.env.STORAGE_MAINTENANCE, '1', '请先将正式网站设为维护状态并等待旧任务结束');
  assert.ok(process.env.DATABASE_URL, '缺少数据库连接');
  const location = resolve(args[1]), source = createLegacyBlobStorage(), destination = createOssStorage(), sql = neon(process.env.DATABASE_URL);
  await destination.ready();
  let snapshot;
  try {
    const info = await stat(location); assert.equal(info.mode & 0o077, 0, '备份文件权限须为 600');
    snapshot = JSON.parse(await readFile(location, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    snapshot = await captureSnapshot(source);
    await mkdir(dirname(location), { recursive: true, mode: 0o700 });
    await writeFile(location, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600 });
  }
  assert.ok(Array.isArray(snapshot.imageKeys) && snapshot.imageKeys.length === snapshot.images, '备份缺少完整图片清单');
  // 先复制并核验全部图片，再允许数据库进入就绪状态。
  const images = await copyImages(source, destination, snapshot.imageKeys);
  const current = await captureSnapshot(source);
  assert.deepEqual(current.records, snapshot.records, '旧记录发生变化，请重新备份');
  assert.deepEqual(current.imageKeys, snapshot.imageKeys, '旧图片清单发生变化，请重新备份');
  await sql.query(DATABASE_SCHEMA);
  const database = createDatabaseStorage(sql), existing = await database.get(MIGRATION_KEY);
  const records = existing ? await verifySnapshot(sql, snapshot) : await importSnapshot(sql, snapshot);
  console.log(JSON.stringify({ 图片迁移: images, 记录迁移: records, 旧数据已删除: false }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  migrateToOss().catch(error => {
    console.error('完整迁移未完成：', error.code || error.name, error.name === 'AssertionError' ? error.message.split('\n')[0] : '请检查旧 Blob 读取权限、OSS 权限及数据库连接。');
    process.exitCode = 1;
  });
}
