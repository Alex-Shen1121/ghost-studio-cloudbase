import { neon } from '@neondatabase/serverless';
import { createDatabaseStorage, MIGRATION_KEY } from './database.mjs';
import { createOssStorage, imageKey } from './oss.mjs';
import { ApiError } from './errors.mjs';
export { imageKey } from './oss.mjs';

// 正式服务只访问 PostgreSQL 与 OSS；Blob 仅由离线迁移脚本读取。
export function createApplicationStorage({ databaseUrl = process.env.DATABASE_URL, records, images = createOssStorage() } = {}) {
  let verified = false;
  const database = () => {
    if (!records && !databaseUrl) throw new ApiError(503, 'storage_unavailable', '存储服务尚未配置完成。');
    return records ||= createDatabaseStorage(neon(databaseUrl));
  };
  async function ready() {
    if (verified) return;
    try {
      const file = await database().get(MIGRATION_KEY), migration = file && await file.json();
      if (migration?.state !== 'ready' || !await database().get('auth/accounts.json')) throw new Error('迁移未完成');
      verified = true;
    } catch { throw new ApiError(503, 'storage_migration_pending', '存储升级尚未完成，请稍后再试。'); }
  }
  const storeFor = key => {
    if (imageKey(key)) return images;
    if (!key.endsWith('.json')) throw new Error('不支持的存储路径');
    return database();
  };
  return {
    ready,
    async get(key) { await ready(); return storeFor(key).get(key); },
    async put(key, value, options) {
      await ready();
      if (imageKey(key) && !options?.httpMetadata?.contentType?.startsWith('image/')) throw new Error('图片存储仅接收图片文件');
      return storeFor(key).put(key, value, options);
    },
    async list(options) { await ready(); return (imageKey(options.prefix || '') ? images : database()).list(options); },
    async delete(keys) {
      await ready();
      const paths = Array.isArray(keys) ? keys : [keys];
      paths.forEach(storeFor);
      const media = paths.filter(imageKey), data = paths.filter(key => !imageKey(key));
      // 图片删除失败时保留作品记录，用户仍可重试。
      if (media.length) await images.delete(media);
      if (data.length) await database().delete(data);
    },
  };
}
