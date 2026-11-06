import { ApiError } from './errors.mjs';

export const MIGRATION_KEY = 'system/blob-migration.json';
export const DATABASE_SCHEMA = `CREATE TABLE IF NOT EXISTS ghost_records (
  path text COLLATE "C" PRIMARY KEY,
  value jsonb NOT NULL,
  etag text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (right(path, 5) = '.json')
)`;

function recordKey(key) {
  if (typeof key !== 'string' || !key.endsWith('.json') || key.includes('\0') || key.length > 1024) throw new Error('结构化记录路径不正确');
  return key;
}

// 保留现有存储接口与记录标识，用数据库原子条件写入延续账号和并发保护。
export function createDatabaseStorage(sql) {
  const query = (text, values = []) => sql.query(text, values, { fetchOptions: { signal: AbortSignal.timeout(15000) } });
  return {
    async get(key) {
      const [row] = await query('SELECT value, etag FROM ghost_records WHERE path = $1', [recordKey(key)]);
      if (!row) return null;
      const text = JSON.stringify(row.value);
      return { etag: row.etag, size: Buffer.byteLength(text), httpMetadata: { contentType: 'application/json' }, body: new Response(text).body, json: async () => structuredClone(row.value) };
    },
    async put(key, text, options = {}) {
      recordKey(key);
      if (typeof text !== 'string') throw new Error('数据库仅接收 JSON 记录');
      const value = JSON.stringify(JSON.parse(text)), etag = crypto.randomUUID();
      const condition = options.onlyIf || {};
      let rows;
      if (condition.etagDoesNotMatch === '*') {
        rows = await query('INSERT INTO ghost_records (path, value, etag) VALUES ($1, $2::jsonb, $3) ON CONFLICT (path) DO NOTHING RETURNING etag', [key, value, etag]);
      } else if (condition.etagMatches) {
        rows = await query('UPDATE ghost_records SET value = $2::jsonb, etag = $3, updated_at = now() WHERE path = $1 AND etag = $4 RETURNING etag', [key, value, etag, condition.etagMatches]);
      } else {
        rows = await query('INSERT INTO ghost_records (path, value, etag) VALUES ($1, $2::jsonb, $3) ON CONFLICT (path) DO UPDATE SET value = EXCLUDED.value, etag = EXCLUDED.etag, updated_at = now() RETURNING etag', [key, value, etag]);
      }
      return rows[0] || null;
    },
    async delete(keys) {
      const paths = (Array.isArray(keys) ? keys : [keys]).map(recordKey);
      if (paths.length) await query('DELETE FROM ghost_records WHERE path = ANY($1::text[])', [paths]);
    },
    async list({ prefix = '', limit = 200, cursor }) {
      if (typeof prefix !== 'string' || prefix.length > 1024 || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new ApiError(400, 'invalid_page', '列表参数不正确。');
      let after = null;
      if (cursor) {
        try {
          const value = JSON.parse(Buffer.from(cursor, 'base64url').toString());
          if (value.prefix !== prefix || typeof value.after !== 'string' || !value.after.startsWith(prefix)) throw new Error();
          after = recordKey(value.after);
        } catch { throw new ApiError(400, 'invalid_cursor', '列表位置已失效，请重新加载。'); }
      }
      const rows = await query('SELECT path FROM ghost_records WHERE starts_with(path, $1) AND ($2::text IS NULL OR path > $2) ORDER BY path LIMIT $3', [prefix, after, limit + 1]);
      const truncated = rows.length > limit, objects = rows.slice(0, limit).map(row => ({ key: row.path }));
      return { objects, truncated, cursor: truncated ? Buffer.from(JSON.stringify({ prefix, after: objects.at(-1).key })).toString('base64url') : undefined };
    },
  };
}
