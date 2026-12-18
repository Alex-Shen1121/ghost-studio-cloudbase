import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { createDatabaseStorage } from '../server/database.mjs';
import { handleApi } from '../server/api.mjs';
import { createInitialAdministrator, readAccountSession } from '../server/accounts.mjs';
import { reserveTask, listTasks } from '../server/tasks.mjs';
import { accountStatistics } from '../server/account-stats.mjs';
import { budgetInfo } from '../server/budget.mjs';
import { changeInvites, inviteOverview } from '../server/invites.mjs';
import { migrateAgentProjects } from '../scripts/migrate-agent-projects.mjs';
import { importLegacyRecords, legacySchema, businessTables } from '../scripts/migrate-business-tables.mjs';
import { testDatabase, closeTestDatabases } from './database-fixture.mjs';

after(closeTestDatabases);
const request=(path,body,cookie)=>new Request('https://ghost-studio.test/api/'+path,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined});
async function fixtures() {
  const user=await createInitialAdministrator('migration_admin','{{SECRET_dupywrua}}');user.spaces=['legacy-space'];user.mustChangePassword=false;
  const token=randomBytes(32).toString('hex'),tokenHash=createHash('sha256').update(token).digest('hex'),now=Date.now();
  const work={id:'work-original-001',prompt:'完整原始提示词',model:'gpt-image-2.6-flare',fileBytes:12345,batchId:'request-old',timestamp:now,favorite:true,size:'1536x1024'};
  const invite={id:crypto.randomUUID(),code:'bound-code',enabled:false,label:'已绑定',createdAt:now};user.registrationInvite={id:invite.id,code:invite.code,source:'registration'};
  const values={
    'auth/accounts.json':{schema:1,revision:'original',users:[user]},
    'settings/invites.json':{schema:1,revision:'original-invites',updatedAt:now,invites:[invite,{id:crypto.randomUUID(),code:'unused-code',enabled:true,label:'朋友',createdAt:now}]},
    ['auth/sessions/'+tokenHash+'.json']:{userId:user.id,version:user.version,expires:now+600000},
    ['works/legacy-space/'+work.id+'.json']:work,
    'jobs/legacy-space/request-old.json':{id:'request-old',state:'done',result:{model:work.model,works:[work]},started:now,completed:now},
    ['jobs/'+user.id+'/background-analysis.json']:{id:'background-analysis',kind:'analysis',analysisMode:'background',state:'running',responseId:'resp_original',leaseToken:'lease-original',source:{image:'/api/prompt-factory/assets/background-analysis'},started:now,expires:now+3600000,model:'gpt-6-astra',effort:'max'},
    ['locks/analysis-'+user.id+'.json']:{slots:[{requestId:'background-analysis',token:'lease-original',expires:now+3600000}]},
    'usage/legacy-space/request-old.json':{model:work.model,count:1,costUsd:0.123456789,startedAt:now,timestamp:now,usage:{output_tokens:1234}},
    'history/legacy-space/deleted-work.json':{id:'deleted-work',model:'gpt-image-1.5'},
    'settings/openai.json':{revision:'original-key',iv:'不改变原密文',ciphertext:'不改变原密文'},
    'settings/budget.json':{revision:'original-budget',balanceUsd:10,asOf:now-1000},
    'settings/square.json':{posts:[{id:work.id,owner:user.id,space:'legacy-space',sharedAt:now,author:user.displayName,prompt:work.prompt}]},
    'locks/optimizer-migration.json':{expires:0},
    'auth/limits/known-limit.json':{count:9,until:now+1000},
    'system/blob-migration.json':{state:'ready'},
  };
  return {user,token,tokenHash,work,rows:Object.entries(values).map(([path,value])=>({path,value,etag:crypto.randomUUID()}))};
}

