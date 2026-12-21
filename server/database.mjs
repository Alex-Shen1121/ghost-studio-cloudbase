import { ApiError } from './errors.mjs';
import { DATABASE_SCHEMA, SCHEMA_VERSION } from './schema.mjs';
export { DATABASE_SCHEMA, SCHEMA_VERSION };
export const MIGRATION_KEY = 'system/blob-migration.json';

const errors = {
  invite_used: [409, '这个邀请码已被使用，请换一个邀请码。'], invalid_code: [403, '邀请码无效或已停用。'],
  username_taken: [409, '这个用户名已被使用。'], invalid_credentials: [401, '账号已更新，请重新登录。'],
  account_conflict: [409, '账号已更新，请重新登录。'], admin_required: [403, '当前管理员会话已失效，请重新登录。'],
  not_found: [404, '记录不存在。'], account_not_found: [404, '这个账户不存在。'],
  self_status_change: [403, '不能停用或修改自己的账户状态。'], account_state_conflict: [409, '账户状态已更新，请刷新后重试。'],
  last_admin: [409, '至少需要保留一个启用的超级管理员。'], invite_conflict: [409, '邀请码已在另一处更新，请刷新后重试。'],
  invite_bound: [409, '邀请码已绑定账户，不能修改。'], duplicate_invite: [409, '这个邀请码已经存在。'],
  invite_binding_immutable: [405, '邀请码绑定后不能修改。'], duplicate_request: [409, '这个任务已经提交，请在任务中心查看进度。'],
  analysis_busy: [429, '已有一个图片反推正在执行，请完成后再提交。'], task_limit: [429, '每个账户最多同时执行 3 个生图任务，请等其中一个完成后再提交。'],
};
const tables = { projects: 'agent_projects', jobs: 'tasks', works: 'works', history: 'work_history', usage: 'usage_events' };
const WORKS_PAGE_MAX = 100;
const HISTORY_PAGE_MAX = 24;
function route(key) {
  if (typeof key !== 'string' || !key.endsWith('.json') || key.includes('\0') || key.length > 1024) throw new Error('结构化记录路径不正确');
  const parts = key.slice(0, -5).split('/');
  if (parts.length === 3 && tables[parts[0]]) return { table: tables[parts[0]], columns: ['space_id', 'id'], values: parts.slice(1), payload: 'data' };
  if (parts.length === 2 && parts[0] === 'settings' && !['invites', 'square'].includes(parts[1])) return { table: 'app_settings', columns: ['name'], values: parts.slice(1), payload: 'value' };
  if (parts.length === 2 && parts[0] === 'locks' && !/^(generation|analysis)-[^/]+$/.test(parts[1])) return { table: 'resource_locks', columns: ['name'], values: parts.slice(1), payload: 'value' };
  // 分析同步锁不是任务名额锁。
  if (parts.length === 2 && parts[0] === 'locks' && parts[1].startsWith('analysis-sync-')) return { table: 'resource_locks', columns: ['name'], values: parts.slice(1), payload: 'value' };
  if (parts.length === 3 && parts[0] === 'auth' && parts[1] === 'sessions') return { table: 'sessions', columns: ['token_hash'], values: parts.slice(2), session: true };
  throw new Error('此记录已改用业务表接口：' + key.split('/')[0]);
}
const where = columns => columns.map((column, i) => `${column} = $${i + 1}`).join(' AND ');
function file(row) {
  if (!row) return null;
  const text = JSON.stringify(row.data);
  return { etag: row.etag, size: Buffer.byteLength(text), httpMetadata: { contentType: 'application/json' }, body: new Response(text).body, json: async () => structuredClone(row.data) };
}

