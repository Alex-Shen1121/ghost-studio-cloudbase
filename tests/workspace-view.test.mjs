import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import * as promptFormat from '../public/prompt-format.mjs';
import * as media from '../public/media-options.mjs';
import * as selection from '../public/work-selection.mjs';
import * as options from '../public/image-options.mjs';
import * as pricing from '../public/pricing.mjs';
import * as tasks from '../public/tasks.mjs';
import * as bulk from '../public/bulk-actions.mjs';
import { createPromptFactory } from '../public/prompt-factory.js';
import { changelogHTML } from '../public/changelog.mjs';

const source=(await readFile(new URL('../public/app.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'');
const models=['gpt-image-2.6-flare','gpt-image-1.5'].map(options.modelCapabilities);
const user={id:'view-test-user',displayName:'测试账户',role:'member'};
const works=Array.from({length:4},(_,i)=>({id:'work-000000000'+i,batchId:'batch-00000001',batchIndex:i,batchCount:4,title:'测试画面 '+i,prompt:'测试描述',image:'/sample.jpg',ratio:'3:2',quality:'快速',model:models[0].id,mime:'image/jpeg',fileBytes:100,live:true}));
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
async function until(check){for(let i=0;i<50;i++){if(check())return;await tick();}throw new Error('等待界面状态超时');}
function setup(t,{session,handler}={}){
  const dom=new JSDOM('<div id="app"></div><dialog id="modal"></dialog><div id="toast"></div>',{url:'https://workspace.test/#create',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
  const calls=[];
  Object.assign(w,promptFormat,media,selection,options,pricing,bulk,{createPromptFactory:config=>createPromptFactory({...config,document:w.document,navigator:w.navigator}),changelogHTML,structuredClone,AbortSignal,Response,ResizeObserver:class{observe(){}disconnect(){}},matchMedia:()=>({matches:true}),scrollTo:()=>{},enhanceSelects:()=>{},closeSelectMenu:()=>{},createTaskCenter:config=>tasks.createTaskCenter({...config,schedule:w.setTimeout.bind(w),cancel:w.clearTimeout.bind(w)}),activeTask:tasks.activeTask,taskLabel:tasks.taskLabel,createInviteAdmin:()=>({reset(){}}),createCommunity:()=>({budgetSummary:()=> '图片额度 · 待校准余额',estimateHint:()=>'',refreshBudget:async()=>{},reset(){}})});
  w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
  w.fetch=async(path,init)=>{calls.push({path,init});if(handler){const result=await handler(path,init);if(result)return result;}const routes={'/api/session':session?await session:{authenticated:true,user,role:'member'},'/api/config':{enabled:true,models,defaultModel:models[0].id},'/api/works':{works:structuredClone(works)},'/api/tasks':{tasks:[]}};return Response.json(routes[path]||{});};
  w.eval(source+'\nwindow.testApp={taskCenter,render,batchRail,generate,initialize,resetSession,getState:()=>({apiSettings,bootState,selectedId}),setWorks:value=>{state.works=value;},finish:()=>{taskCenter.stop();}};');
  t.after(()=>{w.testApp.finish();w.close();});
  return {w,calls,app:w.testApp};
}

test('刷新先显示启动状态，有效会话直接进入工作台，不挂载登录表单',async t=>{
  let release;const session=new Promise(resolve=>release=resolve),{w,app}=setup(t,{session});
  assert.match(w.document.body.textContent,/正在进入创作空间/);assert.equal(w.document.querySelector('#auth-form'),null);
  release({authenticated:true,user,role:'member'});await until(()=>w.document.querySelector('.workspace'));
  assert.equal(w.document.querySelector('#auth-form'),null);assert.equal(app.getState().apiSettings.authenticated,true);
  assert.equal(w.document.querySelectorAll('.batch-thumbnail').length,4);assert.ok(w.document.querySelector('[href="#changelog"]'));assert.doesNotMatch(w.document.body.textContent,/使用帮助|画面风格|作品仅自己可见，可主动分享至广场/);
  w.document.querySelectorAll('.batch-thumbnail')[3].click();assert.equal(app.getState().selectedId,works[3].id);
  app.setWorks([works[0]]);app.render();assert.equal(w.document.querySelector('.batch-rail'),null);
});

test('检查会话失败显示重连，只有确认未登录才显示登录页',async t=>{
  let fail=true;const {w,app}=setup(t,{handler:async path=>path==='/api/session'?(fail?Response.json({error:{message:'网络中断'}},{status:503}):Response.json({authenticated:false})):null});
  await until(()=>app.getState().bootState==='unavailable');assert.equal(w.document.querySelector('#auth-form'),null);assert.match(w.document.body.textContent,/重新连接/);
  fail=false;await app.initialize();assert.ok(w.document.querySelector('#auth-form'));
});

test('任务提交后可以继续提交，三任务上限禁用生成且保留提示词与模型切换',async t=>{
  const rows=[];const {w,calls}=setup(t,{handler:async(path,init)=>{if(path==='/api/tasks'&&init.method==='POST'){const input=JSON.parse(init.body),task={...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]};rows.unshift(task);return Response.json({task},{status:202});}if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});}});
  await until(()=>w.document.querySelector('.workspace'));await tick();
  for(let i=0;i<3;i++){await w.testApp.generate();}
  assert.equal(calls.filter(row=>row.path==='/api/tasks'&&row.init.method==='POST').length,3);assert.equal(w.document.querySelector('.generate-btn').disabled,true);assert.equal(w.document.querySelector('#prompt').disabled,false);assert.equal(w.document.querySelector('#image-model').disabled,false);
  w.document.querySelector('[data-action=tasks]').click();assert.equal(w.document.querySelectorAll('.task-row').length,3);
  assert.match(w.document.querySelector('.task-center-button').textContent,/3/);
});

test('作品多选只修改选中项，支持全选与部分失败保留选择',async t=>{
  const {w,calls}=setup(t,{handler:async(path,init)=>path.startsWith('/api/works/')&&init.method==='PATCH'?(path.endsWith('1')?Response.json({error:{message:'暂时失败'}},{status:503}):Response.json({work:{...works.find(work=>path.endsWith(work.id)),favorite:true}})):null});
  await until(()=>w.document.querySelector('.workspace'));w.location.hash='library';await until(()=>w.document.querySelector('.gallery-grid'));
  w.document.querySelector('[data-action=selection-mode]').click();const boxes=w.document.querySelectorAll('[data-select-work]');boxes[0].click();w.document.querySelectorAll('[data-select-work]')[1].click();
  assert.match(w.document.querySelector('.bulk-selection-count').textContent,/已选 2 张/);
  w.document.querySelector('[data-action=bulk-favorite]').click();await until(()=>calls.filter(row=>row.init.method==='PATCH').length===2);await until(()=>!w.document.querySelector('[data-action=selection-mode]').disabled);
  assert.match(w.document.querySelector('.bulk-selection-count').textContent,/已选 1 张/);assert.equal(w.document.querySelector('[data-select-work]:checked').dataset.selectWork,works[1].id);
  w.document.querySelector('[data-action=select-all]').click();assert.equal(w.document.querySelectorAll('[data-select-work]:checked').length,4);
});

test('第一张异步生成完成后自动显示结果，刷新作品列表不覆盖正在输入的提示词',async t=>{
  const rows=[];let generated=[];
  const {w}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/works')return Response.json({works:structuredClone(generated)});
    if(path==='/api/tasks'&&init.method==='POST'){const input=JSON.parse(init.body),task={...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]};rows.push(task);return Response.json({task},{status:202});}
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }});
  await until(()=>w.document.querySelector('.workspace'));await tick();await w.testApp.generate();await tick();
  const prompt=w.document.querySelector('#prompt');prompt.value='正在构思下一幅图片';prompt.dispatchEvent(new w.Event('input',{bubbles:true}));
  generated=works;rows[0]={...rows[0],state:'done',workIds:works.map(work=>work.id)};
  await w.testApp.taskCenter.refresh();
  assert.equal(w.document.querySelectorAll('.batch-thumbnail').length,4);assert.equal(w.testApp.getState().selectedId,works[0].id);assert.equal(w.document.querySelector('#prompt').value,'正在构思下一幅图片');
});

