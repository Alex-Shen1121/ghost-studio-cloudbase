import { PGlite } from '@electric-sql/pglite';
import { createDatabaseStorage } from '../server/database.mjs';
import { createApplicationStorage } from '../server/storage.mjs';
import { createInitialAdministrator } from '../server/accounts.mjs';
import { importLegacyRecords } from '../scripts/migrate-business-tables.mjs';

// 使用真正的 PostgreSQL 引擎执行与线上相同的约束、函数和事务；仅图片二进制使用内存替身。
export function sqlAdapter(db) {
  return {
    query(text, values = []) { return { text, values, then(resolve, reject) { return db.query(text, values).then(result => result.rows).then(resolve, reject); } }; },
    transaction(queries) { return db.transaction(async tx => { const results=[];for(const q of queries)results.push((await tx.query(q.text,q.values)).rows);return results; }); },
  };
}
export class MemoryImages {
  values = new Map();
  async put(key, value, options = {}) { const data = new Uint8Array(value), etag = crypto.randomUUID();this.values.set(key,{data,etag,httpMetadata:options.httpMetadata});return {etag}; }
  async get(key) { const row=this.values.get(key);return row?{...row,size:row.data.byteLength,body:new Response(row.data).body}:null; }
  async delete(keys) { for(const key of Array.isArray(keys)?keys:[keys])this.values.delete(key); }
  async list({prefix}) { return {objects:[...this.values.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key})),truncated:false}; }
}
const databases=[];
export async function closeTestDatabases() { for(const db of databases.splice(0))if(!db.closed)await db.close(); }
export async function testDatabase(rows) {
  const db=new PGlite();databases.push(db);await db.waitReady;
  const sql=sqlAdapter(db);
  if(rows)await importLegacyRecords(sql,rows);
  return {db,sql,records:createDatabaseStorage(sql)};
}
export async function databaseEnvironment(overrides={}) {
  const env={OPENAI_API_KEY:'sk-test-'+crypto.randomUUID(),INVITE_CODE:'test-invite-only',ADMIN_INITIAL_PASSWORD:'test-admin-password-1234',SESSION_SECRET:'test-session-secret-1234',...overrides};
  const admin=await createInitialAdministrator('admin',env.ADMIN_INITIAL_PASSWORD),now=Date.now();
  const invites=[...new Set(env.INVITE_CODE.split(/[,，\r\n]+/).map(code=>code.trim()).filter(code=>code&&code!==env.ADMIN_INVITE_CODE))].map(code=>({id:crypto.randomUUID(),code,label:'原有邀请码',enabled:true,createdAt:now}));
  const {sql,records}=await testDatabase([
    {path:'auth/accounts.json',value:{schema:1,users:[admin],revision:crypto.randomUUID()},etag:crypto.randomUUID()},
    {path:'settings/invites.json',value:{schema:1,revision:crypto.randomUUID(),updatedAt:now,invites},etag:crypto.randomUUID()},
  ]);
  return {...env,TEST_SQL:sql,BUCKET:createApplicationStorage({records,images:new MemoryImages()})};
}
