import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleApi, capabilities, imagePayload } from '../server/api.mjs';

class MemoryBucket {
  constructor(){this.values=new Map();this.version=0;}
  async put(key,value,options={}){
    const previous=this.values.get(key);
    if(options.onlyIf?.etagDoesNotMatch==='*'&&previous)return null;
    if(options.onlyIf?.etagMatches&&previous?.etag!==options.onlyIf.etagMatches)return null;
    const record={data:typeof value==='string'?new TextEncoder().encode(value):new Uint8Array(value),etag:String(++this.version),httpMetadata:options.httpMetadata};
    this.values.set(key,record);return {etag:record.etag};
  }
  async get(key){const record=this.values.get(key);if(!record)return null;return {...record,body:new Response(record.data).body,json:async()=>JSON.parse(new TextDecoder().decode(record.data))};}
  async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])this.values.delete(key);}
  async list({prefix}){return {objects:[...this.values.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key})),truncated:false};}
}
const fixture=await readFile(new URL('../public/assets/architecture.jpg',import.meta.url));
const imageData='data:image/jpeg;base64,'+fixture.toString('base64');
const modelIds=['gpt-image-1-mini','gpt-image-1.5','gpt-image-2','gpt-image-2-2026-04-21','gpt-image-2.5-flare','gpt-image-2.5-flare-2026-09-08','gpt-image-2.5-sunburst','gpt-image-2.5-sunburst-2026-09-08','gpt-image-2.6-flare','gpt-image-2.6-sunburst','chatgpt-image-latest'];
function environment(){return {OPENAI_API_KEY:'test-only-'+crypto.randomUUID(),INVITE_CODE:'test-invite-only',SESSION_SECRET:'test-session-secret-never-used-in-production',BUCKET:new MemoryBucket()};}
function request(path,body,cookie,method=body?'POST':'GET',extra={}){return new Request('https://yingjian.test/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...extra},body:body?JSON.stringify(body):undefined});}
async function unlock(env,cookie){const response=await handleApi(request('unlock',{code:env.INVITE_CODE},cookie),env);assert.equal(response.status,200);return response.headers.get('set-cookie').split(';')[0];}
function input(extra={}){return {requestId:crypto.randomUUID(),mode:'generate',prompt:'一个白色陶瓷杯，简洁的摄影背景',model:'gpt-image-2.5-flare',ratio:'1:1',quality:'low',count:1,style:'摄影',...extra};}
function mockOpenAI(t,handler){return t.mock.method(globalThis,'fetch',async(url,options)=>{assert.ok(url.startsWith('https://api.openai.com/v1/'));if(url.endsWith('/models'))return Response.json({data:[...modelIds,'gpt-6-astra'].map(id=>({id}))});if(handler)return handler(url,options);return Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}],size:'1024x1024',usage:{total_tokens:100}});});}

test('未输入邀请码时，模型、生成和图片接口均拒绝访问',async t=>{
  const env=environment();const mock=mockOpenAI(t);
  for(const path of ['config','works','assets/abcdefghijklmnop'])assert.equal((await handleApi(request(path),env)).status,401);
  assert.equal((await handleApi(request('images',input()),env)).status,401);
  assert.equal(mock.mock.calls.length,0);
});

test('邀请码错误无会话，正确会话含安全属性，篡改和退出后均失效',async t=>{
  const env=environment();mockOpenAI(t);
  const wrong=await handleApi(request('unlock',{code:'wrong'}),env);assert.equal(wrong.status,401);assert.equal(wrong.headers.get('set-cookie'),null);
  const response=await handleApi(request('unlock',{code:env.INVITE_CODE}),env);
  const header=response.headers.get('set-cookie');assert.match(header,/HttpOnly/);assert.match(header,/Secure/);assert.match(header,/SameSite=Lax/);
  const cookie=header.split(';')[0];assert.equal((await handleApi(request('config',null,cookie),env)).status,200);
  assert.equal((await handleApi(request('config',null,cookie+'x'),env)).status,401);
  const logout=await handleApi(request('session',null,cookie,'DELETE'),env);
  assert.equal((await handleApi(request('config',null,logout.headers.get('set-cookie').split(';')[0]),env)).status,401);
  const otherCode={...env,INVITE_CODE:'changed-code'};assert.equal((await handleApi(request('config',null,cookie),otherCode)).status,401);
});

