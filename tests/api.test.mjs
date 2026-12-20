import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleApi, capabilities, imagePayload } from '../server/api.mjs';
import { loadInvites, changeInvites } from '../server/invites.mjs';
import { createOssStorage } from '../server/oss.mjs';

import { databaseEnvironment, closeTestDatabases } from './database-fixture.mjs';
afterEach(closeTestDatabases);

const fixture=await readFile(new URL('../public/assets/architecture.jpg',import.meta.url));
const imageData='data:image/jpeg;base64,'+fixture.toString('base64');
const modelIds=['gpt-image-1-mini','gpt-image-1.5','gpt-image-2','gpt-image-2-2026-04-21','gpt-image-2.5-flare','gpt-image-2.5-flare-2026-09-08','gpt-image-2.5-sunburst','gpt-image-2.5-sunburst-2026-09-08','gpt-image-2.6-flare','gpt-image-2.6-sunburst','chatgpt-image-latest'];
const environment = databaseEnvironment;
function request(path,body,cookie,method=body?'POST':'GET',extra={}){return new Request('https://yingjian.test/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...extra},body:body?JSON.stringify(body):undefined});}
const memberPassword='member-password-for-tests';
async function signup(env,code=env.INVITE_CODE,cookie,extra={}){return handleApi(request('auth/register',{username:'user_'+crypto.randomUUID().replaceAll('-','').slice(0,15),password:memberPassword,inviteCode:code,...extra},cookie),env);}
async function extraInvite(env){const {data}=await loadInvites(env);const code='test-'+crypto.randomUUID();await changeInvites(env,{revision:data.revision,codes:code});return code;}
async function unlock(env,cookie){const users=await env.BUCKET.accounts.all();const used=users.some(user=>user.registrationInvite?.code===env.INVITE_CODE);const code=used?await extraInvite(env):env.INVITE_CODE;const response=await signup(env,code,cookie);assert.equal(response.status,200);return response.headers.get('set-cookie').split(';')[0];}
function input(extra={}){return {requestId:crypto.randomUUID(),mode:'generate',prompt:'一个白色陶瓷杯，简洁的摄影背景',model:'gpt-image-2.5-flare',ratio:'1:1',quality:'low',count:1,style:'摄影',...extra};}
function mockOpenAI(t,handler){return t.mock.method(globalThis,'fetch',async(url,options)=>{assert.ok(url.startsWith('https://api.openai.com/v1/'));if(url.endsWith('/models'))return Response.json({data:[...modelIds,'gpt-6-astra','gpt-6-luna','gpt-6-sol','gpt-6.1-sol','gpt-6.1-terra'].map(id=>({id}))});if(handler)return handler(url,options);return Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}],size:'1024x1024',usage:{total_tokens:100}});});}

test('未输入邀请码时，模型、生成和图片接口均拒绝访问',async t=>{
  const env=await environment();const mock=mockOpenAI(t);
  for(const path of ['config','works','assets/abcdefghijklmnop'])assert.equal((await handleApi(request(path),env)).status,401);
  assert.equal((await handleApi(request('images',input()),env)).status,401);
  assert.equal(mock.mock.calls.length,0);
});

test('账号注册需邀请码且密码哈希保存，登录与退出会话由服务端校验',async t=>{
  const env=await environment();mockOpenAI(t);
  assert.equal((await signup(env,'wrong')).status,403);
  assert.equal((await signup(env,'')).status,400);
  const registration=await signup(env,env.INVITE_CODE,null,{username:'alice',role:'admin'});
  assert.equal(registration.status,200);
  const header=registration.headers.get('set-cookie');assert.match(header,/HttpOnly/);assert.match(header,/Secure/);assert.match(header,/SameSite=Lax/);
  const cookie=header.split(';')[0];const account=await registration.json();assert.equal(account.role,'member');
  const saved=({users:await env.BUCKET.accounts.all()});assert.equal(JSON.stringify(saved).includes(memberPassword),false);
  assert.equal((await handleApi(request('config',null,cookie),env)).status,200);
  assert.equal((await handleApi(request('config',null,cookie+'x'),env)).status,401);
  assert.equal((await signup(env,env.INVITE_CODE,null,{username:'ALICE'})).status,409);
  assert.equal((await signup(env,env.INVITE_CODE,null,{username:'admin'})).status,409);
  assert.equal((await handleApi(request('auth/login',{username:'alice',password:'wrong-password'}),env)).status,401);
  const login=await handleApi(request('auth/login',{username:'ALICE',password:memberPassword}),env);assert.equal(login.status,200);assert.equal((await login.json()).user.id,account.user.id);
  await handleApi(request('session',null,cookie,'DELETE'),env);
  assert.equal((await handleApi(request('config',null,cookie),env)).status,401);
  assert.equal((await handleApi(request('unlock',{code:env.INVITE_CODE}),env)).status,410);
});

test('目录保留全部 GPT Image 与固定版本，服务端拒绝不兼容参数',async t=>{
  const env=await environment();mockOpenAI(t);const cookie=await unlock(env);
  const data=await(await handleApi(request('config',null,cookie),env)).json();assert.deepEqual(new Set(data.models.map(m=>m.id)),new Set(modelIds));
  assert.equal(data.defaultModel,'gpt-image-2.6-sunburst');
  for(const id of modelIds){const model=capabilities(id);assert.equal(imagePayload(input({model:id}),model,'owner').model,id);}
  assert.throws(()=>imagePayload(input({ratio:'9:16'}),capabilities('gpt-image-1.5'),'owner'),/比例/);
  assert.throws(()=>imagePayload(input({quality:'max'}),capabilities('gpt-image-2'),'owner'),/画质/);
  assert.equal(imagePayload(input({ratio:'9:16',quality:'max'}),capabilities('gpt-image-2.6-flare'),'owner').size,'1008x1792');
  assert.equal((await handleApi(request('images',input({model:'gpt-6-astra'}),cookie),env)).status,400);
});

test('多个邀请码支持分隔格式，删除邀请码只阻止新注册',async()=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code',INVITE_CODE:' first-code , second-code\nthird-code，fourth-code,first-code'});
  for(const code of ['second-code',' third-code ','fourth-code'])assert.equal((await signup(env,code)).status,200);
  assert.equal((await signup(env,'first-code,second-code')).status,403);
  const response=await signup(env,'first-code',null,{username:'kept_account'});const cookie=response.headers.get('set-cookie').split(';')[0];
  const {data}=await loadInvites(env);await changeInvites(env,{revision:data.revision},data.invites.find(row=>row.code==='first-code').id,true);
  assert.equal((await signup(env,'first-code')).status,409);
  assert.equal((await handleApi(request('works',null,cookie),env)).status,200);
  assert.equal((await handleApi(request('auth/login',{username:'kept_account',password:memberPassword}),env)).status,200);
});

test('生成结果持久保存、可收藏与读取，并隔离不同浏览器空间',async t=>{
  const env=await environment();mockOpenAI(t);const cookie=await unlock(env);const other=await unlock(env);
  const response=await handleApi(request('images',input(),cookie),env);assert.equal(response.status,200);
  const data=await response.json();const id=data.works[0].id;assert.equal(data.works[0].live,true);
  assert.equal((await(await handleApi(request('works',null,cookie),env)).json()).works.length,1);
  assert.equal((await(await handleApi(request('works',null,other),env)).json()).works.length,0);
  const file=await handleApi(request('assets/'+id,null,cookie),env);assert.equal(file.status,200);assert.equal(file.headers.get('content-type'),'image/jpeg');
  assert.equal((await handleApi(request('assets/'+id,null,other),env)).status,404);
  assert.equal((await handleApi(request('works/'+id,{favorite:true},other,'PATCH'),env)).status,404);
  const favorite=await(await handleApi(request('works/'+id,{favorite:true},cookie,'PATCH'),env)).json();assert.equal(favorite.work.favorite,true);
  const trace=await handleApi(request('works?limit=1',null,cookie,'GET',{'X-Request-Id':'trace-001'}),env);assert.equal(trace.headers.get('X-Request-Id'),'trace-001');assert.equal((await trace.json()).works.length,1);
  assert.equal((await handleApi(request('works/'+id,{favorite:false},cookie,'PATCH',{'Sec-Fetch-Site':'cross-site'}),env)).status,403);
});

test('图片编辑使用指定模型与参考图，非法图片不会被转发',async t=>{
  const env=await environment();let captured;
  mockOpenAI(t,(url,options)=>{captured={url,body:JSON.parse(options.body)};return Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}]});});
  const cookie=await unlock(env);
  const response=await handleApi(request('images',input({mode:'edit',model:'gpt-image-2.6-sunburst',image:imageData}),cookie),env);assert.equal(response.status,200);
  assert.ok(captured.url.endsWith('/images/edits'));assert.equal(captured.body.model,'gpt-image-2.6-sunburst');assert.equal(captured.body.images[0].image_url,imageData);
  assert.equal((await handleApi(request('images',input({mode:'edit',image:'http://127.0.0.1/private'}),cookie),env)).status,400);
});

test('重复提交不会重复调用付费接口，原始上游报错不会泄漏密钥',async t=>{
  const env=await environment();let calls=0;
  mockOpenAI(t,()=>{calls++;return Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}]});});
  const cookie=await unlock(env),body=input();
  assert.equal((await handleApi(request('images',body,cookie),env)).status,200);
  assert.equal((await handleApi(request('images',body,cookie),env)).status,200);assert.equal(calls,1);
  t.mock.restoreAll();
  mockOpenAI(t,()=>Response.json({error:{code:'invalid_api_key',message:env.OPENAI_API_KEY}},{status:401}));
  const failure=await handleApi(request('images',input(),cookie),env);assert.equal(failure.status,502);assert.equal((await failure.text()).includes(env.OPENAI_API_KEY),false);
});

