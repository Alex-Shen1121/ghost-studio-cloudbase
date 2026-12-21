import { neon } from '@neondatabase/serverless';
import { createDatabaseStorage } from './database.mjs';
import { createOssStorage, imageKey } from './oss.mjs';
import { ApiError } from './errors.mjs';
import { createCloudBaseStorage, isCloudBaseNativeConfigured } from './cloudbase-storage.mjs';
export { imageKey } from './oss.mjs';

// 业务数据由 PostgreSQL 持久化，图片二进制仅交给 OSS。
export function createApplicationStorage({ databaseUrl = process.env.DATABASE_URL, records, images = createOssStorage() } = {}) {
  const native = !records && isCloudBaseNativeConfigured();
  const cloudBase = native ? createCloudBaseStorage() : null;
  const resolvedImages = native ? cloudBase.images : images;
  let verified = false;
  const database = () => {
    if (!records && !native && !databaseUrl) throw new ApiError(503, 'storage_unavailable', '存储服务尚未配置完成。');
    if (native) return cloudBase.database;
    return records ||= createDatabaseStorage(neon(databaseUrl));
  };
  async function ready() {
    if (verified) return;
    try {
      await database().ready();
      verified = true;
    } catch { throw new ApiError(503, 'storage_migration_pending', '存储升级尚未完成，请稍后再试。'); }
  }
  const storeFor = key => {
    if (imageKey(key)) return resolvedImages;
    if (!key.endsWith('.json')) throw new Error('不支持的存储路径');
    return database();
  };
  return {
    ready,
    get accounts() { return database().accounts; },
    get invites() { return database().invites; },
    get projects() { return database().projects; },
    get tasks() { return database().tasks; },
    get works() { return database().works; },
    get history() { return database().history; },
    get posts() { return database().posts; },
    get statistics() { return database().statistics; },
    signReferenceUpload: resolvedImages.signReferenceUpload,
    async get(key) { await ready(); return storeFor(key).get(key); },
    async put(key, value, options) {
      await ready();
      if (imageKey(key) && !options?.httpMetadata?.contentType?.startsWith('image/')) throw new Error('图片存储仅接收图片文件');
      return storeFor(key).put(key, value, options);
    },
    async list(options) { await ready(); return (imageKey(options.prefix || '') ? resolvedImages : database()).list(options); },
    async delete(keys) {
      await ready();
      const paths = Array.isArray(keys) ? keys : [keys];
      paths.forEach(storeFor);
      const media = paths.filter(imageKey), data = paths.filter(key => !imageKey(key));
      // 图片删除失败时保留作品记录，用户仍可重试。
      if (media.length) await resolvedImages.delete(media);
      if (data.length) await database().delete(data);
    },
  };
}