export function createDatabaseStorage(sql) {
  const changed = rows => sql.cloudbase ? Number(rows[0]?._affectedRows || 0) : rows.length;
  let agentReady = false;
  const query = async (text, values = []) => {
    try { return await sql.query(text, values, { fetchOptions: { signal: AbortSignal.timeout(15000) } }); }
    catch (error) {
      let code = error.message;
      if (error.code === '23505' && error.constraint === 'accounts_username_key') code = 'username_taken';
      if (errors[code]) throw new ApiError(errors[code][0], code, errors[code][1]);
      throw error;
    }
  };
  const account = async id => (await query('SELECT gs_account($1) AS data', [id]))[0]?.data || null;
  const invites = async () => {
    const [meta] = await query("SELECT value,etag FROM app_settings WHERE name='invitations'");
    if (!meta) throw new ApiError(503, 'storage_migration_pending', '存储升级尚未完成，请稍后再试。');
    const rows = await query(`SELECT i.extra || jsonb_build_object('id',i.id,'code',i.code,'label',i.label,'enabled',i.enabled,'createdAt',i.created_at,
      'boundAccounts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'username',a.username,'displayName',a.display_name) ORDER BY a.created_at,a.id)
      FROM invitation_bindings b JOIN accounts a ON a.id=b.account_id WHERE b.invitation_id=i.id OR b.code=i.code),'[]')) AS data
      FROM invitations i WHERE NOT i.deleted ORDER BY i.created_at,i.id`);
    return { data: { ...meta.value, invites: rows.map(row => row.data) }, etag: meta.etag };
  };
  return {
    async ready() {
      const [row] = await query('SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version IN (2,$1::integer)) AND EXISTS(SELECT 1 FROM accounts) AS ready, EXISTS(SELECT 1 FROM schema_migrations WHERE version=$1::integer) AS agent', [SCHEMA_VERSION]);
      if (!row?.ready) throw new Error('业务表迁移未完成');
      agentReady = row.agent;
    },
    projects: {
      get ready() { return agentReady; },
      async list(owner) {
        return query(`SELECT id,data->>'title' AS title,data->'updated' AS updated,data->'activity'->>'state' AS state,
          jsonb_array_length(data->'shots') AS count FROM agent_projects WHERE space_id=$1 ORDER BY updated_at DESC,id`, [owner]);
      },
    },
    accounts: {
      get: account,
      async all() { return (await query('SELECT gs_account(id) AS data FROM accounts ORDER BY created_at,id')).map(row => row.data); },
      async byUsername(name) { return (await query('SELECT gs_account(id) AS data FROM accounts WHERE username=$1', [name]))[0]?.data || null; },
      async session(tokenHash, now) {
        return (await query(`SELECT gs_account(a.id) AS data FROM sessions s JOIN accounts a ON a.id=s.account_id
          WHERE s.token_hash=$1 AND s.expires>$2::bigint AND s.auth_version=a.auth_version AND NOT a.disabled`, [tokenHash, now]))[0]?.data || null;
      },
      async createSession(tokenHash, user, expires) {
        await query('INSERT INTO sessions(token_hash,account_id,auth_version,expires,etag) VALUES($1,$2,$3,$4::bigint,$5)', [tokenHash, user.id, user.version, expires, crypto.randomUUID()]);
      },
      async register(user, code, legacyId) { return (await query('SELECT gs_register($1::jsonb,$2,$3) AS data', [JSON.stringify(user), code, legacyId || null]))[0].data; },
      async login(id, version, legacyId) { return (await query('SELECT gs_login($1,$2,$3) AS data', [id, version, legacyId || null]))[0].data; },
      async update(id, version, user) {
        const rows = await query(`UPDATE accounts SET username=$3,display_name=$4,password_salt=$5,password_hash=$6,auth_version=$7,must_change_password=$8::boolean
          WHERE id=$1 AND auth_version=$2 AND NOT disabled${sql.cloudbase ? '' : ' RETURNING id'}`, [id, version, user.username, user.displayName, user.password.salt, user.password.hash, user.version, Boolean(user.mustChangePassword)]);
        if (!changed(rows)) throw new ApiError(409, 'account_conflict', '账号已更新，请重新登录。');
        return user;
      },
      async setEnabled(actor, id, input) { return (await query('SELECT gs_account_status($1,$2,$3,$4::boolean,$5,$6) AS data', [actor.id, actor.user.version, id, input.enabled, input.expectedStatusRevision, crypto.randomUUID()]))[0].data; },
      async limit(key, maximum, windowMs, now) {
        const rows = await query(`INSERT INTO rate_limits(key,count,expires,etag) VALUES($1,1,$2::bigint+$3::bigint,$4)
          ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.expires>$2::bigint THEN rate_limits.count+1 ELSE 1 END,
          expires=CASE WHEN rate_limits.expires>$2::bigint THEN rate_limits.expires ELSE $2::bigint+$3::bigint END,etag=$4,updated_at=now()
          WHERE rate_limits.expires<=$2::bigint OR rate_limits.count<$5::integer${sql.cloudbase ? '' : ' RETURNING key'}`, [key, now, windowMs, crypto.randomUUID(), maximum]);
        if (!changed(rows)) throw new ApiError(429, 'too_many_attempts', '尝试次数较多，请稍后再试。');
      },
    },
    invites: {
      snapshot: invites,
      async change(input, id, remove, patch, additions) {
        await query('SELECT gs_change_invites($1,$2,$3::boolean,$4::jsonb,$5::jsonb,$6,$7::bigint)', [input.revision, id || null, remove, JSON.stringify(patch), JSON.stringify(additions), crypto.randomUUID(), Date.now()]);
        return { ...(await invites()).data, createdIds: additions.map(row => row.id) };
      },
    },
    tasks: {
      async recent(owner) {
        // 直接投影项目的最新进度，轮询时不读取完整对话，也不重复维护一份任务状态。
        const projects = agentReady ? `UNION ALL SELECT data->'activity',etag,data->'activity'->>'id',data->'activity'->>'state',
          (data->'activity'->>'started')::bigint FROM agent_projects WHERE space_id=$1 AND data->'activity'->>'id' IS NOT NULL` : '';
        return query(`SELECT data,etag,id FROM (SELECT data,etag,id,state,started_at FROM tasks WHERE space_id=$1 ${projects}) recent
          ORDER BY (state IN ('queued','running','saving')) DESC,started_at DESC,id LIMIT 50`, [owner]);
      },
      async reserve(owner, requestId, kind, lifetime) {
        const token = crypto.randomUUID(), now = Date.now();
        await query('SELECT gs_reserve_task($1,$2,$3,$4,$5::bigint,$6::bigint)', [owner, kind, requestId, token, now, now + lifetime]);
        return token;
      },
      async release(owner, kind, token, requestId = null) { await query('DELETE FROM task_slots WHERE account_id=$1 AND kind=$2 AND token=$3 AND ($4::text IS NULL OR request_id=$4)', [owner, kind, token, requestId]); },
    },
    works: {
      async list(spaces, { cursor = null, limit = 24 } = {}) {
        if (!Array.isArray(spaces) || !Number.isInteger(limit) || limit < 1 || limit > WORKS_PAGE_MAX) throw new ApiError(400, 'invalid_page', '分页参数不正确。');
        const batchIndex = "CASE WHEN data->>'batchIndex' ~ '^-?[0-9]+$' THEN (data->>'batchIndex')::integer ELSE 0 END";
        return query(`WITH recent AS (
            SELECT space_id AS space,id,data,etag,created_at,${batchIndex} AS batch_index
            FROM works WHERE space_id=ANY($1::text[])
          )
          SELECT space,id,data,etag,created_at AS timestamp,batch_index AS "batchIndex" FROM recent
          WHERE $2::bigint IS NULL OR created_at<$2::bigint
            OR (created_at=$2::bigint AND (batch_index>$3::integer OR (batch_index=$3::integer AND (id>$4 OR (id=$4 AND space>$5)))))
          ORDER BY created_at DESC,batch_index ASC,id ASC,space ASC LIMIT $6::integer`,
          [spaces, cursor?.time ?? null, cursor?.batchIndex ?? 0, cursor?.id ?? '', cursor?.space ?? '', limit + 1]);
      },
    },
    history: {
      async list(spaces, { cursor = null, limit = HISTORY_PAGE_MAX } = {}) {
        if (!Array.isArray(spaces) || !Number.isInteger(limit) || limit < 1 || limit > HISTORY_PAGE_MAX) throw new ApiError(400, 'invalid_page', '分页参数不正确。');
        const rows = await query(`WITH source AS (
            SELECT h.space_id,h.id,h.data,true AS deleted,0 AS priority
            FROM work_history h
            WHERE h.space_id=ANY($1::text[]) AND jsonb_typeof(h.data)='object'
              AND coalesce(h.data->>'sample','false')<>'true' AND h.id~'^[A-Za-z0-9_-]{1,100}$'
            UNION ALL
            SELECT t.space_id,w->>'id',
              jsonb_build_object('prompt',t.data->>'prompt','model',coalesce(NULLIF(t.data->>'model',''),t.data->'result'->>'model'),
                'timestamp',CASE WHEN coalesce(t.data->>'completed',t.data->>'started')~'^-?[0-9]+$' THEN (coalesce(t.data->>'completed',t.data->>'started'))::bigint ELSE 0 END)||w,true,1
            FROM tasks t CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.data->'result'->'works')='array' THEN t.data->'result'->'works' ELSE '[]'::jsonb END) w
            WHERE t.space_id=ANY($1::text[]) AND coalesce(t.data->>'kind','image')<>'analysis'
              AND jsonb_typeof(w)='object' AND w->>'id'~'^[A-Za-z0-9_-]{1,100}$' AND coalesce(w->>'sample','false')<>'true'
            UNION ALL
            SELECT w.space_id,w.id,w.data,false,2
            FROM works w
            WHERE w.space_id=ANY($1::text[]) AND coalesce(w.data->>'sample','false')<>'true'
          ), merged AS (
            SELECT source.space_id,source.id,jsonb_object_agg(fields.key,fields.value ORDER BY source.priority) AS data,
              bool_and(source.deleted) AS deleted
            FROM source CROSS JOIN LATERAL jsonb_each(source.data) fields
            GROUP BY source.space_id,source.id
          ), rows AS (
            SELECT space_id,id,data,deleted,
              CASE WHEN data->>'timestamp'~'^-?[0-9]+$' THEN (data->>'timestamp')::bigint ELSE 0 END AS timestamp,
              space_id||'/'||id AS sort_key
            FROM merged
          ), counted AS (
            SELECT rows.*,count(*) OVER() AS total,count(*) FILTER(WHERE deleted) OVER() AS deleted_count FROM rows
          )
          SELECT space_id AS space,id,data,deleted,timestamp,sort_key,total,deleted_count FROM counted
          WHERE $2::bigint IS NULL OR timestamp<$2::bigint OR (timestamp=$2::bigint AND sort_key>$3)
          ORDER BY timestamp DESC,sort_key ASC LIMIT $4::integer`,
          [spaces, cursor?.time ?? null, cursor?.sortKey ?? '', limit + 1]);
        return {
          rows: rows.map(row => ({ space: row.space, id: row.id, data: row.data, deleted: row.deleted, timestamp: Number(row.timestamp), sortKey: row.sort_key })),
          total: Number(rows[0]?.total || 0), deletedCount: Number(rows[0]?.deleted_count || 0), truncated: rows.length > limit,
        };
      },
    },
    posts: {
      async list(cursor) {
        return (await query(`SELECT data FROM shared_posts WHERE $1::text IS NULL OR NOT EXISTS(SELECT 1 FROM shared_posts WHERE id=$1)
          OR (shared_at,id)<(SELECT shared_at,id FROM shared_posts WHERE id=$1) ORDER BY shared_at DESC,id DESC LIMIT 25`, [cursor || null])).map(row => row.data);
      },
      async ids(owner) { return (await query('SELECT id FROM shared_posts WHERE account_id=$1', [owner])).map(row => row.id); },
      async get(id) { return (await query('SELECT data FROM shared_posts WHERE id=$1', [id]))[0]?.data || null; },
      async share(post) {
        await query('INSERT INTO shared_posts(id,account_id,space_id,data) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(id) DO NOTHING', [post.id, post.owner, post.space, JSON.stringify(post)]);
        return (await query('SELECT data FROM shared_posts WHERE id=$1', [post.id]))[0].data;
      },
      async remove(id, owner, admin) {
        const rows = await query(`DELETE FROM shared_posts WHERE id=$1 AND (account_id=$2 OR $3::boolean)${sql.cloudbase ? '' : ' RETURNING id'}`, [id, owner, admin]);
        if (!changed(rows) && (await query('SELECT id FROM shared_posts WHERE id=$1', [id])).length) throw new ApiError(403, 'not_owner', '只能撤回自己分享的图片。');
      },
    },
    statistics: {
      async budget(asOf) {
        const [row] = await query(`SELECT coalesce(sum(cost_usd) FILTER(WHERE $1::bigint IS NULL OR started_at>=$1::bigint),0) AS spent,
          count(*) FILTER(WHERE cost_usd IS NULL AND ($1::bigint IS NULL OR started_at>=$1::bigint))::integer AS unpriced,
          coalesce(sum(image_count),0) AS images FROM usage_events`, [asOf]);
        return { spentUsd: Number(row.spent), unpriced: row.unpriced, imageCount: Number(row.images) };
      },
      async accounts() { return query(ACCOUNT_COUNTS); },
    },
    async get(key) {
      const r = route(key);
      const expr = r.session ? "extra || jsonb_build_object('userId',account_id,'version',auth_version,'expires',expires)" : r.payload;
      return file((await query(`SELECT ${expr} AS data,etag FROM ${r.table} WHERE ${where(r.columns)}`, r.values))[0]);
    },
    async put(key, text, options = {}) {
      const r = route(key);
      if (r.session || typeof text !== 'string') throw new Error('请使用对应业务写入接口');
      const data = JSON.stringify(JSON.parse(text)), etag = crypto.randomUUID(), n = r.values.length;
      const values = [...r.values, data, etag], condition = options.onlyIf || {};
      let suffix = `ON CONFLICT (${r.columns.join(',')}) DO UPDATE SET ${r.payload}=excluded.${r.payload},etag=excluded.etag,updated_at=now()`;
      if (condition.etagDoesNotMatch === '*') suffix = 'ON CONFLICT DO NOTHING';
      const guard = r.table === 'tasks' ? " AND NOT (tasks.state IN ('done','failed','unknown','skipped') AND coalesce(($" + (n + 1) + "::jsonb)->>'state','queued') IN ('queued','running','saving','submitting','unknown'))" : '';
      let rows;
      if (condition.etagMatches) {
        values.push(condition.etagMatches);
        rows = await query(`UPDATE ${r.table} SET ${r.payload}=$${n + 1}::jsonb,etag=$${n + 2},updated_at=now() WHERE ${where(r.columns)} AND etag=$${n + 3}${guard}${sql.cloudbase ? '' : ' RETURNING etag'}`, values);
      } else {
        if (r.table === 'tasks' && condition.etagDoesNotMatch !== '*') suffix += ` WHERE true${guard}`;
        rows = await query(`INSERT INTO ${r.table} (${[...r.columns, r.payload, 'etag'].join(',')}) VALUES (${r.values.map((_, i) => '$' + (i + 1)).join(',')},$${n + 1}::jsonb,$${n + 2}) ${suffix}${sql.cloudbase ? '' : ' RETURNING etag'}`, values);
      }
      return sql.cloudbase ? (changed(rows) ? { etag } : null) : rows[0] || null;
    },
    async delete(keys) {
      const paths = Array.isArray(keys) ? keys : [keys];
      const queries = paths.map(key => { const r = route(key); return [`DELETE FROM ${r.table} WHERE ${where(r.columns)}`, r.values]; });
      if (queries.length) await sql.transaction(queries.map(([text, values]) => sql.query(text, values)));
    },
    async list({ prefix = '', limit = 200, cursor }) {
      if (typeof prefix !== 'string' || prefix.length > 1024 || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new ApiError(400, 'invalid_page', '列表参数不正确。');
      const [kind, space] = prefix.split('/'), table = tables[kind];
      if (!table || !prefix.startsWith(kind + '/')) throw new ApiError(400, 'invalid_page', '请使用业务列表接口。');
      let after = null;
      if (cursor) {
        try { const data = JSON.parse(Buffer.from(cursor, 'base64url')); if (data.prefix !== prefix || typeof data.after !== 'string' || !data.after.startsWith(prefix)) throw new Error(); after = data.after; }
        catch { throw new ApiError(400, 'invalid_cursor', '列表位置已失效，请重新加载。'); }
      }
      const expression = "('" + kind + "/' || space_id || '/' || id || '.json') COLLATE \"C\"";
      const rows = await query(`SELECT ${expression} AS key FROM ${table} WHERE ($4::text IS NULL OR space_id=$4) AND starts_with(${expression},$1) AND ($2::text IS NULL OR ${expression}>$2 COLLATE "C") ORDER BY ${expression} LIMIT $3::integer`, [prefix, after, limit + 1, prefix.endsWith('/') && space ? space : null]);
      const objects = rows.slice(0, limit), truncated = rows.length > limit;
      return { objects, truncated, cursor: truncated ? Buffer.from(JSON.stringify({ prefix, after: objects.at(-1).key })).toString('base64url') : undefined };
    },
  };
}

// 账本必须继续保留任务、用量和删除后的作品三条去重路径。先物化任务作品快照，避免同一批 JSONB 在 paid/completed 两条路径重复展开。
const ACCOUNT_COUNTS = `WITH task_works AS MATERIALIZED (
 SELECT t.space_id,t.id,t.state,t.data,w FROM tasks t
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.data->'result'->'works')='array' THEN t.data->'result'->'works' ELSE '[]'::jsonb END) w
 WHERE t.state='done' OR EXISTS(SELECT 1 FROM usage_events u WHERE u.space_id=t.space_id AND u.id=t.id AND u.image_count IS NOT NULL)
), task_models AS (
 SELECT space_id,id,CASE WHEN count(DISTINCT w->>'model')=1 THEN min(w->>'model') END AS model
 FROM task_works GROUP BY space_id,id
), paid AS (
 SELECT u.space_id,u.id,u.image_count AS count,coalesce(nullif(u.model,''),t.data->'result'->>'model',tm.model) AS model
 FROM usage_events u LEFT JOIN tasks t ON (t.space_id,t.id)=(u.space_id,u.id)
 LEFT JOIN task_models tm ON (tm.space_id,tm.id)=(u.space_id,u.id) WHERE u.image_count IS NOT NULL
), completed AS (
 SELECT space_id,id,w,data FROM task_works WHERE state='done'
), completed_counts AS (
 SELECT c.space_id,1 AS count,coalesce(nullif(c.w->>'model',''),c.data->'result'->>'model') AS model FROM completed c
 WHERE NOT EXISTS(SELECT 1 FROM paid p WHERE (p.space_id,p.id)=(c.space_id,c.id))
), remaining AS (
 SELECT DISTINCT ON(space_id,id) space_id,id,data FROM (SELECT space_id,id,data,1 AS priority FROM works UNION ALL SELECT space_id,id,data,0 FROM work_history) all_works ORDER BY space_id,id,priority DESC
), standalone AS (
 SELECT r.space_id,1 AS count,nullif(r.data->>'model','') AS model FROM remaining r WHERE NOT coalesce((r.data->>'sample')::boolean,false)
 AND NOT EXISTS(SELECT 1 FROM completed c WHERE c.space_id=r.space_id AND c.w->>'id'=r.id)
 AND NOT EXISTS(SELECT 1 FROM paid p WHERE p.space_id=r.space_id AND p.id=r.data->>'batchId')
 AND NOT EXISTS(SELECT 1 FROM tasks t WHERE t.space_id=r.space_id AND t.id=r.data->>'batchId' AND t.state='done' AND jsonb_typeof(t.data->'result'->'works')='array')
), grouped AS (
 SELECT s.account_id,c.model,sum(c.count)::integer AS count FROM (SELECT space_id,count,model FROM paid UNION ALL SELECT * FROM completed_counts UNION ALL SELECT * FROM standalone) c
 JOIN account_spaces s ON s.space_id=c.space_id GROUP BY s.account_id,c.model HAVING sum(c.count)>0
)
SELECT a.id,a.username,a.display_name AS "displayName",a.role,a.disabled,a.status_revision AS "statusRevision",a.created_at AS "createdAt",
 coalesce((SELECT jsonb_agg(jsonb_build_object('model',g.model,'imageCount',g.count)) FROM grouped g WHERE g.account_id=a.id),'[]') AS "modelCounts"
FROM accounts a ORDER BY a.created_at,a.id`;