test('同一账户最多三个并发任务，其他账户独立计数且拒绝跨来源请求',async t=>{
  const env=await environment(),pending=[],entered=[];
  mockOpenAI(t,()=>{entered.push(true);return new Promise(resolve=>pending.push(()=>resolve(Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}]}))));});
  const cookie=await unlock(env),other=await unlock(env);
  const jobs=Array.from({length:3},()=>handleApi(request('images',input(),cookie),env));
  while(entered.length<3)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal((await handleApi(request('images',input(),cookie),env)).status,429);
  const fourth=handleApi(request('images',input(),other),env);
  while(entered.length<4)await new Promise(resolve=>setTimeout(resolve,5));
  for(const release of pending)release();
  for(const result of await Promise.all([...jobs,fourth]))assert.equal(result.status,200);
  assert.equal((await handleApi(request('images',input(),cookie,'POST',{Origin:'https://elsewhere.test'}),env)).status,403);
});

test('后台任务立即响应，刷新与退出不停止任务，结果只对所属账户可见',async t=>{
  const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);
  let release;const hold=new Promise(resolve=>release=resolve);let calls=0;
  mockOpenAI(t,async()=>{calls++;await hold;return Response.json({data:Array.from({length:4},()=>({['b64'+'_json']:fixture.toString('base64')}))});});
  const registration=await signup(env,env.INVITE_CODE,null,{username:'task_member'}),cookie=registration.headers.get('set-cookie').split(';')[0],other=await unlock(env);
  const payload=input({count:4,requestId:'job-b64-marker-0001'});const submission=await handleApi(request('tasks',payload,cookie),env);assert.equal(submission.status,202);
  const accepted=await submission.json();assert.equal(accepted.task.id,payload.requestId);assert.equal(background.length,1);
  const duplicate=await handleApi(request('tasks',payload,cookie),env);assert.equal(duplicate.status,200);assert.equal(background.length,1);
  const running=await(await handleApi(request('tasks',null,cookie),env)).json();assert.equal(running.tasks.length,1);assert.equal(running.tasks[0].count,4);
  assert.equal((await(await handleApi(request('tasks',null,other),env)).json()).tasks.length,0);
  assert.equal((await(await handleApi(request('session',null,cookie),env)).json()).authenticated,true);
  await handleApi(request('session',null,cookie,'DELETE'),env);
  release();await Promise.all(background);assert.equal(calls,1);
  const login=await handleApi(request('auth/login',{username:'task_member',password:memberPassword}),env),newCookie=login.headers.get('set-cookie').split(';')[0];
  const done=await(await handleApi(request('tasks',null,newCookie),env)).json();assert.equal(done.tasks[0].state,'done');assert.equal(done.tasks[0].workIds.length,4);
  assert.doesNotMatch(JSON.stringify(done), /"(?:b64_json|image_url)"\s*:|data:image\//);assert.equal(JSON.stringify(done).includes(env.OPENAI_API_KEY),false);
  const works=await(await handleApi(request('works',null,newCookie),env)).json();assert.equal(works.works.length,4);assert.ok(works.works.every(w=>w.batchId===payload.requestId));
  await handleApi(request('works/'+works.works[0].id,null,newCookie,'DELETE'),env);
  assert.equal((await(await handleApi(request('works',null,newCookie),env)).json()).works.length,3);
});

test('失败任务释放并发名额，任务中心显示脱敏原因且不自动重试',async t=>{
  const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);const cookie=await unlock(env);
  let calls=0;mockOpenAI(t,()=>{calls++;return Response.json({error:{code:'insufficient_quota',message:env.OPENAI_API_KEY}},{status:429});});
  for(let i=0;i<4;i++){const payload=input();assert.equal((await handleApi(request('tasks',payload,cookie),env)).status,202);await Promise.all(background);assert.equal((await handleApi(request('tasks',payload,cookie),env)).status,200);}
  const result=await(await handleApi(request('tasks',null,cookie),env)).json();assert.equal(result.tasks.length,4);assert.equal(calls,4);assert.ok(result.tasks.every(task=>task.state==='failed'&&task.error.includes('额度不足')));assert.equal(JSON.stringify(result).includes(env.OPENAI_API_KEY),false);
});

async function loginCode(env,code,cookie){const response=code===env.ADMIN_INVITE_CODE?await handleApi(request('auth/login',{username:'admin',password:env.ADMIN_INITIAL_PASSWORD}),env):await signup(env,code,cookie);assert.equal(response.status,200);return response.headers.get('set-cookie').split(';')[0];}

test('超级管理员独立登录，普通注册无法获得后台权限',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'});mockOpenAI(t);
  const member=await unlock(env),admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  assert.equal((await(await handleApi(request('session',null,admin),env)).json()).role,'admin');
  assert.equal((await signup(env,env.ADMIN_INVITE_CODE)).status,403);
  for(const path of ['admin/invites','admin/provider','admin/accounts']){
    assert.equal((await handleApi(request(path),env)).status,401);
    assert.equal((await handleApi(request(path,null,member),env)).status,403);
    assert.equal((await handleApi(request(path,{role:'admin'},member,'POST'),env)).status,403);
  }
  const listed=await(await handleApi(request('admin/invites',null,admin),env)).json();assert.equal(listed.invites.length,1);
  assert.equal(JSON.stringify(listed).includes(env.ADMIN_INVITE_CODE),false);
  assert.equal((await handleApi(request('admin/invites',{revision:listed.revision,codes:env.ADMIN_INVITE_CODE},admin),env)).status,400);
});

test('后台批量邀请码可注册，停用与删除不撤销已有账号',async()=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'});const admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  const get=async()=>(await handleApi(request('admin/invites',null,admin),env)).json();
  const initial=await get();const made=await(await handleApi(request('admin/invites',{revision:initial.revision,count:3,label:'朋友'},admin),env)).json();
  const records=made.invites.filter(row=>made.createdIds.includes(row.id));assert.equal(records.length,3);assert.equal(new Set(records.map(row=>row.code)).size,3);
  const member=await loginCode(env,records[0].code);
  let response=await handleApi(request('admin/invites/'+records[0].id,{revision:made.revision,enabled:false},admin,'PATCH'),env);assert.equal(response.status,200);
  assert.equal((await signup(env,records[0].code)).status,409);assert.equal((await handleApi(request('works',null,member),env)).status,200);
  const data=await response.json();response=await handleApi(request('admin/invites/'+records[0].id,{revision:data.revision},admin,'DELETE'),env);assert.equal(response.status,200);
  assert.equal((await signup(env,records[0].code)).status,409);assert.equal((await handleApi(request('works',null,member),env)).status,200);
});

test('后台并发修改使用版本保护，不会覆盖另一个管理员的更新',async()=>{
  const env=await environment({ADMIN_INVITE_CODE:'test-admin.'});const admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  const before=await(await handleApi(request('admin/invites',null,admin),env)).json();
  const results=await Promise.all(['first-new-code','second-new-code'].map(code=>handleApi(request('admin/invites',{revision:before.revision,codes:code},admin),env)));
  assert.deepEqual(results.map(response=>response.status).sort(),[200,409]);
  const after=await(await handleApi(request('admin/invites',null,admin),env)).json();assert.equal(after.invites.length,2);
});

test('API Key 验证后加密保存，不向浏览器返回明文，并立即用于模型请求',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'test-admin.'});const admin=await loginCode(env,env.ADMIN_INVITE_CODE),member=await unlock(env);
  const key='sk-'+('test-only-secret-'.repeat(4));let usedKey='';
  t.mock.method(globalThis,'fetch',async(url,options)=>{usedKey=options.headers.Authorization;return Response.json({data:modelIds.map(id=>({id}))});});
  const info=await(await handleApi(request('admin/provider',null,admin),env)).json();assert.equal(info.revision,null);assert.equal(JSON.stringify(info).includes(env.OPENAI_API_KEY),false);
  const saved=await handleApi(request('admin/provider',{revision:null,key},admin,'PUT'),env);assert.equal(saved.status,200);assert.equal(usedKey,'Bearer '+key);
  const data=await saved.json();assert.equal(data.source,'saved');assert.equal(data.modelCount,modelIds.length);assert.equal(JSON.stringify(data).includes(key),false);
  const file=await env.BUCKET.get('settings/openai.json');const ciphertext=await file.json();assert.equal(JSON.stringify(ciphertext).includes(key),false);assert.ok(ciphertext.ciphertext);
  const config=await handleApi(request('config?refresh=1',null,member),env);assert.equal(config.status,200);assert.equal(usedKey,'Bearer '+key);
  assert.equal((await handleApi(request('admin/provider',{revision:null,key},admin,'PUT'),env)).status,409);
  assert.equal((await handleApi(request('admin/provider',{revision:data.revision,key},admin,'PUT',{Origin:'https://elsewhere.test'}),env)).status,403);
});

test('无效 API Key 不覆盖现有配置',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'test-admin.'});const admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  t.mock.method(globalThis,'fetch',async()=>Response.json({error:{code:'invalid_api_key',message:'测试中的无效密钥'}},{status:401}));
  const response=await handleApi(request('admin/provider',{revision:null,key:'sk-'+('invalid-test-key-'.repeat(4))},admin,'PUT'),env);
  assert.equal(response.status,400);assert.equal(await env.BUCKET.get('settings/openai.json'),null);
});

test('并发注册不产生重名账号，修改密码撤销其他设备会话',async()=>{
  const env=await environment();
  const registrations=await Promise.all([signup(env,env.INVITE_CODE,null,{username:'same_name'}),signup(env,env.INVITE_CODE,null,{username:'same_name'})]);
  assert.deepEqual(registrations.map(r=>r.status).sort(),[200,409]);
  const first=registrations.find(r=>r.status===200).headers.get('set-cookie').split(';')[0];
  const second=(await handleApi(request('auth/login',{username:'same_name',password:memberPassword}),env)).headers.get('set-cookie').split(';')[0];
  assert.equal((await handleApi(request('account',{currentPassword:'incorrect',newPassword:'new-account-password'},first,'PUT'),env)).status,400);
  const updated=await handleApi(request('account',{username:'same_name',displayName:'新昵称',currentPassword:memberPassword,newPassword:'new-account-password'},first,'PUT'),env);
  assert.equal(updated.status,200);const fresh=updated.headers.get('set-cookie').split(';')[0];
  assert.equal((await handleApi(request('works',null,first),env)).status,401);assert.equal((await handleApi(request('works',null,second),env)).status,401);
  assert.equal((await handleApi(request('works',null,fresh),env)).status,200);
  assert.equal((await handleApi(request('auth/login',{username:'same_name',password:memberPassword}),env)).status,401);
  assert.equal((await handleApi(request('auth/login',{username:'same_name',password:'new-account-password'}),env)).status,200);
});