test('目录保留全部 GPT Image 与固定版本，服务端拒绝不兼容参数',async t=>{
  const env=environment();mockOpenAI(t);const cookie=await unlock(env);
  const data=await(await handleApi(request('config',null,cookie),env)).json();assert.deepEqual(new Set(data.models.map(m=>m.id)),new Set(modelIds));
  for(const id of modelIds){const model=capabilities(id);assert.equal(imagePayload(input({model:id}),model,'owner').model,id);}
  assert.throws(()=>imagePayload(input({ratio:'9:16'}),capabilities('gpt-image-1.5'),'owner'),/比例/);
  assert.throws(()=>imagePayload(input({quality:'max'}),capabilities('gpt-image-2'),'owner'),/画质/);
  assert.equal(imagePayload(input({ratio:'9:16',quality:'max'}),capabilities('gpt-image-2.6-flare'),'owner').size,'1008x1792');
  assert.equal((await handleApi(request('images',input({model:'gpt-6-astra'}),cookie),env)).status,400);
});

test('多个邀请码支持逗号与换行，忽略空项及重复项，拒绝未配置的码', async () => {
  const env = { ...environment(), INVITE_CODE: ' first-code , second-code\nthird-code\r\nfourth-code，fifth-code,first-code, \n ' };
  for (const code of ['first-code', 'second-code', ' third-code ', 'fourth-code', 'fifth-code']) {
    const response = await handleApi(request('unlock', { code }), env);
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await handleApi(request('session', null, cookie), env)).json()).authenticated, true);
  }
  assert.equal((await handleApi(request('unlock', { code: 'first-code,second-code' }), env)).status, 401);
  assert.equal((await handleApi(request('unlock', { code: 'unknown-code' }), env)).status, 401);
  assert.equal((await handleApi(request('unlock', { code: 'first-code' }), { ...env, INVITE_CODE: ', ，\n ' })).status, 503);
  assert.equal((await handleApi(request('unlock', { code: 'first-code' }), { ...env, INVITE_CODE: 'a'.repeat(129) })).status, 503);
});

test('新增和调整邀请码顺序保留旧会话，删除只撤销对应码的会话', async () => {
  const single = environment();
  const original = await unlock(single);
  const multi = { ...single, INVITE_CODE: `${single.INVITE_CODE},second-code` };
  const response = await handleApi(request('unlock', { code: 'second-code' }), multi);
  const second = response.headers.get('set-cookie').split(';')[0];
  const reordered = { ...single, INVITE_CODE: `third-code\n second-code，${single.INVITE_CODE}` };
  for (const cookie of [original, second]) assert.equal((await (await handleApi(request('session', null, cookie), reordered)).json()).authenticated, true);
  const removed = { ...single, INVITE_CODE: 'second-code,third-code' };
  assert.equal((await (await handleApi(request('session', null, original), removed)).json()).authenticated, false);
  assert.equal((await handleApi(request('works', null, original), removed)).status, 401);
  assert.equal((await (await handleApi(request('session', null, second), removed)).json()).authenticated, true);
  assert.equal((await handleApi(request('unlock', { code: single.INVITE_CODE }), removed)).status, 401);
  const restored = await handleApi(request('unlock', { code: 'third-code' }, original), removed);
  const restoredCookie = restored.headers.get('set-cookie').split(';')[0];
  assert.equal(restoredCookie.split('.')[0], original.split('.')[0]);
  const loggedOut = await handleApi(request('session', null, restoredCookie, 'DELETE'), removed);
  const expired = loggedOut.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await handleApi(request('session', null, expired), removed)).json()).authenticated, false);
});

