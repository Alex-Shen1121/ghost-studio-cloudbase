import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { neon } from '@neondatabase/serverless';
import { DATABASE_SCHEMA, SCHEMA_VERSION } from '../server/schema.mjs';

export const businessTables = ['accounts','account_spaces','agent_projects','invitations','invitation_bindings','sessions','tasks','task_slots','works','work_history','usage_events','shared_posts','app_settings','rate_limits','resource_locks','schema_migrations'];
export const legacySchema = `CREATE TABLE ghost_records(path text COLLATE "C" PRIMARY KEY,value jsonb NOT NULL,etag text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now())`;
export const digestRecords = rows => createHash('sha256').update(JSON.stringify(rows.map(({ path, value, etag }) => ({ path, value, etag })).sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0))).digest('hex');
export async function installSchema(sql) {
  const statements = DATABASE_SCHEMA.trim().split(/;\s*\n(?=(?:CREATE|DROP) )/).map(text => text.replace(/;\s*$/, ''));
  await sql.transaction(statements.map(text => sql.query(text)));
}
function importStatements(rows) {
  const commands = [], checks = [], spaces = new Map();
  const add = (text, values=[]) => commands.push([text,values]);
  const check = (text, values=[]) => checks.push([`SELECT 1 / CASE WHEN (${text}) THEN 1 ELSE 0 END AS verified`,values]);
  const registry = rows.find(row => row.path === 'auth/accounts.json')?.value;
  assert.ok(registry && Array.isArray(registry.users) && registry.users.length, '缺少原账户，禁止初始化替代');
  for (const user of registry.users) {
    add('SELECT gs_insert_account($1::jsonb)', [JSON.stringify(user)]);
    assert.ok(!spaces.has(user.id), '原账户空间重复'); spaces.set(user.id,user.id);
    check(`gs_account($1) @> $2::jsonb`, [user.id, JSON.stringify(Object.fromEntries(Object.entries(user).filter(([key]) => !['spaces','registrationInvite'].includes(key))))]);
  }
  for (const user of registry.users) for (const [index, space] of (user.spaces || []).entries()) {
    assert.ok(!spaces.has(space) || spaces.get(space)===user.id, '旧空间存在多个所有者，停止迁移');
    if (spaces.has(space)) continue;
    spaces.set(space,user.id); add('INSERT INTO account_spaces(space_id,account_id,position) VALUES($1,$2,$3)', [space,user.id,index+1]);
  }
  const inviteRow = rows.find(row => row.path === 'settings/invites.json');
  const invites = inviteRow?.value.invites || [], inviteIds = new Set(invites.map(row => row.id));
  for (const invite of invites) add(`INSERT INTO invitations(id,code,label,enabled,created_at,extra) VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
    [invite.id,invite.code,invite.label||'',Boolean(invite.enabled),invite.createdAt,JSON.stringify(Object.fromEntries(Object.entries(invite).filter(([key])=>!['id','code','label','enabled','createdAt','boundAccounts'].includes(key))))]);
  for (const user of registry.users) {
    const binding=user.registrationInvite;if(!binding)continue;
    if(binding.id && !inviteIds.has(binding.id)) {
      add("INSERT INTO invitations(id,code,label,enabled,created_at,deleted) VALUES($1,$2,'已删除的历史邀请码',false,$3,true)",[binding.id,binding.code,user.createdAt]); inviteIds.add(binding.id);
    }
    add('INSERT INTO invitation_bindings(account_id,invitation_id,code,source,legacy,extra) VALUES($1,$2,$3,$4,true,$5::jsonb)',[user.id,binding.id||null,binding.code,binding.source||'registration',JSON.stringify(Object.fromEntries(Object.entries(binding).filter(([key])=>!['id','code','source'].includes(key))))]);
    check("gs_account($1)->'registrationInvite' @> $2::jsonb",[user.id,JSON.stringify(binding)]);
  }
  const inviteMeta={...(inviteRow?.value || {schema:1,revision:crypto.randomUUID(),updatedAt:Date.now()})};delete inviteMeta.invites;
  add('INSERT INTO app_settings(name,value,etag) VALUES($1,$2::jsonb,$3)', ['invitations',JSON.stringify(inviteMeta),inviteRow?.etag||crypto.randomUUID()]);
  const scoped={jobs:'tasks',works:'works',history:'work_history',usage:'usage_events'};
  // 旧空间保留原标识，用户重新认领时只变更所属账户，OSS 路径不变。
  for(const row of rows) {
    const [kind,space]=row.path.split('/');if(!scoped[kind]||spaces.has(space))continue;
    spaces.set(space,null);add('INSERT INTO account_spaces(space_id) VALUES($1)',[space]);
  }
  const posts=[];
  for(const row of rows) {
    const {path,value,etag}=row, parts=path.split('/'), key=parts.at(-1).replace(/\.json$/,'');
    if(path==='auth/accounts.json'||path==='settings/invites.json'||path==='system/blob-migration.json') continue;
    if(path==='settings/square.json'){posts.push(...value.posts);continue;}
    if(scoped[parts[0]]) {
      const table=scoped[parts[0]];
      add(`INSERT INTO ${table}(space_id,id,data,etag) VALUES($1,$2,$3::jsonb,$4)`,[parts[1],key,JSON.stringify(value),etag]);
      check(`EXISTS(SELECT 1 FROM ${table} WHERE space_id=$1 AND id=$2 AND data=$3::jsonb AND etag=$4)`,[parts[1],key,JSON.stringify(value),etag]);
    } else if(parts[0]==='auth'&&parts[1]==='sessions') {
      add('INSERT INTO sessions(token_hash,account_id,auth_version,expires,extra,etag) VALUES($1,$2,$3,$4,$5::jsonb,$6)',[key,value.userId,value.version,value.expires,JSON.stringify(Object.fromEntries(Object.entries(value).filter(([key])=>!['userId','version','expires'].includes(key)))),etag]);
      check('EXISTS(SELECT 1 FROM sessions WHERE token_hash=$1 AND account_id=$2 AND auth_version=$3 AND expires=$4)',[key,value.userId,value.version,value.expires]);
    } else if(parts[0]==='auth'&&parts[1]==='limits') add('INSERT INTO rate_limits(key,count,expires,etag) VALUES($1,$2,$3,$4)',[key,value.count,value.until,etag]);
    else if(parts[0]==='settings') {
      add('INSERT INTO app_settings(name,value,etag) VALUES($1,$2::jsonb,$3)',[key,JSON.stringify(value),etag]);
      check('EXISTS(SELECT 1 FROM app_settings WHERE name=$1 AND value=$2::jsonb AND etag=$3)',[key,JSON.stringify(value),etag]);
    } else if(parts[0]==='locks') {
      if(key==='invite-registration')continue;
      if(Array.isArray(value.slots)&&/^(generation|analysis)-/.test(key)) {
        const analysis=key.startsWith('analysis-'),owner=key.slice(analysis?9:11);
        for(const [index,slot] of value.slots.entries()) add('INSERT INTO task_slots(account_id,kind,slot,request_id,token,expires) VALUES($1,$2,$3,$4,$5,$6)',[owner,analysis?'analysis':'image',index+1,slot.requestId,slot.token,slot.expires]);
      } else add('INSERT INTO resource_locks(name,value,etag) VALUES($1,$2::jsonb,$3)',[key,JSON.stringify(value),etag]);
    } else if(parts[0]==='task-feeds') {
      for(const task of value.tasks||[]) assert.ok(rows.some(row=>row.path===`jobs/${key}/${task.id}.json`),'任务索引缺少原记录，停止迁移');
    } else throw new Error('发现未识别的数据类别，停止迁移：'+parts.slice(0,2).join('/'));
  }
  for(const post of posts) {
    add('INSERT INTO shared_posts(id,account_id,space_id,data) VALUES($1,$2,$3,$4::jsonb)',[post.id,post.owner,post.space,JSON.stringify(post)]);
    check('EXISTS(SELECT 1 FROM shared_posts WHERE id=$1 AND data=$2::jsonb)',[post.id,JSON.stringify(post)]);
  }
  for(const user of registry.users) check("gs_account($1)->'spaces'=$2::jsonb",[user.id,JSON.stringify(user.spaces||[])]);
  check('(SELECT count(*) FROM accounts)=$1',[registry.users.length]);
  return {commands,checks};
}

export async function importLegacyRecords(sql, rows, { freezeLegacy = false } = {}) {
  const {commands,checks}=importStatements(rows);
  const sourceDigest=digestRecords(rows);
  if (!sql.cloudbase) await installSchema(sql);
  const guard=[['SELECT 1 / CASE WHEN NOT EXISTS(SELECT 1 FROM accounts) AND NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version IN (2,3)) THEN 1 ELSE 0 END AS empty']];
  if(freezeLegacy) guard.unshift(['LOCK TABLE ghost_records IN ACCESS EXCLUSIVE MODE'],[
    `SELECT 1 / CASE WHEN NOT EXISTS(SELECT 1 FROM ghost_records g FULL JOIN jsonb_to_recordset($1::jsonb) e(path text,etag text) ON g.path=e.path WHERE g.path IS NULL OR e.path IS NULL OR g.etag<>e.etag) THEN 1 ELSE 0 END AS unchanged`,[JSON.stringify(rows.map(({path,etag})=>({path,etag})))]]);
  const tail=[['INSERT INTO schema_migrations(version,details) VALUES($1,$2::jsonb)',[SCHEMA_VERSION,JSON.stringify({sourceDigest,sourceRecords:rows.length,legacyReadOnly:freezeLegacy})]]];
  if(freezeLegacy) tail.push([
    `CREATE OR REPLACE FUNCTION gs_legacy_readonly() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '旧数据表已封存，请使用业务表'; END $$`],
    ['CREATE TRIGGER ghost_records_readonly BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ghost_records FOR EACH STATEMENT EXECUTE FUNCTION gs_legacy_readonly()']);
  await sql.transaction([...guard,...commands,...checks,...tail].map(([text,values=[]])=>sql.query(text,values)));
  return {sourceRecords:rows.length,sourceDigest,businessTables:businessTables.length};
}

export async function migrateBusinessTables(sql, backupPath) {
  const rows=await sql.query('SELECT path,value,etag,updated_at FROM ghost_records ORDER BY path');
  await mkdir(dirname(backupPath),{recursive:true,mode:0o700});
  await writeFile(backupPath,JSON.stringify(rows),{flag:'wx',mode:0o600});
  return importLegacyRecords(sql,rows,{freezeLegacy:true});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    assert.equal(process.env.CONFIRM_RELATIONAL_MIGRATION,'1','执行前必须完成备份位置、维护模式与隔离库验证');
    assert.ok(process.env.DATABASE_URL && process.argv[2],'缺少数据库连接或受限备份路径');
    console.log(JSON.stringify(await migrateBusinessTables(neon(process.env.DATABASE_URL),resolve(process.argv[2]))));
  } catch(error) { console.error('业务表迁移未确认：',error.code||error.name,'请保留维护模式并检查备份；不要重新初始化账户。');process.exitCode=1; }
}