test('旧空间凭据只能被一个账号认领，跨设备登录保留作品并补齐文件大小',async()=>{
  const env=await environment(),owner=crypto.randomUUID(),id=crypto.randomUUID();
  const payload=owner+'.1.'+'a'.repeat(16);
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.SESSION_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload))).toString('hex');
  const legacy='yingjian_session='+payload+'.'+signature;
  await env.BUCKET.put(`images/${owner}/${id}`,fixture,{httpMetadata:{contentType:'image/jpeg'}});
  await env.TEST_SQL.query('INSERT INTO account_spaces(space_id) VALUES($1)',[owner]);
  await env.BUCKET.put(`works/${owner}/${id}.json`,JSON.stringify({id,title:'原有作品',prompt:'原有描述',timestamp:1,live:true}));
  const registered=await signup(env,env.INVITE_CODE,legacy,{username:'migration_owner'});const cookie=registered.headers.get('set-cookie').split(';')[0];
  const works=await(await handleApi(request('works',null,cookie),env)).json();assert.equal(works.works[0].id,id);assert.equal(works.works[0].fileBytes,fixture.length);
  const second=(await signup(env,await extraInvite(env),legacy)).headers.get('set-cookie').split(';')[0];
  assert.equal((await(await handleApi(request('works',null,second),env)).json()).works.length,0);
  assert.equal((await handleApi(request('assets/'+id,null,second),env)).status,404);
  const another=(await handleApi(request('auth/login',{username:'migration_owner',password:memberPassword}),env)).headers.get('set-cookie').split(';')[0];
  assert.equal((await handleApi(request('assets/'+id,null,another),env)).status,200);
  assert.equal((await handleApi(request('works',null,legacy),env)).status,401);
});

test('分享必须由作品主人发起，广场只展示分享内容，撤回与删除立即阻断图片',async t=>{
  const env=await environment();mockOpenAI(t);const owner=await unlock(env),other=await unlock(env);
  const generated=await(await handleApi(request('images',input(),owner),env)).json();const work=generated.works[0];
  assert.equal(work.fileBytes,fixture.length);
  assert.equal((await handleApi(request('square'),env)).status,401);
  assert.equal((await handleApi(request('square/assets/'+work.id,null,other),env)).status,404);
  assert.equal((await handleApi(request('works/'+work.id+'/share',{},other),env)).status,404);
  const shared=await handleApi(request('works/'+work.id+'/share',{},owner),env);assert.equal(shared.status,200);
  const posts=await(await handleApi(request('square',null,other),env)).json();assert.equal(posts.posts.length,1);assert.equal(posts.posts[0].prompt,work.prompt);assert.equal(posts.posts[0].canUnshare,false);assert.equal('owner' in posts.posts[0],false);assert.equal('space' in posts.posts[0],false);
  assert.equal((await handleApi(request('square/assets/'+work.id,null,other),env)).status,200);
  assert.equal((await handleApi(request('assets/'+work.id,null,other),env)).status,404);
  assert.equal((await handleApi(request('square/'+work.id,null,other,'DELETE'),env)).status,403);
  assert.equal((await handleApi(request('square/'+work.id,null,owner,'DELETE'),env)).status,200);
  assert.equal((await handleApi(request('square/assets/'+work.id,null,other),env)).status,404);
  await handleApi(request('works/'+work.id+'/share',{},owner),env);
  assert.equal((await handleApi(request('works/'+work.id,null,owner,'DELETE'),env)).status,200);
  assert.equal((await(await handleApi(request('square',null,other),env)).json()).posts.length,0);
  assert.equal((await handleApi(request('square/assets/'+work.id,null,other),env)).status,404);
});

test('余额未设置时不虚构剩余金额，只有管理员可校准且用量只扣一次',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),member=await unlock(env),admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  const before=await(await handleApi(request('budget',null,member),env)).json();assert.equal(before.remainingUsd,null);assert.equal(before.configured,false);
  assert.equal((await handleApi(request('admin/budget',{balanceUsd:1,revision:null},member,'PUT'),env)).status,403);
  assert.equal((await handleApi(request('admin/budget',{balanceUsd:1,revision:null},admin,'PUT'),env)).status,200);
  mockOpenAI(t,()=>Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}],usage:{input_tokens:150,input_tokens_details:{text_tokens:100,image_tokens:50},output_tokens:1000}}));
  const job=input();assert.equal((await handleApi(request('images',job,member),env)).status,200);
  assert.equal((await handleApi(request('images',job,member),env)).status,200);
  const after=await(await handleApi(request('budget',null,member),env)).json();assert.equal(after.imageCount,1);assert.equal(after.unpriced,0);assert.ok(Math.abs(after.spentUsd-.0309)<1e-9);assert.ok(Math.abs(after.remainingUsd-.9691)<1e-9);
  assert.equal((await handleApi(request('admin/budget',{balanceUsd:5,revision:null},admin,'PUT'),env)).status,409);
});

test('思考强度仅发送给支持的模型，账单拒绝不会暴露密钥',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  assert.equal(imagePayload(input({complexity:'low'}),capabilities('gpt-image-2.6-flare'),'owner').complexity,'low');
  assert.throws(()=>imagePayload(input({complexity:'low'}),capabilities('gpt-image-2.5-flare'),'owner'),/思考强度/);
  t.mock.method(globalThis,'fetch',async()=>Response.json({error:{message:env.OPENAI_API_KEY}},{status:403}));
  const response=await handleApi(request('admin/billing-probe',{},admin),env);assert.equal(response.status,200);
  const data=await response.json();assert.equal(data.status,403);assert.equal(data.balanceAvailable,false);assert.equal(JSON.stringify(data).includes(env.OPENAI_API_KEY),false);
});

test('手动生成数量支持 1–10 的整数，多张结果保留模型与稳定批次顺序',async t=>{
  const env=await environment(),cookie=await unlock(env);let sent;
  mockOpenAI(t,(url,options)=>{sent=JSON.parse(options.body);return Response.json({data:Array.from({length:sent.n},()=>({['b64'+'_json']:fixture.toString('base64')})),usage:{input_tokens:1,input_tokens_details:{text_tokens:1,image_tokens:0},output_tokens:100}});});
  for(const value of [0,11,2.5,'3',null])assert.throws(()=>imagePayload(input({count:value}),capabilities('gpt-image-2.6-flare'),'owner'),/整数/);
  for(const count of [3,4,10]){
    const job=input({count,model:'gpt-image-2.6-flare'});
    const response=await handleApi(request('images',job,cookie),env);assert.equal(response.status,200);const data=await response.json();
    assert.equal(sent.n,count);assert.equal(data.works.length,count);
    assert.ok(data.works.every(w=>w.model==='gpt-image-2.6-flare'&&w.batchId===job.requestId&&w.batchCount===count));
    assert.deepEqual(data.works.map(w=>w.batchIndex),Array.from({length:count},(_,i)=>i));
    const loaded=await(await handleApi(request('works',null,cookie),env)).json();
    assert.deepEqual(loaded.works.filter(w=>w.batchId===job.requestId).map(w=>w.id),data.works.map(w=>w.id));
  }
});

test('每个邀请码仅能注册一个账户，并发注册只有一个成功',async()=>{
  const env=await environment();
  const results=await Promise.all(['first_friend','second_friend'].map(username=>signup(env,env.INVITE_CODE,null,{username})));
  assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
  const rejection=await results.find(result=>result.status===409).json();assert.equal(rejection.error.code,'invite_used');assert.match(rejection.error.message,/换一个邀请码/);
  const stored=({users:await env.BUCKET.accounts.all()});assert.equal(stored.users.filter(user=>user.role==='member').length,1);
  const second=await extraInvite(env);const winner=stored.users.find(user=>user.role==='member');
  assert.equal((await signup(env,second,null,{username:winner.username})).status,409);
  assert.equal((await signup(env,second)).status,200);
});

test('已绑定邀请码不能改码或更换账户，删除重建也不能重复使用',async()=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),admin=await loginCode(env,env.ADMIN_INVITE_CODE),member=await unlock(env);
  const account=(await(await handleApi(request('session',null,member),env)).json()).user;
  let data=await(await handleApi(request('admin/invites',null,admin),env)).json();const invitation=data.invites[0];
  assert.equal(invitation.boundAccounts[0].id,account.id);assert.equal('imageCount' in invitation,false);assert.equal('totalImages' in data,false);
  assert.equal((await handleApi(request('admin/invites/'+invitation.id,{revision:data.revision,code:'different-code'},admin,'PATCH'),env)).status,409);
  for(const who of [member,admin])assert.equal((await handleApi(request('admin/accounts/'+account.id+'/invite',{inviteId:'another-invite'},who,'PATCH'),env)).status,who===admin?405:403);
  const secondCode=await extraInvite(env);
  data=await(await handleApi(request('admin/invites',null,admin),env)).json();
  const changed=await handleApi(request('admin/invites/'+invitation.id,{revision:data.revision,label:'已绑定仍可改备注'},admin,'PATCH'),env);assert.equal(changed.status,200);data=await changed.json();
  const deleted=await handleApi(request('admin/invites/'+invitation.id,{revision:data.revision},admin,'DELETE'),env);assert.equal(deleted.status,200);data=await deleted.json();
  assert.equal((await handleApi(request('admin/invites',{revision:data.revision,codes:env.INVITE_CODE},admin),env)).status,409);
  assert.equal((await signup(env,env.INVITE_CODE)).status,409);
  assert.equal((await handleApi(request('works',null,member),env)).status,200);
  const stored=({users:await env.BUCKET.accounts.all()});assert.equal(stored.users.find(user=>user.id===account.id).registrationInvite.code,env.INVITE_CODE);
  assert.equal((await signup(env,secondCode)).status,200);
});

