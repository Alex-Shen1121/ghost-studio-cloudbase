import test from 'node:test';
import assert from 'node:assert/strict';
import { createInviteAdmin } from '../public/admin.js';
import { createCommunity } from '../public/community.js';
import { createAccountAdmin } from '../public/account-admin.js';

const esc=value=>String(value??'').replaceAll('<','&lt;').replaceAll('>','&gt;');
test('后台额度标签留在后台，仅展示余额校准，公共额度页没有管理表单',()=>{
  let role='admin';
  const community=createCommunity({request:async()=>({}),esc,icon:()=>'',toast:()=>{},openDialog:()=>{},closeDialog:()=>{},rerender:()=>{},getUser:()=>({role}),getModels:()=>[],getWorks:()=>[]});
  const admin=createInviteAdmin({request:async()=>({}),esc,icon:()=>'',toast:()=>{},openDialog:()=>{},closeDialog:()=>{},rerender:()=>{},budgetHTML:community.budgetAdminHTML});
  const location=globalThis.location;globalThis.location={hash:''};
  try{admin.handleAction('invite-tab-budget',{dataset:{}});assert.equal(globalThis.location.hash,'admin-budget');}finally{if(location===undefined)delete globalThis.location;else globalThis.location=location;}
  admin.selectTab('budget');const html=admin.html();
  assert.match(html,/管理员 · 校准余额/);assert.match(html,/id="budget-form"/);assert.doesNotMatch(html,/estimate-table|budget-probe|href="#budget"/);
  assert.doesNotMatch(community.budgetHTML(),/id="budget-form"|管理员 · 校准余额/);
  role='member';assert.equal(community.budgetAdminHTML(),'');
});

test('账户表格显示模型与累计张数，启停请求不包含账户资料或邀请码',async()=>{
  const calls=[],messages=[];
  const accounts=[{id:'member-account-0001',username:'friend',displayName:'朋友',role:'member',disabled:false,statusRevision:null,imageCount:6,modelCounts:[{model:'gpt-image-2.6-sunburst',imageCount:4},{model:'gpt-image-1.5',imageCount:2}]},{id:'admin-account-0001',username:'admin',displayName:'管理员',role:'admin',disabled:false,statusRevision:null,imageCount:0,modelCounts:[]}];
  const admin=createAccountAdmin({request:async(path,options)=>{calls.push({path,options});return options?{account:{disabled:true,statusRevision:'updated'}}:{accounts};},esc,icon:()=>'',toast:message=>messages.push(message),rerender:()=>{},getUser:()=>({id:'admin-account-0001'})});
  await admin.ensureLoaded();let html=admin.html();
  assert.match(html,/<table/);assert.match(html,/gpt-image-2.6-sunburst/);assert.match(html,/gpt-image-1.5/);assert.match(html,/尚未生成图片/);assert.match(html,/当前账户/);assert.doesNotMatch(html,/data-action="[^"]*delete|邀请码关联/);
  await admin.handleAction('admin-account-toggle',{dataset:{id:'member-account-0001'}});
  assert.deepEqual(JSON.parse(calls[1].options.body),{enabled:false,expectedStatusRevision:null});assert.equal(calls[1].options.method,'PATCH');
  html=admin.html();assert.match(html,/已停用/);assert.match(html,/aria-label="启用账户 friend"/);assert.match(html,/累计生成 6 张/);assert.equal(messages.length,1);
  await admin.handleAction('admin-account-toggle',{dataset:{id:'admin-account-0001'}});assert.equal(calls.length,2);
});

test('账户加载失败显示可重试提示，恢复后展示真实零账户状态',async()=>{
  let fail=true;
  const admin=createAccountAdmin({request:async()=>{if(fail)throw new Error('账户读取失败');return {accounts:[]};},esc,icon:()=>'',toast:()=>{},rerender:()=>{},getUser:()=>null});
  await admin.ensureLoaded();assert.match(admin.html(),/账户读取失败/);assert.match(admin.html(),/admin-account-refresh/);
  fail=false;await admin.refresh();assert.match(admin.html(),/暂无账户/);assert.match(admin.html(),/累计生成 0 张/);assert.doesNotMatch(admin.html(),/账户读取失败/);
});

test('邀请码列表仅显示绑定关系，已用邀请码编辑时只允许修改备注',async()=>{
  let dialog='';
  const admin=createInviteAdmin({request:async()=>({revision:'one',invites:[{id:'invite-record-0001',code:'ONE-ACCOUNT',label:'朋友',enabled:true,boundAccounts:[{id:'friend-account-0001',username:'friend',displayName:'朋友'}]}]}),esc,icon:()=>'',toast:()=>{},openDialog:(title,body)=>dialog=body,closeDialog:()=>{},rerender:()=>{},budgetHTML:()=>''});
  await admin.refresh();const html=admin.html();
  assert.match(html,/绑定账户/);assert.match(html,/已使用/);assert.doesNotMatch(html,/累计生成|更改关联|关联邀请码|查看明细/);
  admin.handleAction('invite-edit',{dataset:{id:'invite-record-0001'}});assert.match(dialog,/name="code"[^>]*readonly/);assert.match(dialog,/备注仍可编辑/);
  const location=globalThis.location;globalThis.location={hash:''};
  try{admin.handleAction('invite-tab-accounts',{dataset:{}});assert.equal(globalThis.location.hash,'admin-accounts');}finally{if(location===undefined)delete globalThis.location;else globalThis.location=location;}
});