test('生成结果持久保存、可收藏与读取，并隔离不同浏览器空间',async t=>{
  const env=environment();mockOpenAI(t);const cookie=await unlock(env);const other=await unlock(env);
  const response=await handleApi(request('images',input(),cookie),env);assert.equal(response.status,200);
  const data=await response.json();const id=data.works[0].id;assert.equal(data.works[0].live,true);
  assert.equal((await(await handleApi(request('works',null,cookie),env)).json()).works.length,1);
  assert.equal((await(await handleApi(request('works',null,other),env)).json()).works.length,0);
  const file=await handleApi(request('assets/'+id,null,cookie),env);assert.equal(file.status,200);assert.equal(file.headers.get('content-type'),'image/jpeg');
  assert.equal((await handleApi(request('assets/'+id,null,other),env)).status,404);
  assert.equal((await handleApi(request('works/'+id,{favorite:true},other,'PATCH'),env)).status,404);
  const favorite=await(await handleApi(request('works/'+id,{favorite:true},cookie,'PATCH'),env)).json();assert.equal(favorite.work.favorite,true);
});

test('图片编辑使用指定模型与参考图，非法图片不会被转发',async t=>{
  const env=environment();let captured;
  mockOpenAI(t,(url,options)=>{captured={url,body:JSON.parse(options.body)};return Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}]});});
  const cookie=await unlock(env);
  const response=await handleApi(request('images',input({mode:'edit',model:'gpt-image-2.6-sunburst',image:imageData}),cookie),env);assert.equal(response.status,200);
  assert.ok(captured.url.endsWith('/images/edits'));assert.equal(captured.body.model,'gpt-image-2.6-sunburst');assert.equal(captured.body.images[0].image_url,imageData);
  assert.equal((await handleApi(request('images',input({mode:'edit',image:'http://127.0.0.1/private'}),cookie),env)).status,400);
});

test('重复提交不会重复调用付费接口，原始上游报错不会泄漏密钥',async t=>{
  const env=environment();let calls=0;
  mockOpenAI(t,()=>{calls++;return Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}]});});
  const cookie=await unlock(env),body=input();
  assert.equal((await handleApi(request('images',body,cookie),env)).status,200);
  assert.equal((await handleApi(request('images',body,cookie),env)).status,200);assert.equal(calls,1);
  t.mock.restoreAll();
  mockOpenAI(t,()=>Response.json({error:{code:'invalid_api_key',message:env.OPENAI_API_KEY}},{status:401}));
  const failure=await handleApi(request('images',input(),cookie),env);assert.equal(failure.status,502);assert.equal((await failure.text()).includes(env.OPENAI_API_KEY),false);
});

test('相同空间的并发生成互斥，跨来源写请求被拒绝',async t=>{
  const env=environment();let release,start;const entered=new Promise(r=>start=r);
  mockOpenAI(t,()=>{start();return new Promise(r=>release=()=>r(Response.json({data:[{['b64'+'_json']:fixture.toString('base64')}]})));});
  const cookie=await unlock(env);
  const first=handleApi(request('images',input(),cookie),env);await entered;
  assert.equal((await handleApi(request('images',input(),cookie),env)).status,409);
  release();assert.equal((await first).status,200);
  assert.equal((await handleApi(request('images',input(),cookie,'POST',{Origin:'https://elsewhere.test'}),env)).status,403);
});

async function loginCode(env,code,cookie){const response=await handleApi(request('unlock',{code},cookie),env);assert.equal(response.status,200);return response.headers.get('set-cookie').split(';')[0];}

test('管理员权限由服务端识别，普通访客无法读取或修改后台配置',async t=>{
  const env=environment(),legacy=await unlock(env);env.ADMIN_INVITE_CODE='test-only-admin.';mockOpenAI(t);
  const member=await loginCode(env,env.INVITE_CODE),admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  assert.equal((await(await handleApi(request('session',null,legacy),env)).json()).role,'member');
  assert.equal((await(await handleApi(request('session',null,admin),env)).json()).role,'admin');
  assert.equal((await handleApi(request('unlock',{code:'test-only-admin'}),env)).status,401);
  for(const path of ['admin/invites','admin/provider']){
    assert.equal((await handleApi(request(path),env)).status,401);
    assert.equal((await handleApi(request(path,null,member),env)).status,403);
    assert.equal((await handleApi(request(path,{role:'admin'},member,'POST'),env)).status,403);
  }
  const listed=await(await handleApi(request('admin/invites',null,admin),env)).json();
  assert.equal(listed.invites.length,1);assert.equal(listed.invites[0].code,env.INVITE_CODE);assert.equal(JSON.stringify(listed).includes(env.ADMIN_INVITE_CODE),false);
  assert.equal((await handleApi(request('admin/invites',{revision:listed.revision,codes:env.ADMIN_INVITE_CODE},admin),env)).status,400);
  assert.equal((await handleApi(request('admin/provider',{key:'unused'},member,'PUT'),env)).status,403);
  assert.equal((await handleApi(request('admin/invites',null,admin),{...env,ADMIN_INVITE_CODE:'changed-admin.'})).status,401);
});