test('注册与邀请码编辑事务互斥，成功绑定后不能改码',async()=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  const data=await(await handleApi(request('admin/invites',null,admin),env)).json();
  const [registration,rename]=await Promise.all([
    signup(env,env.INVITE_CODE,null,{username:'race_friend'}),
    handleApi(request('admin/invites/'+data.invites[0].id,{revision:data.revision,code:'edited-code'},admin,'PATCH'),env),
  ]);
  const after=await(await handleApi(request('admin/invites',null,admin),env)).json();
  if(registration.status===200){assert.equal(rename.status,409);assert.equal(after.invites[0].code,env.INVITE_CODE);}
  else {assert.equal(registration.status,403);assert.equal(rename.status,200);assert.equal(after.invites[0].boundAccounts.length,0);}
});

test('账户按模型累计统计包含超管和删除图片，任务与账本不重复计数',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),admin=await loginCode(env,env.ADMIN_INVITE_CODE),member=await unlock(env),other=await unlock(env);
  const user=(await(await handleApi(request('session',null,member),env)).json()).user;
  const administrator=(await(await handleApi(request('session',null,admin),env)).json()).user;
  mockOpenAI(t,(url,options)=>Response.json({data:Array.from({length:JSON.parse(options.body).n},()=>({['b64'+'_json']:fixture.toString('base64')})),usage:{total_tokens:100}}));
  const job=input({count:4,prompt:'仅属于这个账户的私人提示词'});
  const result=await(await handleApi(request('images',job,member),env)).json();
  await handleApi(request('images',job,member),env);
  await handleApi(request('images',input({count:2,model:'gpt-image-2.6-sunburst'}),member),env);
  await handleApi(request('images',input({model:'gpt-image-1.5'}),admin),env);
  await handleApi(request('works/'+result.works[0].id,null,member,'DELETE'),env);
  assert.equal((await handleApi(request('admin/accounts',null,member),env)).status,403);
  assert.equal((await handleApi(request('admin/budget',null,member),env)).status,403);
  assert.equal((await handleApi(request('admin/budget',null,admin),env)).status,200);
  let stats=await(await handleApi(request('admin/accounts',null,admin),env)).json();
  const account=stats.accounts.find(row=>row.id===user.id);assert.equal(account.imageCount,6);
  assert.deepEqual(Object.fromEntries(account.modelCounts.map(row=>[row.model,row.imageCount])),{'gpt-image-2.5-flare':4,'gpt-image-2.6-sunburst':2});
  assert.equal(stats.accounts.find(row=>row.id===administrator.id).imageCount,1);assert.equal(stats.totalAccounts,3);assert.equal(stats.totalImages,7);
  for(const secret of [job.prompt,env.OPENAI_API_KEY,memberPassword,'password','salt','registrationInvite'])assert.equal(JSON.stringify(stats).includes(secret),false);
  const invites=await(await handleApi(request('admin/invites',null,admin),env)).json();
  await handleApi(request('admin/invites/'+invites.invites[0].id,{revision:invites.revision},admin,'DELETE'),env);
  stats=await(await handleApi(request('admin/accounts',null,admin),env)).json();assert.equal(stats.accounts.find(row=>row.id===user.id).imageCount,6);
  assert.equal((await handleApi(request('works',null,other),env)).status,200);
});

test('历史账户和旧空间按实际模型统计，没有模型的记录明确标记未知',async()=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),admin=await loginCode(env,env.ADMIN_INVITE_CODE),member=await unlock(env);
  const user=(await env.BUCKET.accounts.all()).find(row=>row.role==='member');
  await env.TEST_SQL.query('SELECT gs_claim_space($1,$2)',[user.id,'legacy-space-0001']);
  await env.BUCKET.put(`jobs/${user.id}/legacy-request.json`,JSON.stringify({state:'done',result:{works:[{id:'old-image-1',model:'gpt-image-1.5'},{id:'old-image-2'}]}}));
  await env.BUCKET.put(`works/${user.id}/old-image-1.json`,JSON.stringify({id:'old-image-1',model:'gpt-image-1.5'}));
  await env.BUCKET.put('works/legacy-space-0001/standalone-work-0001.json',JSON.stringify({id:'standalone-work-0001',model:'gpt-image-2'}));
  await env.BUCKET.put(`jobs/${user.id}/failed.json`,JSON.stringify({state:'failed',result:{works:[{id:'failed-image'}]}}));
  const stats=await(await handleApi(request('admin/accounts',null,admin),env)).json();const found=stats.accounts.find(row=>row.id===user.id);
  assert.equal(found.imageCount,3);assert.deepEqual(Object.fromEntries(found.modelCounts.map(row=>[row.model,row.imageCount])),{'gpt-image-1.5':1,'gpt-image-2':1,'null':1});
  assert.equal((await handleApi(request('works',null,member),env)).status,200);
  assert.equal((await handleApi(request('works/standalone-work-0001',null,member,'DELETE'),env)).status,200);
  const after=await(await handleApi(request('admin/accounts',null,admin),env)).json();assert.equal(after.accounts.find(row=>row.id===user.id).imageCount,3);
});

test('超管可以启停其他账户但不能删除，停用撤销所有会话且重新启用不会恢复旧会话',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),admin=await loginCode(env,env.ADMIN_INVITE_CODE),member=await unlock(env);const mocked=mockOpenAI(t);
  const user=(await(await handleApi(request('session',null,member),env)).json()).user;
  const administrator=(await(await handleApi(request('session',null,admin),env)).json()).user;
  const path='admin/accounts/'+user.id;
  const login=()=>handleApi(request('auth/login',{username:user.username,password:memberPassword}),env);
  const another=(await login()).headers.get('set-cookie').split(';')[0];
  const body={enabled:false,expectedStatusRevision:null};
  assert.equal((await handleApi(request(path,body,member,'PATCH'),env)).status,403);
  assert.equal((await handleApi(request('admin/accounts/'+administrator.id,body,admin,'PATCH'),env)).status,403);
  assert.equal((await handleApi(request(path,{...body,registrationInvite:{id:'replace-invite'}},admin,'PATCH'),env)).status,400);
  assert.equal((await handleApi(request(path,{},admin,'DELETE'),env)).status,405);
  const changed=await handleApi(request(path,body,admin,'PATCH'),env);assert.equal(changed.status,200);const disabled=(await changed.json()).account;assert.equal(disabled.disabled,true);
  for(const cookie of [member,another]){
    for(const target of ['works','config','square','budget'])assert.equal((await handleApi(request(target,null,cookie),env)).status,401);
    assert.equal((await handleApi(request('images',input(),cookie),env)).status,401);
    assert.equal((await(await handleApi(request('session',null,cookie),env)).json()).authenticated,false);
  }
  assert.equal(mocked.mock.calls.length,0);const rejected=await login();assert.equal(rejected.status,403);assert.equal((await rejected.json()).error.code,'account_disabled');
  assert.equal((await handleApi(request(path,{enabled:true,expectedStatusRevision:null},admin,'PATCH'),env)).status,409);
  assert.equal((await handleApi(request(path,{enabled:true,expectedStatusRevision:disabled.statusRevision},admin,'PATCH'),env)).status,200);
  assert.equal((await handleApi(request('works',null,member),env)).status,401);
  const restored=await login();assert.equal(restored.status,200);
  const cookie=restored.headers.get('set-cookie').split(';')[0];assert.equal((await handleApi(request('works',null,cookie),env)).status,200);
  assert.equal((await signup(env,env.INVITE_CODE)).status,409);
  const stored=({users:await env.BUCKET.accounts.all()});assert.equal(stored.users.length,2);assert.equal(stored.users.find(row=>row.id===user.id).registrationInvite.code,env.INVITE_CODE);
});


test('多参考图完整按顺序发送，兼容单图并拒绝非法或超量输入',async t=>{
  const env=await environment(),cookie=await unlock(env);let sent;
  mockOpenAI(t,(url,options)=>{sent={url,body:JSON.parse(options.body)};return Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}]});});
  const second='data:image/png;base64,iVBORw0KGgo=';
  const job=input({mode:'edit',images:[imageData,second]});
  const response=await handleApi(request('images',job,cookie),env);assert.equal(response.status,200);
  assert.ok(sent.url.endsWith('/images/edits'));assert.deepEqual(sent.body.images.map(row=>row.image_url),[imageData,second]);assert.equal((await response.json()).works[0].referenceCount,2);
  const capability=capabilities('gpt-image-2.6-flare');
  assert.equal(imagePayload(input({mode:'edit',images:Array(16).fill(second)}),capability,'owner').images.length,16);
  for(const images of [null,{},Array(17).fill(second),['https://private.test/image'],[null]])assert.throws(()=>imagePayload(input({mode:'edit',images}),capability,'owner'));
  assert.throws(()=>imagePayload(input({mode:'edit',images:[second],image:second}),capability,'owner'));
  assert.throws(()=>imagePayload(input({mode:'edit',images:Array(16).fill(imageData)}),capability,'owner'),/总大小/);
  const masked=imagePayload(input({mode:'edit',images:[second,imageData],mask:second}),capability,'owner');assert.equal(masked.mask.image_url,second);assert.equal(masked.images[0].image_url,second);
});

test('普通生图参考图同时校验 PNG、JPEG、WebP 魔数，拒绝伪造 MIME 与 GIF 冒充',()=>{
  const model=capabilities('gpt-image-2.6-flare');
  const valid={
    png:'data:image/png;base64,'+Buffer.from('89504e470d0a1a0a','hex').toString('base64'),
    jpeg:'data:image/jpeg;base64,'+Buffer.from('ffd8ffe0','hex').toString('base64'),
    webp:'data:image/webp;base64,'+Buffer.from('524946460000000057454250','hex').toString('base64'),
  };
  for(const image of Object.values(valid))assert.equal(imagePayload(input({mode:'edit',image}),model,'owner').images[0].image_url,image);
  const gif='data:image/gif;base64,'+Buffer.from('474946383961','hex').toString('base64');
  for(const image of [gif,valid.png.replace('image/png','image/jpeg'),valid.jpeg.replace('image/jpeg','image/png'),valid.webp.replace('image/webp','image/png')])assert.throws(()=>imagePayload(input({mode:'edit',image}),model,'owner'),/图片/);
  assert.throws(()=>imagePayload(input({mode:'edit',image:gif,mask:valid.png}),model,'owner'),/图片/);
});