async function verifyDatabase(t,sql) {
  const fixture=await fixtures(),{rows,user,token,work}=fixture;
  await sql.query(legacySchema);
  await sql.query('INSERT INTO ghost_records(path,value,etag) SELECT path,value,etag FROM jsonb_to_recordset($1::jsonb) AS r(path text,value jsonb,etag text)',[JSON.stringify(rows)]);
  const result=await importLegacyRecords(sql,rows,{freezeLegacy:true});assert.equal(result.businessTables,16);
  const records=createDatabaseStorage(sql),env={BUCKET:records,SESSION_SECRET:crypto.randomUUID()},cookie='yingjian_account='+token;
  await t.test('完整迁移并保留原登录态、密码、密文、原图路径和任务状态',async()=>{
    await records.ready();
    const current=await records.accounts.get(user.id);assert.equal(current.password.hash,user.password.hash);assert.equal(current.version,user.version);assert.deepEqual(current.spaces,user.spaces);assert.deepEqual(current.registrationInvite,user.registrationInvite);
    assert.equal((await readAccountSession(request('session',null,cookie),env)).id,user.id);
    for(const row of rows.filter(row=>/^(jobs|works|history|usage)\//.test(row.path)||/^settings\/(openai|budget)\.json$/.test(row.path))) {
      const file=await records.get(row.path);assert.deepEqual(await file.json(),row.value);assert.equal(file.etag,row.etag);
    }
    const task=(await listTasks(records,user.id)).tasks[0];assert.equal(task.state,'running');assert.equal(task.canCancel,true);assert.equal('responseId' in task,false);
    assert.equal((await records.posts.get(work.id)).space,'legacy-space');
    const stats=await accountStatistics(env);assert.equal(stats.totalImages,2);assert.equal(stats.accounts[0].modelCounts.length,2);
    const budget=await budgetInfo(env);assert.equal(budget.spentUsd,0.123456789);assert.equal(budget.imageCount,1);
    const tables=await sql.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");assert.deepEqual(new Set(tables.map(row=>row.table_name)),new Set([...businessTables,'ghost_records']));
    await assert.rejects(async()=>await sql.query("UPDATE ghost_records SET etag='changed'"),/旧数据表已封存/);
    await assert.rejects(async()=>await sql.query('DELETE FROM invitation_bindings WHERE account_id=$1',[user.id]),/invite_binding_immutable/);
  });
  await t.test('在新建夹具中还原版本 2，重复增量升级保留会话、密钥、作品和项目条件写入', async () => {
    // 此处仅操作本用例刚从空库创建、尚无项目的测试表。
    await sql.transaction([
      sql.query('SELECT 1 / CASE WHEN NOT EXISTS(SELECT 1 FROM agent_projects) THEN 1 ELSE 0 END'),
      sql.query('DROP TABLE agent_projects'),
      sql.query('UPDATE schema_migrations SET version=2 WHERE version=3'),
    ]);
    const prior = createDatabaseStorage(sql);
    await prior.ready();
    assert.equal(prior.projects.ready, false);
    assert.ok((await listTasks(prior, user.id)).tasks.length);
    const snapshot = async () => (await sql.query(`SELECT (SELECT count(*) FROM sessions) AS sessions,
      (SELECT jsonb_agg(data ORDER BY id) FROM works) AS works,
      (SELECT jsonb_agg(value ORDER BY name) FROM app_settings) AS settings`))[0];
    const before = await snapshot();
    await migrateAgentProjects(sql);
    await records.ready();
    assert.equal(records.projects.ready, true);
    const key = `projects/${user.id}/project-0000000001.json`;
    const { etag } = await records.put(key, JSON.stringify({ title: '夏日花器', shots: [] }), { onlyIf: { etagDoesNotMatch: '*' } });
    await migrateAgentProjects(sql);
    assert.equal((await records.get(key)).etag, etag);
    const writes = await Promise.all(['第一份', '第二份'].map(title => createDatabaseStorage(sql).put(
      key, JSON.stringify({ title, shots: [] }), { onlyIf: { etagMatches: etag } })));
    assert.equal(writes.filter(Boolean).length, 1);
    assert.equal((await records.projects.list(user.id)).length, 1);
    assert.deepEqual(await records.projects.list('other-space'), []);
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual((await sql.query('SELECT version FROM schema_migrations ORDER BY version')).map(row => row.version), [2, 3]);
  });
  let member;
  await t.test('并发争抢同一邀请码只创建一个账户，失败事务不留下半个账户',async()=>{
    const accounts=await Promise.all(Array.from({length:8},async(_,index)=>({...await createInitialAdministrator('friend_'+index,'{{SECRET_gdat3bpg}}'),role:'member'})));
    const results=await Promise.allSettled(accounts.map(account=>records.accounts.register(account,'unused-code',null)));
    const accepted=results.filter(row=>row.status==='fulfilled');assert.equal(accepted.length,1);member=accepted[0].value;
    assert.ok(results.filter(row=>row.status==='rejected').every(row=>row.reason.code==='invite_used'));
    assert.equal((await records.accounts.all()).length,2);
    const before=await inviteOverview(env);const inv=before.invites.find(row=>row.code==='unused-code');
    await assert.rejects(changeInvites(env,{revision:before.revision,code:'changed-code'},inv.id),error=>error.code==='invite_bound');
    await changeInvites(env,{revision:before.revision},inv.id,true);
    assert.ok(await records.accounts.login(member.id,member.version,null));
    const after=await inviteOverview(env);await assert.rejects(changeInvites(env,{revision:after.revision,codes:'unused-code'}),error=>error.code==='invite_used');
  });
  await t.test('数据库跨连接限制三个图片任务，反推独立限流，旧令牌释放不影响新任务',async()=>{
    const peers=Array.from({length:12},()=>createDatabaseStorage(sql));
    const results=await Promise.allSettled(peers.map((peer,index)=>reserveTask(peer,member.id,'request-'+index)));
    const accepted=results.filter(row=>row.status==='fulfilled');assert.equal(accepted.length,3);
    assert.ok(results.filter(row=>row.status==='rejected').every(row=>row.reason.code==='task_limit'));
    const analysis=await reserveTask(records,member.id,'analysis-1',{kind:'analysis'});
    await assert.rejects(reserveTask(records,member.id,'analysis-2',{kind:'analysis'}),error=>error.code==='analysis_busy');
    await accepted[0].value();const replacement=await reserveTask(records,member.id,'replacement');await accepted[0].value();
    await assert.rejects(reserveTask(records,member.id,'over-limit'),error=>error.code==='task_limit');
    await Promise.all([replacement(),analysis(),...accepted.slice(1).map(row=>row.value())]);
  });
  await t.test('条件写入和列表分页隔离，终态任务不能被旧状态覆盖',async()=>{
    const key=`works/${member.id}/concurrent-work.json`;
    const writes=await Promise.all(Array.from({length:8},()=>records.put(key,JSON.stringify({id:'concurrent-work'}),{onlyIf:{etagDoesNotMatch:'*'}})));assert.equal(writes.filter(Boolean).length,1);
    const original=await records.get(key);const changes=await Promise.all(Array.from({length:5},(_,i)=>records.put(key,JSON.stringify({id:'concurrent-work',timestamp:i}),{onlyIf:{etagMatches:original.etag}})));assert.equal(changes.filter(Boolean).length,1);
    await records.put(`works/${member.id}/second-work.json`,JSON.stringify({id:'second-work'}));
    const prefix=`works/${member.id}/`,page=await records.list({prefix,limit:1});assert.equal(page.truncated,true);
    const next=await records.list({prefix,limit:1,cursor:page.cursor});assert.equal(next.objects.length,1);assert.notEqual(next.objects[0].key,page.objects[0].key);
    await assert.rejects(records.list({prefix:'works/legacy-space/',cursor:page.cursor}),error=>error.code==='invalid_cursor');
    const taskKey=`jobs/${member.id}/terminal.json`;await records.put(taskKey,JSON.stringify({state:'done',completed:1}));assert.equal(await records.put(taskKey,JSON.stringify({state:'running'})),null);
    assert.equal((await(await records.get(taskKey)).json()).state,'done');
  });
  await t.test('迁移后停用账户立即撤销原会话，不能删除账户或改绑定',async()=>{
    const memberToken=randomBytes(32).toString('hex'),hash=createHash('sha256').update(memberToken).digest('hex');
    await records.accounts.createSession(hash,member,Date.now()+60000);
    assert.ok(await records.accounts.session(hash,Date.now()));
    await records.accounts.setEnabled({id:user.id,user},member.id,{enabled:false,expectedStatusRevision:null});
    assert.equal(await records.accounts.session(hash,Date.now()),null);
    assert.equal((await records.accounts.get(member.id)).registrationInvite.code,'unused-code');
  });
}

test('PostgreSQL 引擎验证业务表迁移与接口不变量',async t=>{const {sql}=await testDatabase();await verifyDatabase(t,sql);});

test('真实 Neon 独立连接验证业务表迁移和数据库并发', {skip:!process.env.TEST_DATABASE_URL},async t=>{
  const url=new URL(process.env.TEST_DATABASE_URL);assert.match(url.pathname,/^\/ghost_studio_test_[a-f0-9]+$/,'只允许隔离临时库');
  await verifyDatabase(t,neon(url.toString()));
});

test('未知记录和快照变更阻止迁移，原数据保持可用',async()=>{
  const {sql}=await testDatabase(),{rows}=await fixtures();await sql.query(legacySchema);
  await sql.query('INSERT INTO ghost_records(path,value,etag) SELECT path,value,etag FROM jsonb_to_recordset($1::jsonb) AS r(path text,value jsonb,etag text)',[JSON.stringify(rows)]);
  await assert.rejects(importLegacyRecords(sql,[...rows,{path:'unknown/item.json',value:{},etag:'x'}],{freezeLegacy:true}),/未识别/);
  await sql.query("UPDATE ghost_records SET etag='newer' WHERE path='auth/accounts.json'");
  await assert.rejects(importLegacyRecords(sql,rows,{freezeLegacy:true}),error=>error.code==='22012');
  assert.equal((await sql.query('SELECT count(*)::integer AS count FROM accounts'))[0].count,0);
  assert.equal((await sql.query('SELECT count(*)::integer AS count FROM ghost_records'))[0].count,rows.length);
  await sql.query("UPDATE ghost_records SET etag='still-writable' WHERE path='auth/accounts.json'");
});