test('后台批量生成持久保存，停用、修改与删除即时撤销对应会话',async()=>{
  const env={...environment(),ADMIN_INVITE_CODE:'test-admin.'};const admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  const get=async()=> (await handleApi(request('admin/invites',null,admin),env)).json();
  const initial=await get();
  const made=await(await handleApi(request('admin/invites',{revision:initial.revision,count:3,label:'朋友'},admin),env)).json();
  const records=made.invites.filter(row=>made.createdIds.includes(row.id));assert.equal(records.length,3);assert.equal(new Set(records.map(row=>row.code)).size,3);
  for(const row of records)assert.match(row.code,/^YJ-[A-F0-9]{20}$/);
  assert.equal((await(await handleApi(request('admin/invites',null,admin),{...env,INVITE_CODE:'unused-new-seed'})).json()).invites.length,4);
  const member=await loginCode(env,records[0].code),other=await loginCode(env,records[1].code);
  let response=await handleApi(request('admin/invites/'+records[0].id,{revision:made.revision,enabled:false},admin,'PATCH'),env);assert.equal(response.status,200);
  assert.equal((await handleApi(request('works',null,member),env)).status,401);assert.equal((await handleApi(request('works',null,other),env)).status,200);
  let data=await response.json();response=await handleApi(request('admin/invites/'+records[0].id,{revision:data.revision,enabled:true,code:'changed-member-code'},admin,'PATCH'),env);assert.equal(response.status,200);
  assert.equal((await handleApi(request('unlock',{code:records[0].code}),env)).status,401);
  const changed=await loginCode(env,'changed-member-code',member);assert.equal(changed.split('.')[0],member.split('.')[0]);
  data=await response.json();response=await handleApi(request('admin/invites/'+records[0].id,{revision:data.revision},admin,'DELETE'),env);assert.equal(response.status,200);
  assert.equal((await handleApi(request('works',null,changed),env)).status,401);assert.equal((await get()).invites.length,3);
});

test('后台并发修改使用版本保护，不会覆盖另一个管理员的更新',async()=>{
  const env={...environment(),ADMIN_INVITE_CODE:'test-admin.'};const admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  const before=await(await handleApi(request('admin/invites',null,admin),env)).json();
  const results=await Promise.all(['first-new-code','second-new-code'].map(code=>handleApi(request('admin/invites',{revision:before.revision,codes:code},admin),env)));
  assert.deepEqual(results.map(response=>response.status).sort(),[200,409]);
  const after=await(await handleApi(request('admin/invites',null,admin),env)).json();assert.equal(after.invites.length,2);
});

test('API Key 验证后加密保存，不向浏览器返回明文，并立即用于模型请求',async t=>{
  const env={...environment(),ADMIN_INVITE_CODE:'test-admin.'};const admin=await loginCode(env,env.ADMIN_INVITE_CODE),member=await unlock(env);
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
  const env={...environment(),ADMIN_INVITE_CODE:'test-admin.'};const admin=await loginCode(env,env.ADMIN_INVITE_CODE);
  t.mock.method(globalThis,'fetch',async()=>Response.json({error:{code:'invalid_api_key',message:'测试中的无效密钥'}},{status:401}));
  const response=await handleApi(request('admin/provider',{revision:null,key:'sk-'+('invalid-test-key-'.repeat(4))},admin,'PUT'),env);
  assert.equal(response.status,400);assert.equal(await env.BUCKET.get('settings/openai.json'),null);
});
