import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { neon } from '@neondatabase/serverless';
import { AGENT_SCHEMA } from '../server/schema.mjs';

// 仅从已完成业务分表的数据库增量升级，不读取旧表，也不重建账户或其他业务表。
export async function migrateAgentProjects(sql) {
  await sql.transaction([
    sql.query('SELECT 1 / CASE WHEN EXISTS(SELECT 1 FROM schema_migrations WHERE version IN (2,3)) THEN 1 ELSE 0 END'),
    ...AGENT_SCHEMA.map(statement => sql.query(statement)),
    sql.query('SELECT space_id,id,data,etag,updated_at FROM agent_projects LIMIT 0'),
    sql.query(`INSERT INTO schema_migrations(version,details) VALUES(3,'{"feature":"agent_projects"}'::jsonb) ON CONFLICT DO NOTHING`),
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    assert.equal(process.env.CONFIRM_AGENT_MIGRATION, '1');
    assert.ok(process.env.DATABASE_URL);
    await migrateAgentProjects(neon(process.env.DATABASE_URL));
    console.log('Agent 项目表与版本 3 标记已确认。');
  } catch (error) {
    console.error('Agent 项目迁移未确认，请核对备份、隔离库演练、维护模式及版本记录。', error.code || error.name);
    process.exitCode = 1;
  }
}