test('GIF 生成和参考图动图保留原始字节、真实尺寸与动画参数，作品和广场可读取',async t=>{
  const env=await environment(),cookie=await unlock(env);let sent;
  const gif=Buffer.from('47494638396101000100800000000000ffffff21f90400140000002c000000000100010000020244010021f90400140000002c00000000010001000002024c01003b','hex');
  mockOpenAI(t,(url,options)=>{sent={url,body:JSON.parse(options.body)};return Response.json({data:[{['b64'+'_json']:gif.toString('base64')}],usage:{total_tokens:100}});});
  for(const images of [undefined,[imageData,imageData]]){
    const response=await handleApi(request('images',input({model:'gpt-image-2.6-flare',outputFormat:'gif',size:'auto',ratio:'auto',frameCount:2,frameDurationMs:25,...(images?{images}: {})}),cookie),env);
    assert.equal(response.status,200);const work=(await response.json()).works[0];
    assert.equal(sent.body.output_format,'gif');assert.equal(sent.body.frame_count,2);assert.equal(sent.body.frame_duration_ms,30);assert.equal('output_compression' in sent.body,false);assert.equal('mask' in sent.body,false);
    assert.ok(sent.url.endsWith(images?'/images/edits':'/images/generations'));
    assert.equal(work.mime,'image/gif');assert.equal(work.size,'1x1');assert.equal(work.frameCount,2);assert.equal(work.durationMs,400);assert.equal(work.fileBytes,gif.length);
    const asset=await handleApi(request('assets/'+work.id,null,cookie),env);assert.equal(asset.headers.get('content-type'),'image/gif');assert.deepEqual(Buffer.from(await asset.arrayBuffer()),gif);
    await handleApi(request('works/'+work.id+'/share',{},cookie),env);
    const shared=await handleApi(request('square/assets/'+work.id,null,cookie),env);assert.equal(shared.headers.get('content-type'),'image/gif');assert.deepEqual(Buffer.from(await shared.arrayBuffer()),gif);
    const square=await(await handleApi(request('square',null,cookie),env)).json();assert.equal(square.posts.find(post=>post.id===work.id).frameCount,2);
  }
  const works=await(await handleApi(request('works',null,cookie),env)).json();assert.ok(works.works.every(work=>work.mime==='image/gif'&&work.model==='gpt-image-2.6-flare'));
});

test('GIF 保存超时仅重传图片，持续失败区分保存错误并且不重复调用模型',async t=>{
  const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);
  const cookie=await unlock(env),gif=Buffer.from('47494638396101000100800000000000ffffff21f90400140000002c000000000100010000020244010021f90400140000002c00000000010001000002024c01003b','hex');
  let calls=0,uploads=0,persistent=false;
  mockOpenAI(t,()=>{calls++;return Response.json({data:[{b64_json:gif.toString('base64')}],usage:{total_tokens:100}});});
  const images=createOssStorage({client:{
    getBucketACL:async()=>({acl:'private'}),
    put:async(key,bytes,options)=>{uploads++;assert.deepEqual(bytes,gif);assert.ok(options.timeout>0&&options.timeout<=60000);if(persistent||uploads===1)throw Object.assign(new Error('不可公开的连接详情'),{name:'ResponseTimeoutError'});return {res:{headers:{etag:'saved'}}};},
    head:async()=>{throw {code:'NoSuchKey'};},
  }});
  const put=env.BUCKET.put.bind(env.BUCKET),logs=[];
  t.mock.method(console,'error',(...args)=>logs.push(args));
  t.mock.method(env.BUCKET,'put',(key,bytes,options)=>key.startsWith('images/')?images.put(key,bytes,options):put(key,bytes,options));
  for(const fail of [false,true]){
    persistent=fail;
    const body=input({model:'gpt-image-2.6-sunburst',outputFormat:'gif',size:'auto',frameCount:2,frameDurationMs:200});
    assert.equal((await handleApi(request('tasks',body,cookie),env)).status,202);await Promise.all(background);
    const task=(await(await handleApi(request('tasks',null,cookie),env)).json()).tasks.find(row=>row.id===body.requestId);
    assert.equal(task.state,fail?'failed':'done');assert.equal(task.workIds.length,fail?0:1);
    if(fail){assert.match(task.error,/模型已返回结果.*保存失败/);assert.equal(JSON.stringify(task).includes('不可公开'),false);}
    assert.equal((await handleApi(request('tasks',body,cookie),env)).status,200);
  }
  assert.equal(calls,2);assert.equal(uploads,4);assert.equal(logs.length,1);assert.equal(JSON.stringify(logs).includes('不可公开'),false);
  assert.equal(logs[0][1].name,'ResponseTimeoutError');assert.equal(logs[0][1].stage,'upload');
});

test('作品元数据登记失败只清理未登记图片，删除失败保留原错误并记录结构化告警',async t=>{
  const env=await environment(),cookie=await unlock(env),deleted=[],warnings=[];let failed=false;
  mockOpenAI(t,()=>Response.json({data:Array.from({length:2},()=>({b64_json:fixture.toString('base64')}))}));
  const put=env.BUCKET.put.bind(env.BUCKET),remove=env.BUCKET.delete.bind(env.BUCKET);
  t.mock.method(env.BUCKET,'put',async(key,value,options)=>{
    if(key.startsWith('works/')&&!failed){failed=true;throw Object.assign(new Error('元数据写入失败详情'),{code:'metadata_write_failed'});}
    return put(key,value,options);
  });
  t.mock.method(env.BUCKET,'delete',async keys=>{deleted.push(...(Array.isArray(keys)?keys:[keys]));throw Object.assign(new Error('删除失败详情'),{code:'cleanup_failed'});});
  t.mock.method(console,'warn',(...args)=>warnings.push(args));
  const response=await handleApi(request('images',input({count:2}),cookie),env);assert.equal(response.status,500);assert.equal(failed,true);
  assert.equal(deleted.length,1);assert.match(deleted[0],/^images\//);assert.equal(warnings.length,1);assert.equal(warnings[0][1].stage,'cleanup_unregistered');assert.equal(warnings[0][1].code,'cleanup_failed');
  const works=await(await handleApi(request('works',null,cookie),env)).json();assert.equal(works.works.length,1);
  assert.equal(JSON.stringify(await response.json()).includes('元数据写入失败详情'),false);
  await remove([]).catch(()=>{});
});

test('GIF 限制由服务端校验，静态图片不会携带动画参数，拒绝损坏或静态伪装输出',async t=>{
  const gif=input({model:'gpt-image-2.6-flare',outputFormat:'gif',size:'auto',frameCount:2,frameDurationMs:200});
  const model=capabilities(gif.model);
  assert.throws(()=>imagePayload(gif,capabilities('gpt-image-2.5-flare'),'owner'),/2.6/);
  assert.throws(()=>imagePayload({...gif,images:[imageData],mask:imageData},model,'owner'),/涂选/);
  assert.throws(()=>imagePayload({...gif,frameCount:17},model,'owner'),/帧数/);
  assert.throws(()=>imagePayload({...gif,frameDurationMs:0},model,'owner'),/时长/);
  assert.throws(()=>imagePayload({...gif,size:'1024x1024'},model,'owner'),/自动尺寸/);
  assert.throws(()=>imagePayload(input({frameCount:2}),model,'owner'),/只适用于/);
  const photo=imagePayload(input(),model,'owner');assert.equal(photo.output_format,'jpeg');assert.equal(photo.output_compression,90);assert.equal('frame_count' in photo,false);
  const env=await environment(),cookie=await unlock(env);mockOpenAI(t);
  const response=await handleApi(request('images',gif,cookie),env);assert.equal(response.status,502);assert.match((await response.json()).error.message,/格式/);
});

test('提示词工厂用 Luna max 识图，原图与结果隔离，重复提交不再调用模型',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');
  const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);
  const cookie=await unlock(env),other=await unlock(env);let payload,calls=0;
  mockOpenAI(t,(url,options)=>{assert.ok(url.endsWith('/responses'));payload=JSON.parse(options.body);calls++;return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(factoryFixture.analysis)}]}],usage:{input_tokens:1000,input_tokens_details:{cached_tokens:0},output_tokens:2000}});});
  assert.equal((await handleApi(request('prompt-factory'),env)).status,401);
  const body={requestId:crypto.randomUUID(),image:imageData,width:1536,height:1024,goal:'建筑摄影',constraints:'保留拱门',model:'gpt-6-astra',effort:'low'};
  const submitted=await handleApi(request('prompt-factory',body,cookie),env);assert.equal(submitted.status,202);await Promise.all(background);
  assert.equal(payload.model,'gpt-6-luna');assert.equal(payload.reasoning.effort,'max');assert.equal(payload.store,true);assert.equal(payload.background,true);assert.equal(payload.input[0].content[1].type,'input_image');assert.equal(payload.input[0].content[1].image_url,imageData);assert.equal(payload.text.format.strict,true);assert.match(payload.instructions,/1—Subject/);assert.match(payload.instructions,/5—Scene lighting/);
  const result=await(await handleApi(request('prompt-factory/'+body.requestId,null,cookie),env)).json();assert.equal(result.state,'done');assert.equal(result.analysis.prompt,factoryFixture.analysis.prompt);assert.equal(result.model,'gpt-6-luna');assert.equal(result.effort,'max');assert.equal(result.notes.goal,'建筑摄影');
  assert.equal((await handleApi(request('prompt-factory/'+body.requestId,null,other),env)).status,404);
  assert.equal((await handleApi(request('prompt-factory/assets/'+body.requestId,null,other),env)).status,404);
  const asset=await handleApi(request('prompt-factory/assets/'+body.requestId,null,cookie),env);assert.equal(asset.status,200);assert.deepEqual(Buffer.from(await asset.arrayBuffer()),fixture);
  assert.equal((await handleApi(request('prompt-factory',body,cookie),env)).status,200);assert.equal(calls,1);
  const budget=await(await handleApi(request('budget',null,cookie),env)).json();assert.equal(budget.imageCount,0);assert.ok(Math.abs(budget.spentUsd-.0011)<1e-10);assert.equal(budget.unpriced,0);
  const listing=await(await handleApi(request('tasks',null,cookie),env)).json();assert.equal(listing.tasks[0].kind,'analysis');assert.equal(listing.tasks[0].count,0);assert.equal(listing.tasks[0].analysisId,body.requestId);assert.equal(JSON.stringify(listing).includes('base64'),false);assert.equal(JSON.stringify(result).includes(env.OPENAI_API_KEY),false);
});

