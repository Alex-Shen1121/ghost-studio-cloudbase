import test from 'node:test';
import assert from 'node:assert/strict';
import { createInviteAdmin } from '../public/admin.js';
import { createCommunity } from '../public/community.js';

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