test('后台反推配置保存模型和独立思考强度，模型不支持的 none 不能留在表单中',async()=>{
  const {createFactoryAdmin}=await import('../public/factory-admin.mjs');const calls=[];
  const factory=createFactoryAdmin({request:async(path,options)=>{calls.push({path,options});return {model:options?'gpt-6-astra':'gpt-6-luna',effort:options?'high':'none',revision:options?'next':null,models:['gpt-6-luna','gpt-6-astra']};},esc,icon:()=>'',toast:()=>{},rerender:()=>{}});
  await factory.refresh();factory.input({name:'model',value:'gpt-6-astra'});assert.doesNotMatch(factory.html(),/value="none"/);factory.input({name:'effort',value:'high'});await factory.submit();
  assert.equal(calls[1].path,'admin/prompt-factory');assert.deepEqual(JSON.parse(calls[1].options.body),{model:'gpt-6-astra',effort:'high',revision:null});
});

test('账户历史支持翻页、大图前后切换、已删除记录与返回，旧账户请求不能覆盖新选择',async()=>{
  const {createAccountHistory}=await import('../public/account-history.js');let dialog,release,calls=[];
  const first={key:'first',title:'第一张',prompt:'<script>不能执行</script>',model:'gpt-image-2.6-flare',image:'/api/admin/image/first',timestamp:1000,fileBytes:2048,size:'1024x1024'},second={key:'second',title:'已删除图片',prompt:'完整描述',deleted:true,image:null};
  const viewer=createAccountHistory({request:async path=>{calls.push(path);if(path.includes('delayed'))return new Promise(resolve=>release=resolve);return {account:{id:'current',username:'current',displayName:'当前用户'},works:path.includes('cursor=')?[second]:[first],total:2,deletedCount:1,cursor:path.includes('cursor=')?null:'next'};},esc,icon:()=>'',toast:()=>{},rerender:()=>{},openDialog:(title,body)=>dialog=body,closeDialog:()=>{dialog='';}});
  await viewer.open({id:'current',username:'current'});assert.match(viewer.html(),/加载更多/);await viewer.handleAction('admin-account-history-more',{});assert.match(calls[1],/cursor=next/);assert.match(viewer.html(),/原图已删除/);
  await viewer.handleAction('admin-account-history-view',{dataset:{key:'first'}});assert.match(dialog,/gpt-image-2.6-flare/);assert.match(dialog,/&lt;script&gt;/);assert.doesNotMatch(dialog,/<script>/);
  await viewer.handleAction('admin-account-history-next',{});assert.match(dialog,/原图已删除/);assert.doesNotMatch(dialog,/<img/);
  const pending=viewer.open({id:'delayed',username:'旧用户'});await viewer.open({id:'current',username:'current'});release({account:{id:'delayed',displayName:'旧用户'},works:[second],total:1,cursor:null});await pending;assert.doesNotMatch(viewer.html(),/旧用户/);
  await viewer.handleAction('admin-account-history-back',{});assert.equal(viewer.active(),false);assert.equal(dialog,'');
});

test('账户表中的查看记录进入所选账户，历史加载错误可重试且不会修改账户状态',async()=>{
  let fail=true;const calls=[],user={id:'history-account-0001',username:'friend',displayName:'朋友',disabled:true,role:'member',imageCount:1,modelCounts:[]};
  const admin=createAccountAdmin({request:async(path,options)=>{calls.push({path,options});if(path.endsWith('/history')){if(fail)throw new Error('读取暂时失败');return {account:user,works:[],total:0,deletedCount:0,cursor:null};}return {accounts:[user]};},esc,icon:()=>'',toast:()=>{},rerender:()=>{},getUser:()=>null,openDialog:()=>{},closeDialog:()=>{}});
  await admin.ensureLoaded();assert.match(admin.html(),/查看记录/);await admin.handleAction('admin-account-history',{dataset:{id:user.id}});assert.match(admin.html(),/读取暂时失败/);fail=false;await admin.handleAction('admin-account-history-refresh',{});assert.match(admin.html(),/还没有图片生成记录/);assert.ok(calls.every(call=>!call.options));admin.reset();assert.doesNotMatch(admin.html(),/朋友的生成记录/);
});