test('反推提交响应丢失进入未知状态，幂等键留存且禁止重复 POST', async t => {
  const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);const cookie=await unlock(env);
  let calls=0,idempotencyKey;
  mockOpenAI(t,(url,options)=>{
    if(url.endsWith('/responses')){calls++;idempotencyKey=options.headers['Idempotency-Key'];throw new Error('模拟提交响应丢失');}
    throw new Error('不应查询没有 responseId 的任务');
  });
  const body={requestId:crypto.randomUUID(),image:imageData,width:1536,height:1024};
  assert.equal((await handleApi(request('prompt-factory',body,cookie),env)).status,202);
  await Promise.all(background);
  const result=await(await handleApi(request('prompt-factory/'+body.requestId,null,cookie),env)).json();
  assert.equal(result.state,'unknown');assert.match(result.notice,/禁止自动重试/);assert.equal(result.analysis,null);
  assert.match(idempotencyKey,/^[a-f0-9]{64}$/);assert.equal(calls,1);assert.equal(JSON.stringify(result).includes(idempotencyKey),false);
  assert.equal((await handleApi(request('prompt-factory',body,cookie),env)).status,200);
  assert.equal((await handleApi(request('prompt-factory',{...body,requestId:crypto.randomUUID()},cookie),env)).status,409);
  assert.equal(calls,1);
});

test('反推直传先验图，签发不占任务，按账户、请求及内容确认后只反推一次',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');
  const background=[],env=await environment({waitUntil:promise=>background.push(promise)});
  const cookie=await unlock(env),other=await unlock(env);
  const grants=[],calls=[];
  env.BUCKET.signReferenceUpload=(key,mime,size)=>{
    grants.push({key,mime,size});return {url:'https://example.test/',fields:{key}};
  };
  mockOpenAI(t,(_,options)=>{
    calls.push(JSON.parse(options.body).input[0].content[1].image_url);
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(factoryFixture.analysis)}]}],usage:{input_tokens:1000,output_tokens:2000}});
  });
  const post=(body,who=cookie)=>handleApi(request('prompt-factory',body,who),env);
  const meta={requestId:crypto.randomUUID(),width:1536,height:1024,goal:'保留标题'};
  const first={...meta,image:imageData,preferDirect:true};
  assert.equal((await post(first,null)).status,401);
  assert.equal((await post({...first,image:'data:image/png;base64,AAAA'})).status,400);
  assert.equal(grants.length,0);
  const signed=await post(first);
  assert.equal(signed.status,200);
  const {upload,checksum,task}=await signed.json();
  assert.equal(task,undefined);assert.match(checksum,/^[a-f0-9]{64}$/);
  const key=upload.fields.key;
  assert.ok(key.startsWith('analysis-images/')&&key.endsWith('/'+meta.requestId));
  assert.deepEqual(grants,[{key,mime:'image/jpeg',size:fixture.length}]);
  const confirm={...meta,checksum};
  const missing=await post(confirm);
  assert.equal(missing.status,404);assert.equal((await missing.json()).error.code,'reference_not_received');
  const put=(key,value=fixture)=>env.BUCKET.put(key,value,{httpMetadata:{contentType:'image/jpeg'}});
  const bad=Buffer.from(fixture);bad[50]^=1;await put(key,bad);
  assert.equal((await post(confirm)).status,400);
  await put(key);
  const different={...meta,requestId:crypto.randomUUID()};
  await put(key.replace(meta.requestId,different.requestId));
  assert.equal((await post({...different,checksum})).status,400);
  const otherKey=(await (await post(first,other)).json()).upload.fields.key;
  assert.notEqual(key,otherKey);await put(otherKey);
  assert.equal((await post(confirm,other)).status,400);
  assert.equal((await handleApi(request('prompt-factory/assets/'+meta.requestId,null,cookie),env)).status,404);
  assert.equal((await (await handleApi(request('tasks',null,cookie),env)).json()).tasks.length,0);
  assert.equal(calls.length,0);assert.equal(background.length,0);
  const store=t.mock.method(env.BUCKET,'put');
  const accepted=await post(confirm);
  assert.equal(accepted.status,202);
  assert.match(accepted.headers.get('server-timing'),/oss_verify;dur=/);
  await Promise.all(background);
  assert.deepEqual(calls,[imageData]);
  assert.equal(store.mock.calls.some(c=>c.arguments[0]===key),false);
  for(const body of [first,confirm])assert.equal((await post(body)).status,200);
  assert.equal(grants.length,2);assert.equal(calls.length,1);
  const asset=await handleApi(request('prompt-factory/assets/'+meta.requestId,null,cookie),env);
  assert.deepEqual(Buffer.from(await asset.arrayBuffer()),fixture);
  assert.equal((await handleApi(request('prompt-factory/assets/'+meta.requestId,null,other),env)).status,404);
});

test('反推模型与思考强度仅超级管理员可改，保存校验可用型号与并发版本',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'admin-code'}),cookie=await unlock(env),admin=await loginCode(env,env.ADMIN_INVITE_CODE);mockOpenAI(t);
  assert.equal((await handleApi(request('admin/prompt-factory',null,cookie),env)).status,403);
  assert.equal((await handleApi(request('admin/prompt-factory',{model:'gpt-6-astra',effort:'max',revision:null},cookie,'PUT'),env)).status,403);
  const config=await(await handleApi(request('admin/prompt-factory',null,admin),env)).json();assert.equal(config.model,'gpt-6-luna');assert.equal(config.effort,'max');assert.ok(config.models.includes('gpt-6-astra'));
  assert.equal((await handleApi(request('admin/prompt-factory',{model:'gpt-6-astra',effort:'none',revision:null},admin,'PUT'),env)).status,400);
  assert.equal((await handleApi(request('admin/prompt-factory',{model:'gpt-image-2.6-flare',effort:'max',revision:null},admin,'PUT'),env)).status,400);
  const saved=await handleApi(request('admin/prompt-factory',{model:'gpt-6.1-terra',effort:'high',revision:null},admin,'PUT'),env);assert.equal(saved.status,200);
  assert.equal((await handleApi(request('admin/prompt-factory',{model:'gpt-6-luna',effort:'max',revision:null},admin,'PUT'),env)).status,409);
  const overview=await(await handleApi(request('prompt-factory',null,cookie),env)).json();assert.deepEqual(overview.config,{model:'gpt-6.1-terra',effort:'high'});
  assert.equal((await handleApi(request('prompt-factory',{requestId:crypto.randomUUID(),image:imageData,width:1536,height:1024},cookie,'POST',{Origin:'https://elsewhere.test'}),env)).status,403);
});

test('反推与三个生图任务独立限流，拒绝第二个反推，释放后可继续使用',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');
  const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);const cookie=await unlock(env);let release,calls=0;const hold=new Promise(resolve=>release=resolve);
  mockOpenAI(t,async url=>{calls++;await hold;return url.endsWith('/responses')?Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(factoryFixture.analysis)}]}]}):Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}]});});
  const body={requestId:crypto.randomUUID(),image:imageData,width:1536,height:1024};assert.equal((await handleApi(request('prompt-factory',body,cookie),env)).status,202);
  for(let i=0;i<3;i++)assert.equal((await handleApi(request('tasks',input(),cookie),env)).status,202);
  assert.equal((await handleApi(request('prompt-factory',{...body,requestId:crypto.randomUUID()},cookie),env)).status,429);
  assert.equal((await handleApi(request('tasks',input(),cookie),env)).status,429);
  release();await Promise.all(background);assert.equal(calls,4);
  assert.equal((await handleApi(request('prompt-factory',{...body,requestId:crypto.randomUUID()},cookie),env)).status,202);await Promise.all(background);assert.equal(calls,5);
});

test('拒绝非法原图，分析拒绝与截断结果保留失败状态且不自动重试',async t=>{
  const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);const cookie=await unlock(env);let calls=0,kind='refusal';
  mockOpenAI(t,()=>{calls++;return Response.json({status:kind==='incomplete'?'incomplete':'completed',output:[{type:'message',content:kind==='refusal'?[{type:'refusal',refusal:env.OPENAI_API_KEY}]:[{type:'output_text',text:'{"prompt":"错误结构"}'}]}],usage:{input_tokens:100,output_tokens:100}});});
  const body={requestId:crypto.randomUUID(),image:imageData,width:1536,height:1024};
  for(const image of ['http://localhost/private','data:image/svg+xml;base64,AAAA','data:image/png;base64,AAAA'])assert.equal((await handleApi(request('prompt-factory',{...body,image},cookie),env)).status,400);
  assert.equal(calls,0);
  for(const value of ['refusal','incomplete','malformed']){kind=value;const id=crypto.randomUUID();assert.equal((await handleApi(request('prompt-factory',{...body,requestId:id},cookie),env)).status,202);await Promise.all(background);const result=await(await handleApi(request('prompt-factory/'+id,null,cookie),env)).json();assert.equal(result.state,'failed');assert.equal(result.analysis,null);assert.equal(JSON.stringify(result).includes(env.OPENAI_API_KEY),false);assert.equal((await handleApi(request('prompt-factory',{...body,requestId:id},cookie),env)).status,200);}
  assert.equal(calls,3);assert.equal((await(await handleApi(request('budget',null,cookie),env)).json()).imageCount,0);
});