test('反推结果一键带入并生成，携带原图画幅与建议参数且不混入反推强度',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');
  const record={...factoryFixture,source:{...factoryFixture.source,width:800,height:1000},analysis:{...factoryFixture.analysis,recommendations:{quality:'high',complexity:'medium',resolution:'high'}}};
  const {w,calls}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/prompt-factory')return Response.json({config:{model:'gpt-6-luna',effort:'max'},tasks:[record]});
    if(path==='/api/prompt-factory/'+record.id)return Response.json(record);
    if(path==='/api/tasks'&&init.method==='POST'){const payload=JSON.parse(init.body);return Response.json({task:{id:payload.requestId,state:'running',kind:'image',workIds:[],count:1}},{status:202});}
  }});
  await until(()=>w.document.querySelector('.workspace'));w.location.hash='factory';await until(()=>w.document.querySelector('#factory-prompt'));
  assert.equal(w.document.querySelectorAll('.factory-analysis details').length,7);
  const text=w.document.querySelector('#factory-prompt');text.value='用户调整后的完整提示词\n\n'+record.analysis.prompt+'\n'+('保留发丝、皮肤和文案细节。'.repeat(200));const editedPrompt=text.value;assert.ok(editedPrompt.length>2000);text.dispatchEvent(new w.Event('input',{bubbles:true}));
  w.document.querySelector('[data-action=factory-generate]').click();await until(()=>calls.some(row=>row.path==='/api/tasks'&&row.init.method==='POST'));await until(()=>!w.document.querySelector('.generate-btn').textContent.includes('正在提交'));
  const payload=JSON.parse(calls.find(row=>row.path==='/api/tasks'&&row.init.method==='POST').init.body);
  assert.equal(w.location.hash,'#create');assert.equal(payload.prompt,editedPrompt);assert.equal(w.document.querySelector('#prompt').maxLength,32000);assert.equal(w.document.querySelector('#prompt').value,editedPrompt);assert.equal(payload.model,'gpt-image-2.6-flare');assert.equal(payload.ratio,'4:5');assert.equal(payload.size,'1600x2000');
  assert.equal(payload.complexity,'medium');assert.equal(payload.quality,'high');assert.equal(payload.count,1);assert.equal(payload.outputFormat,'jpeg');assert.equal(payload.images,undefined);
});

test('仅带入工作台不会自动扣费，可选择同时带入原图作为参考',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');const record=structuredClone(factoryFixture);
  const {w,calls}=setup(t,{handler:async path=>path==='/api/prompt-factory'?Response.json({config:{model:'gpt-6-luna',effort:'max'},tasks:[record]}):path==='/api/prompt-factory/'+record.id?Response.json(record):null});
  await until(()=>w.document.querySelector('.workspace'));w.location.hash='factory';await until(()=>w.document.querySelector('#factory-prompt'));
  w.document.querySelector('[data-factory-field=useReference]').click();w.document.querySelector('[data-action=factory-use]').click();await until(()=>w.document.querySelector('.workspace'));
  assert.equal(w.document.querySelector('#prompt').value,record.analysis.prompt);assert.equal(w.document.querySelectorAll('.reference-item').length,1);
  assert.equal(calls.filter(row=>row.path==='/api/tasks'&&row.init.method==='POST').length,0);
});