test('管理员按账户读取图片历史与私有原图，普通用户无法越权，删除原图后只保留记录',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),admin=await loginCode(env,env.ADMIN_INVITE_CODE),member=await unlock(env),other=await unlock(env);
  mockOpenAI(t,(url,options)=>Response.json({data:Array.from({length:JSON.parse(options.body).n},()=>({b64_json:fixture.toString('base64')}))}));
  const user=(await(await handleApi(request('session',null,member),env)).json()).user,otherUser=(await(await handleApi(request('session',null,other),env)).json()).user;
  const generated=await(await handleApi(request('images',input({count:4,prompt:'这个账户的完整提示词',model:'gpt-image-2.6-flare',complexity:'high'}),member),env)).json();
  const path='admin/accounts/'+user.id+'/history';
  assert.equal((await handleApi(request(path),env)).status,401);
  for(const cookie of [member,other])assert.equal((await handleApi(request(path,null,cookie),env)).status,403);
  let history=await(await handleApi(request(path,null,admin),env)).json();assert.equal(history.total,4);assert.equal(history.deletedCount,0);assert.equal(history.works.length,4);
  const row=history.works[0];assert.equal(row.prompt,'这个账户的完整提示词');assert.equal(row.model,'gpt-image-2.6-flare');assert.equal(row.fileBytes,fixture.length);assert.equal(row.batchCount,4);
  const imagePath=row.image.replace('/api/','');const image=await handleApi(request(imagePath,null,admin),env);assert.equal(image.status,200);assert.equal(image.headers.get('cache-control'),'private, no-store');assert.equal((await image.arrayBuffer()).byteLength,fixture.length);
  assert.equal((await handleApi(request(imagePath,null,member),env)).status,403);assert.equal((await handleApi(request(imagePath),env)).status,401);
  assert.equal((await handleApi(request(imagePath.replace(user.id,otherUser.id),null,admin),env)).status,404);
  assert.equal((await handleApi(request('assets/'+row.id,null,admin),env)).status,404);
  const forged=Buffer.from(JSON.stringify(['../'+user.id,row.id])).toString('base64url');assert.equal((await handleApi(request('admin/accounts/'+user.id+'/images/'+forged,null,admin),env)).status,404);
  await handleApi(request('works/'+generated.works[0].id,null,member,'DELETE'),env);
  history=await(await handleApi(request(path,null,admin),env)).json();assert.equal(history.total,4);assert.equal(history.deletedCount,1);
  const deleted=history.works.find(row=>row.id===generated.works[0].id);assert.equal(deleted.deleted,true);assert.equal(deleted.image,null);assert.equal(deleted.prompt,'这个账户的完整提示词');
  assert.equal((await handleApi(request('admin/accounts/'+user.id+'/images/'+deleted.key,null,admin),env)).status,404);
  assert.equal((await handleApi(request(path,{},admin,'DELETE'),env)).status,404);
  assert.equal((await handleApi(request('admin/accounts/'+user.id,{enabled:false,expectedStatusRevision:null},admin,'PATCH'),env)).status,200);
  assert.equal((await handleApi(request(path,null,admin),env)).status,200);
  assert.equal((await handleApi(request('admin/accounts/missing-account-0001/history',null,admin),env)).status,404);
});

test('生成历史合并旧空间和任务快照，分页无重复且不包含反推、参考图或敏感账户字段',async()=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),admin=await loginCode(env,env.ADMIN_INVITE_CODE),member=await unlock(env);
  const user=(await env.BUCKET.accounts.all()).find(user=>user.role==='member');await env.TEST_SQL.query('SELECT gs_claim_space($1,$2)',[user.id,'legacy-history-space']);
  for(let i=0;i<27;i++)await env.BUCKET.put(`works/${user.id}/history-image-${i}.json`,JSON.stringify({id:'history-image-'+i,timestamp:100+i,title:'画面 '+i,prompt:'完整描述 '+i,model:'gpt-image-2.6-sunburst',password:'不应出现在接口',image:'https://example.invalid/unsafe'}));
  await env.BUCKET.put(`jobs/${user.id}/overlap.json`,JSON.stringify({state:'done',result:{works:[{id:'history-image-1',timestamp:1,prompt:'旧快照'}]}}));
  await env.BUCKET.put('works/legacy-history-space/legacy-image-01.json',JSON.stringify({id:'legacy-image-01',timestamp:90,model:'gpt-image-1.5'}));
  await env.BUCKET.put(`history/${user.id}/deleted-old-01.json`,JSON.stringify({id:'deleted-old-01',model:null}));
  await env.BUCKET.put(`jobs/${user.id}/analysis.json`,JSON.stringify({kind:'analysis',state:'done',source:{image:'分析参考图'},result:{analysis:{prompt:'反推内容'}}}));
  const path='admin/accounts/'+user.id+'/history';const first=await(await handleApi(request(path,null,admin),env)).json();assert.equal(first.total,29);assert.equal(first.works.length,24);assert.ok(first.cursor);
  const second=await(await handleApi(request(path+'?cursor='+first.cursor,null,admin),env)).json();assert.equal(second.works.length,5);assert.equal(second.cursor,null);
  const rows=[...first.works,...second.works];assert.equal(new Set(rows.map(row=>row.key)).size,29);assert.equal(rows.find(row=>row.id==='history-image-1').prompt,'完整描述 1');assert.equal(rows.find(row=>row.id==='legacy-image-01').deleted,false);assert.equal(rows.find(row=>row.id==='deleted-old-01').deleted,true);
  for(const forbidden of ['password','salt','registrationInvite','不应出现在接口','example.invalid','分析参考图','反推内容'])assert.equal(JSON.stringify({first,second}).includes(forbidden),false);
  assert.equal((await handleApi(request(path+'?cursor=invalid',null,admin),env)).status,400);
  assert.equal((await(await handleApi(request('works',null,member),env)).json()).works.length,28);
  const worksPage=await(await handleApi(request('works?limit=1',null,member),env)).json();assert.equal(worksPage.works.length,1);assert.ok(worksPage.cursor);
  const worksNext=await(await handleApi(request('works?limit=1&cursor='+encodeURIComponent(worksPage.cursor),null,member),env)).json();assert.equal(worksNext.works.length,1);assert.notEqual(worksNext.works[0].id,worksPage.works[0].id);
});

test('旧反推记录读取时直接整理为分章节提示词，不重新调用模型或覆盖原记录',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');const {analysisPrompt}=await import('../public/prompt-format.mjs');
  const env=await environment(),cookie=await unlock(env),mock=mockOpenAI(t);const user=(await(await handleApi(request('session',null,cookie),env)).json()).user;
  const id=crypto.randomUUID(),analysis={...factoryFixture.analysis,prompt:'旧的单段摘要',setting:factoryFixture.analysis.setting+'\n\n| 位置 | 文案与表现 |\n| --- | --- |\n| 角落 | `雲`，保留原字形 |'};
  const key=`jobs/${user.id}/${id}.json`;await env.BUCKET.put(key,JSON.stringify({id,kind:'analysis',state:'done',model:'gpt-6-luna',effort:'max',source:factoryFixture.source,result:{analysis}}));
  const result=await(await handleApi(request('prompt-factory/'+id,null,cookie),env)).json();assert.equal(result.analysis.prompt,analysisPrompt(analysis));assert.match(result.analysis.prompt,/\*\*4—Setting｜场景元素与文案\*\*/);assert.equal(mock.mock.calls.length,0);assert.equal((await(await env.BUCKET.get(key)).json()).result.analysis.prompt,'旧的单段摘要');
});

test('长分章节提示词从生图请求到作品、分享与后台历史均完整保留',async t=>{
  const env=await environment({ADMIN_INVITE_CODE:'reserved-admin-code'}),admin=await loginCode(env,env.ADMIN_INVITE_CODE),member=await unlock(env);let captured;
  mockOpenAI(t,(_url,options)=>{captured=JSON.parse(options.body);return Response.json({data:[{b64_json:fixture.toString('base64')}]});});
  const prompt='**1—Subject｜主体与核心视觉元素**\n\n'+('保留皮肤纹理、单根发丝和服饰细节。\n'.repeat(180))+'\n**4—Setting｜场景元素与文案**\n\n| 位置 | 文案与表现 |\n| --- | --- |\n| 主标题 | 黄霄雲 |\n\n**约束与冲突优先级**\n\n- 逐字保留文案。';assert.ok(prompt.length>2000);
  const generated=await(await handleApi(request('images',input({prompt}),member),env)).json();assert.equal(captured.prompt,prompt);assert.equal(generated.works[0].prompt,prompt);
  const works=await(await handleApi(request('works',null,member),env)).json();assert.equal(works.works[0].prompt,prompt);
  const user=(await(await handleApi(request('session',null,member),env)).json()).user;const history=await(await handleApi(request('admin/accounts/'+user.id+'/history',null,admin),env)).json();assert.equal(history.works[0].prompt,prompt);
  const shared=await handleApi(request('works/'+generated.works[0].id+'/share',{},member),env);assert.equal(shared.status,200);const square=await(await handleApi(request('square',null,member),env)).json();assert.equal(square.posts[0].prompt,prompt);
});

test('Astra max 超过四分钟仍可恢复同一个后台反推，跨过函数时限后完成而不重复计费',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);
  const cookie=await unlock(env);await env.BUCKET.put('settings/prompt-factory.json',JSON.stringify({model:'gpt-6-astra',effort:'max',revision:'slow-analysis'}));
  const originalTimeout=AbortSignal.timeout.bind(AbortSignal);t.mock.method(AbortSignal,'timeout',duration=>{if(duration!==240000)return originalTimeout(duration);const controller=new AbortController();setTimeout(()=>controller.abort(new DOMException('连接超时','TimeoutError')),15);return controller.signal;});
  let advanced=false,created=0;
  mockOpenAI(t,async(url,options)=>{
    if(options.method==='DELETE')return Response.json({id:'resp_slow_analysis',deleted:true});
    if(url.endsWith('/responses')){created++;const body=JSON.parse(options.body);assert.equal(body.model,'gpt-6-astra');assert.equal(body.reasoning.effort,'max');if(body.background)return Response.json({id:'resp_slow_analysis',status:'queued'});return new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));}
    assert.ok(url.endsWith('/responses/resp_slow_analysis'));return Response.json(advanced?{id:'resp_slow_analysis',status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(factoryFixture.analysis)}]}],usage:{input_tokens:100,output_tokens:200}}:{id:'resp_slow_analysis',status:'in_progress'});
  });
  const id=crypto.randomUUID(),body={requestId:id,image:imageData,width:1536,height:1024};assert.equal((await handleApi(request('prompt-factory',body,cookie),env)).status,202);await Promise.all(background);
  const before=await(await handleApi(request('prompt-factory/'+id,null,cookie),env)).json();assert.ok(['queued','running'].includes(before.state),before.error||before.state);
  const later=Date.now()+7*60000;t.mock.method(Date,'now',()=>later);advanced=true;
  const listing=await(await handleApi(request('tasks',null,cookie),env)).json();assert.equal(listing.tasks.find(row=>row.id===id).state,'done');
  const result=await(await handleApi(request('prompt-factory/'+id,null,cookie),env)).json();assert.match(result.analysis.prompt,/1—Subject/);assert.equal(created,1);
  assert.equal((await handleApi(request('prompt-factory',body,cookie),env)).status,200);assert.equal(created,1);
});

test('后台查询网络错误和损坏响应只提示等待，恢复后取回同一任务并清理响应',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);const cookie=await unlock(env);
  let now=Date.now(),phase='network',created=0,deleted=0;t.mock.method(Date,'now',()=>now);
  mockOpenAI(t,async(url,options)=>{if(options.method==='DELETE'){deleted++;return Response.json({error:{}},{status:404});}if(url.endsWith('/responses')){created++;return Response.json({id:'resp_recover_network',status:'queued'});}if(phase==='network')throw new Error('测试连接中断');if(phase==='malformed')return new Response('not-json');return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(factoryFixture.analysis)}]}],usage:{input_tokens:100,output_tokens:200}});});
  const id=crypto.randomUUID(),body={requestId:id,image:imageData,width:1536,height:1024};await handleApi(request('prompt-factory',body,cookie),env);await Promise.all(background);
  for(const current of ['network','malformed']){phase=current;now+=11000;const response=await(await handleApi(request('prompt-factory/'+id,null,cookie),env)).json();assert.ok(['queued','running'].includes(response.state));assert.match(response.notice,/无需重新提交/);assert.equal(response.analysis,null);assert.equal(response.responseId,undefined);assert.equal(created,1);}
  phase='done';now+=11000;const finished=await(await handleApi(request('prompt-factory/'+id,null,cookie),env)).json();assert.equal(finished.state,'done');assert.equal(finished.cleanupPending,false);assert.equal(deleted,1);assert.equal(created,1);
});

test('可停止自己的后台反推，一小时后仍未完成时停止，释放名额且禁止跨账户停止',async t=>{
  const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);const cookie=await unlock(env),other=await unlock(env);let now=Date.now(),created=0,cancelled=0;t.mock.method(Date,'now',()=>now);
  mockOpenAI(t,async(url,options)=>{if(options.method==='DELETE')return Response.json({deleted:true});if(url.endsWith('/cancel')){cancelled++;return Response.json({status:'cancelled',usage:{input_tokens:10,output_tokens:20}});}if(url.endsWith('/responses'))return Response.json({id:'resp_stop_'+(++created),status:'queued'});return Response.json({status:'in_progress'});});
  const first=crypto.randomUUID(),input={requestId:first,image:imageData,width:1536,height:1024};await handleApi(request('prompt-factory',input,cookie),env);await Promise.all(background);
  assert.equal((await handleApi(request('prompt-factory/'+first+'/cancel',{},other),env)).status,404);assert.equal(cancelled,0);
  const stopped=await(await handleApi(request('prompt-factory/'+first+'/cancel',{},cookie),env)).json();assert.equal(stopped.state,'failed');assert.match(stopped.error,/已停止/);assert.equal(stopped.canCancel,false);assert.equal(cancelled,1);
  const second=crypto.randomUUID();assert.equal((await handleApi(request('prompt-factory',{...input,requestId:second},cookie),env)).status,202);await Promise.all(background);
  now+=61*60000;const listing=await(await handleApi(request('tasks',null,cookie),env)).json();assert.match(listing.tasks.find(row=>row.id===second).error,/一小时/);assert.equal(cancelled,2);assert.equal(created,2);
  assert.equal((await handleApi(request('prompt-factory',input,cookie),env)).status,200);assert.equal(created,2);
});

test('后台结果入库失败时保留上游响应，并发查询恢复后用量只记一次',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');const env=await environment(),background=[];env.waitUntil=promise=>background.push(promise);const cookie=await unlock(env),owner=(await(await handleApi(request('session',null,cookie),env)).json()).user.id;
  let now=Date.now(),deleted=0,created=0,failSave=true,failRelease=true;t.mock.method(Date,'now',()=>now);const put=env.BUCKET.put.bind(env.BUCKET);
  t.mock.method(env.BUCKET,'put',async(key,value,options)=>{if(failSave&&key.startsWith('jobs/')&&JSON.parse(value).state==='done'){failSave=false;throw new Error('测试存储故障');}return put(key,value,options);});
  const releaseLease=env.BUCKET.tasks.release;t.mock.method(env.BUCKET.tasks,'release',async(...args)=>{if(failRelease){failRelease=false;throw new Error('测试名额释放故障');}return releaseLease(...args);});
  mockOpenAI(t,async(url,options)=>{if(options.method==='DELETE'){deleted++;return Response.json({deleted:true});}if(url.endsWith('/responses')){created++;return Response.json({id:'resp_storage_recovery',status:'queued'});}return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(factoryFixture.analysis)}]}],usage:{input_tokens:100,output_tokens:200}});});
  const id=crypto.randomUUID();await handleApi(request('prompt-factory',{requestId:id,image:imageData,width:1536,height:1024},cookie),env);await Promise.all(background);now+=6000;
  const waiting=await(await handleApi(request('prompt-factory/'+id,null,cookie),env)).json();assert.ok(['queued','running'].includes(waiting.state));assert.equal(deleted,0);
  now+=11000;await Promise.all([handleApi(request('tasks',null,cookie),env),handleApi(request('prompt-factory/'+id,null,cookie),env)]);
  const finished=await(await handleApi(request('prompt-factory/'+id,null,cookie),env)).json();assert.equal(finished.state,'done');assert.equal(deleted,1);assert.equal(created,1);assert.equal((await env.BUCKET.list({prefix:`usage/${owner}/`})).objects.length,1);assert.equal((await env.TEST_SQL.query('SELECT * FROM task_slots WHERE account_id=$1',[owner])).length,0);
});

test('优化配置仅管理员可读写，默认独立且校验模型、强度和并发版本',async t=>{
  const env=await environment();mockOpenAI(t);const member=await unlock(env);
  for(const method of ['GET','PUT'])assert.equal((await handleApi(request('admin/prompt-optimizer',method==='PUT'?{}:null,member,method),env)).status,403);
  const login=await handleApi(request('auth/login',{username:'admin',password:env.ADMIN_INITIAL_PASSWORD}),env),admin=login.headers.get('set-cookie').split(';')[0];
  const initial=await(await handleApi(request('admin/prompt-optimizer',null,admin),env)).json();assert.equal(initial.model,'gpt-6.1-sol');assert.equal(initial.effort,'xhigh');assert.equal(initial.revision,null);
  const put=value=>handleApi(request('admin/prompt-optimizer',{...initial,...value},admin,'PUT'),env);
  assert.equal((await put({effort:'none'})).status,400);assert.equal((await put({model:'unlisted'})).status,400);
  const results=await Promise.all([put({model:'gpt-6-luna',effort:'max'}),put({model:'gpt-6-sol',effort:'high'})]);assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  assert.equal((await put({})).status,409);
  const saved=await(await handleApi(request('admin/prompt-optimizer',null,admin),env)).json();assert.notEqual(saved.revision,null);
  const factory=await(await handleApi(request('admin/prompt-factory',null,admin),env)).json();assert.equal(factory.model,'gpt-6-luna');assert.equal(factory.effort,'max');assert.equal(factory.revision,null);
});

test('优化真实协议使用服务器配置，保留完整原文及模式，拒绝覆盖与超限',async t=>{
  const env=await environment();let body;const full='# Subject\n\n- '+('主体，光线，材质。'.repeat(3500));
  mockOpenAI(t,(url,options)=>{assert.ok(url.endsWith('/responses'));body=JSON.parse(options.body);return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({candidate:full,changes:['保留结构。']})}]}],usage:{input_tokens:80,output_tokens:50}});});
  const cookie=await unlock(env),base={prompt:full,requirements:'',mode:'generate',outputFormat:'jpeg'};
  assert.equal((await handleApi(request('prompt-optimizer',base),env)).status,401);
  for(const patch of [{model:'gpt-6-luna'},{effort:'low'},{prompt:'  \n'},{prompt:'a'.repeat(32001)},{requirements:'a'.repeat(2001)},{mode:'unknown'},{outputFormat:'png'}])assert.equal((await handleApi(request('prompt-optimizer',{...base,...patch},cookie),env)).status,400);
  for(const mode of ['generate','edit'])for(const outputFormat of ['jpeg','gif']){
    const response=await handleApi(request('prompt-optimizer',{...base,mode,outputFormat},cookie),env);assert.equal(response.status,200);assert.equal((await response.json()).candidate,full);
    assert.equal(body.model,'gpt-6.1-sol');assert.equal(body.reasoning.effort,'xhigh');assert.equal(body.store,false);assert.equal(body.truncation,'disabled');assert.deepEqual(JSON.parse(body.input),{...base,mode,outputFormat});
  }
  assert.equal((await env.BUCKET.list({prefix:'usage/'})).objects.length,4);
});

test('优化锁限制并发，失败释放；不可用默认模型不降级',async t=>{
  const env=await environment();let release,submitted;const called=new Promise(resolve=>submitted=resolve);
  const mock=mockOpenAI(t,()=>{submitted();return new Promise(resolve=>release=resolve);});const cookie=await unlock(env),base={prompt:'粉色拱门建筑，午后阳光',mode:'generate',outputFormat:'jpeg'};
  const first=handleApi(request('prompt-optimizer',base,cookie),env);await called;
  assert.equal((await handleApi(request('prompt-optimizer',base,cookie),env)).status,429);
  release(Response.json({status:'incomplete',output:[]}));assert.equal((await first).status,502);
  mock.mock.mockImplementation(async()=>Response.json({data:[{id:'gpt-6-luna'}]}));
  const unavailable=await handleApi(request('prompt-optimizer',base,cookie),env);assert.equal(unavailable.status,503);assert.match((await unavailable.json()).error.message,/不会自动切换/);
});
