import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import * as promptFormat from '../public/prompt-format.mjs';
import * as media from '../public/media-options.mjs';
import * as selection from '../public/work-selection.mjs';
import * as options from '../public/image-options.mjs';
import * as imageDimensions from '../public/image-dimensions.mjs';
import * as pricing from '../public/pricing.mjs';
import * as tasks from '../public/tasks.mjs';
import * as bulk from '../public/bulk-actions.mjs';
import { createPromptOptimizer } from '../public/prompt-optimizer.mjs';
import { createPromptFactory } from '../public/prompt-factory.js';
import { changelogHTML } from '../public/changelog.mjs';

const source=(await readFile(new URL('../public/app.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'');
const models=['gpt-image-2.6-flare','gpt-image-1.5'].map(options.modelCapabilities);
const user={id:'view-test-user',displayName:'测试账户',role:'member'};
const works=Array.from({length:4},(_,i)=>({id:'work-000000000'+i,batchId:'batch-00000001',batchIndex:i,batchCount:4,title:'测试画面 '+i,prompt:'测试描述',image:'/sample.jpg',ratio:'3:2',quality:'快速',model:models[0].id,mime:'image/jpeg',fileBytes:100,live:true}));
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
async function until(check){for(let i=0;i<50;i++){if(check())return;await tick();}throw new Error('等待界面状态超时');}
function setup(t,{session,handler,imageSizes}={}){
  const dom=new JSDOM('<div id="app"></div><dialog id="modal"></dialog><div id="toast"></div>',{url:'https://workspace.test/#create',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
  const calls=[];
  const pendingImages=[];
  if(imageSizes){
    w.URL.createObjectURL=file=>'blob:'+file.name;w.URL.revokeObjectURL=()=>{};
    w.Image=class{
      set src(url){const size=imageSizes[url]||imageSizes[url.replace(/^blob:/,'')];assert.ok(size,'测试图片需要真实尺寸夹具');this.naturalWidth=size.width;this.naturalHeight=size.height;if(size.defer)pendingImages.push(this);else queueMicrotask(()=>this.onload());}
    };
  }
  Object.assign(w,{createPromptOptimizer:config=>createPromptOptimizer({...config,document:w.document})},promptFormat,media,selection,options,imageDimensions,pricing,bulk,{createPromptFactory:config=>createPromptFactory({...config,document:w.document,navigator:w.navigator}),changelogHTML,structuredClone,AbortSignal,Response,ResizeObserver:class{observe(){}disconnect(){}},matchMedia:()=>({matches:true}),scrollTo:()=>{},enhanceSelects:()=>{},closeSelectMenu:()=>{},createTaskCenter:config=>tasks.createTaskCenter({...config,schedule:w.setTimeout.bind(w),cancel:w.clearTimeout.bind(w)}),activeTask:tasks.activeTask,taskLabel:tasks.taskLabel,createInviteAdmin:()=>({reset(){}}),createCommunity:()=>({budgetSummary:()=> '图片额度 · 待校准余额',estimateHint:()=>'',refreshBudget:async()=>{},reset(){}})});
  w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
  w.fetch=async(path,init)=>{calls.push({path,init});if(handler){const result=await handler(path,init);if(result)return result;}const routes={'/api/session':session?await session:{authenticated:true,user,role:'member'},'/api/config':{enabled:true,models,defaultModel:models[0].id},'/api/works':{works:structuredClone(works)},'/api/tasks':{tasks:[]}};return Response.json(routes[path]||{});};
  w.eval(source+'\nwindow.testApp={taskCenter,render,batchRail,generate,initialize,resetSession,getState:()=>({apiSettings,bootState,selectedId,prompt,ratio,quality,complexity,count,selectedModel,outputFormat,frameCount,frameDurationMs,references,drawing}),setWorks:value=>{state.works=value;},finish:()=>{taskCenter.stop();}};');
  t.after(()=>{w.testApp.finish();w.close();});
  return {w,calls,app:w.testApp,pendingImages};
}

async function uploadReference(w,name){
  const input=w.document.querySelector('#upload');Object.defineProperty(input,'files',{configurable:true,value:[new w.File(['image'],name,{type:'image/png'})]});
  input.dispatchEvent(new w.Event('change',{bubbles:true}));await until(()=>!w.document.querySelector('.upload-control').disabled);
}
function editPixels(w,axis,value){const field=w.document.querySelector(`[data-dimension=${axis}]`);field.value=String(value);field.dispatchEvent(new w.Event('input',{bubbles:true}));field.dispatchEvent(new w.Event('change',{bubbles:true}));}

test('首张参考图自动填写原始尺寸，锁定后宽高联动，解除锁定可独立修改',async t=>{
  const {w,calls}=setup(t,{imageSizes:{'原图.png':{width:1600,height:1200}}});
  await until(()=>w.document.querySelector('.workspace'));await uploadReference(w,'原图.png');
  assert.equal(w.document.querySelector('#width-main').value,'1600');assert.equal(w.document.querySelector('#height-main').value,'1200');
  assert.equal(w.document.querySelector('[data-dimension-lock]').checked,true);assert.match(w.document.querySelector('[data-dimension-note]').textContent,/1600 × 1200/);
  const width=w.document.querySelector('#width-main');width.stepUp();width.dispatchEvent(new w.Event('input',{bubbles:true}));width.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(width.value,'1664');assert.equal(w.document.querySelector('#height-main').value,'1248');
  editPixels(w,'width',3200);assert.equal(w.document.querySelector('#height-main').value,'2400');
  editPixels(w,'height',1440);assert.equal(w.document.querySelector('#width-main').value,'1920');
  w.document.querySelector('[data-dimension-lock]').click();editPixels(w,'height',1600);assert.equal(w.document.querySelector('#width-main').value,'1920');
  assert.equal(w.document.querySelectorAll('[data-option=ratio][aria-pressed=true]').length,0);
  w.document.querySelector('[data-action=reference-size]').click();assert.equal(w.document.querySelector('#width-main').value,'1600');assert.equal(w.document.querySelector('#height-main').value,'1200');
  assert.equal(calls.filter(row=>row.init.method==='POST').length,0);
});

test('切换或移除主图重新填写尺寸，增加与移除其他参考图保留手动尺寸',async t=>{
  const {w}=setup(t,{imageSizes:{'横图.png':{width:1600,height:1200},'竖图.png':{width:960,height:1600},'方图.png':{width:1024,height:1024}}});
  await until(()=>w.document.querySelector('.workspace'));await uploadReference(w,'横图.png');editPixels(w,'width',2880);
  await uploadReference(w,'竖图.png');await uploadReference(w,'方图.png');assert.equal(w.document.querySelector('#width-main').value,'2880');assert.equal(w.document.querySelector('#height-main').value,'2160');
  w.document.querySelectorAll('[data-action=reference-primary]')[1].click();assert.equal(w.document.querySelector('#width-main').value,'960');assert.equal(w.document.querySelector('#height-main').value,'1600');
  w.document.querySelectorAll('[data-action=remove-upload]')[1].click();assert.equal(w.document.querySelector('#height-main').value,'1600');
  w.document.querySelector('[data-action=remove-upload]').click();assert.equal(w.document.querySelector('#width-main').value,'1024');assert.equal(w.document.querySelector('#height-main').value,'1024');
});

test('自定义像素可以锁定预设比例，模型与 GIF 切换保留合法尺寸',async t=>{
  const {w}=setup(t,{imageSizes:{'原图.png':{width:1600,height:1200}}});
  await until(()=>w.document.querySelector('.workspace'));await uploadReference(w,'原图.png');
  w.document.querySelector('[data-option=ratio][data-value="16:9"]').click();editPixels(w,'width',2560);
  assert.equal(w.document.querySelector('#height-main').value,'1440');assert.equal(w.document.querySelector('[data-option=ratio][data-value="16:9"]').getAttribute('aria-pressed'),'true');
  w.document.querySelector('[data-action=reference-size]').click();
  let model=w.document.querySelector('#image-model');model.value='gpt-image-1.5';model.dispatchEvent(new w.Event('change',{bubbles:true}));assert.equal(w.document.querySelector('[data-dimension]'),null);assert.equal(w.document.querySelector('.generate-btn').disabled,false);
  model=w.document.querySelector('#image-model');model.value='gpt-image-2.6-flare';model.dispatchEvent(new w.Event('change',{bubbles:true}));assert.equal(w.document.querySelector('#width-main').value,'1600');assert.equal(w.document.querySelector('#height-main').value,'1200');
  w.document.querySelector('[data-option=outputFormat][data-value=gif]').click();assert.equal(w.document.querySelector('[data-dimension]'),null);assert.match(w.document.querySelector('[data-size-summary]').textContent,/自动尺寸/);
  w.document.querySelector('[data-option=outputFormat][data-value=jpeg]').click();assert.equal(w.document.querySelector('#width-main').value,'1600');assert.equal(w.document.querySelector('#height-main').value,'1200');
});

test('旧作品缺少尺寸时读取原图，迟到的读取不能覆盖已手动修改的宽高',async t=>{
  const {w,pendingImages}=setup(t,{imageSizes:{'/sample.jpg':{width:1600,height:1200,defer:true}}});
  await until(()=>w.document.querySelector('.workspace'));w.location.hash='edit';await until(()=>pendingImages.length===1);
  assert.equal(w.document.querySelector('.generate-btn').disabled,true);
  w.document.querySelector('[data-option=ratio][data-value="16:9"]').click();
  const resolution=w.document.querySelector('[data-option=resolution]');resolution.value='custom';resolution.dispatchEvent(new w.Event('change',{bubbles:true}));editPixels(w,'width',2560);
  pendingImages[0].onload();await tick();assert.equal(w.document.querySelector('#width-main').value,'2560');assert.equal(w.document.querySelector('#height-main').value,'1440');
});

test('旧作品读取原图后自动填入尺寸，读取完成前不会用默认尺寸提交',async t=>{
  const {w,calls,app,pendingImages}=setup(t,{imageSizes:{'/sample.jpg':{width:1600,height:1200,defer:true}}});
  await until(()=>w.document.querySelector('.workspace'));w.location.hash='edit';await until(()=>pendingImages.length===1);
  assert.equal(w.document.querySelector('.generate-btn').disabled,true);await app.generate();assert.equal(calls.filter(row=>row.init.method==='POST').length,0);
  pendingImages[0].onload();await until(()=>w.document.querySelector('#width-main'));
  assert.equal(w.document.querySelector('#width-main').value,'1600');assert.equal(w.document.querySelector('#height-main').value,'1200');assert.equal(w.document.querySelector('.generate-btn').disabled,false);
});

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
  for(const state of ['queued','running','saving']){
    rows[0].state=state;await w.testApp.taskCenter.refresh();
    assert.equal(w.document.querySelector('.preview-stage').getAttribute('aria-busy'),'true');
    assert.match(w.document.querySelector('.preview-stage [role=status]').textContent,/正在生成中，请稍候/);
  }
  w.testApp.render();assert.match(w.document.querySelector('.preview-stage [role=status]').textContent,/正在生成中，请稍候/);
  const prompt=w.document.querySelector('#prompt');prompt.value='正在构思下一幅图片';prompt.dispatchEvent(new w.Event('input',{bubbles:true}));
  generated=works;rows[0]={...rows[0],state:'done',workIds:works.map(work=>work.id)};
  await w.testApp.taskCenter.refresh();
  assert.equal(w.document.querySelector('.preview-stage').getAttribute('aria-busy'),'false');
  assert.equal(w.document.querySelector('.preview-stage .loading-overlay'),null);
  assert.equal(w.document.querySelectorAll('.batch-thumbnail').length,4);assert.equal(w.testApp.getState().selectedId,works[0].id);assert.equal(w.document.querySelector('#prompt').value,'正在构思下一幅图片');
});

test('提交请求等待期间立即显示生成提示，拒绝提交后退出等待并保留错误',async t=>{
  let release;
  const {w,app}=setup(t,{handler:async(path,init)=>path==='/api/tasks'&&init.method==='POST'?new Promise(resolve=>release=resolve):null});
  await until(()=>w.document.querySelector('.workspace'));await tick();
  const pending=app.generate();
  assert.match(w.document.querySelector('.preview-stage [role=status]').textContent,/正在生成中，请稍候/);
  release(Response.json({error:{code:'provider_error',message:'图片服务暂时不可用'}},{status:503}));await pending;
  assert.equal(w.document.querySelector('.preview-stage .loading-overlay'),null);
  assert.equal(w.document.querySelector('.preview-stage').getAttribute('aria-busy'),'false');
  assert.match(w.document.querySelector('#prompt-error').textContent,/图片服务暂时不可用/);
  assert.equal(w.document.querySelector('.generate-btn').disabled,false);
});

test('预览跟随最新生图任务，其他任务完成不清除等待，失败显示原因且可再次生成',async t=>{
  const rows=[];
  const {w,app}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/tasks'&&init.method==='POST'){const input=JSON.parse(init.body),task={...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]};rows.push(task);return Response.json({task},{status:202});}
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }});
  await until(()=>w.document.querySelector('.workspace'));await tick();await app.generate();await tick();await app.generate();await tick();
  rows[0]={...rows[0],state:'done',workIds:[works[0].id]};await app.taskCenter.refresh();
  assert.match(w.document.querySelector('.preview-stage [role=status]').textContent,/正在生成中，请稍候/);
  rows[1]={...rows[1],state:'failed',error:'服务返回 <失败>，请重试'};await app.taskCenter.refresh();
  assert.equal(w.document.querySelector('.preview-stage .loading-overlay'),null);
  assert.equal(w.document.querySelector('.preview-stage').getAttribute('aria-busy'),'false');
  assert.equal(w.document.querySelector('#preview-error').textContent,'生成失败：服务返回 <失败>，请重试');
  assert.equal(w.document.querySelector('#preview-error').children.length,0);
  await app.generate();
  assert.equal(w.document.querySelector('#preview-error').textContent,'');
  assert.match(w.document.querySelector('.preview-stage [role=status]').textContent,/正在生成中，请稍候/);
});

test('重新打开页面恢复生图等待，反推任务不会占用图片预览',async t=>{
  const rows=[{id:'analysis-task',kind:'analysis',state:'running',started:Date.now(),workIds:[]},{id:'restored-image-task',kind:'image',state:'saving',started:Date.now(),workIds:[]}];
  const {w,app}=setup(t,{handler:async path=>path==='/api/tasks'?Response.json({tasks:structuredClone(rows)}):null});
  await until(()=>w.document.querySelector('.preview-stage .loading-overlay'));
  rows[1]={...rows[1],state:'done',workIds:[works[2].id]};await app.taskCenter.refresh();
  assert.equal(app.getState().selectedId,works[2].id);
  assert.equal(w.document.querySelector('.preview-stage .loading-overlay'),null);
  app.render();assert.equal(w.document.querySelector('.preview-stage .loading-overlay'),null);
  assert.equal(app.taskCenter.snapshot().analysisActiveCount,1);
});

test('最新任务完成时展示其结果，即使较早提交的任务仍在生成',async t=>{
  const rows=[];
  const {w,app}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/tasks'&&init.method==='POST'){const input=JSON.parse(init.body),task={...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]};rows.push(task);return Response.json({task},{status:202});}
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }});
  await until(()=>w.document.querySelector('.workspace'));await tick();await app.generate();await tick();await app.generate();await tick();
  rows[1]={...rows[1],state:'done',workIds:[works[2].id]};await app.taskCenter.refresh();
  assert.equal(app.getState().selectedId,works[2].id);
  assert.equal(w.document.querySelector('.preview-stage .loading-overlay'),null);
  assert.equal(app.taskCenter.snapshot().activeCount,1);
});

for(const position of [0,1])test(`反推结果${position===0?'顶部':'底部'}入口只带入，编辑后手动生成使用当前提示词与建议参数`,async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');
  const record={...factoryFixture,source:{...factoryFixture.source,width:800,height:1000},analysis:{...factoryFixture.analysis,recommendations:{quality:'high',complexity:'medium',resolution:'high'}}};
  const {w,calls}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/prompt-factory')return Response.json({config:{model:'gpt-6-luna',effort:'max'},tasks:[record]});
    if(path==='/api/prompt-factory/'+record.id)return Response.json(record);
    if(path==='/api/tasks'&&init.method==='POST'){const payload=JSON.parse(init.body);return Response.json({task:{id:payload.requestId,state:'running',kind:'image',workIds:[],count:1}},{status:202});}
  }});
  await until(()=>w.document.querySelector('.workspace'));w.location.hash='factory';await until(()=>w.document.querySelector('#factory-prompt'));
  assert.equal(w.document.querySelector('.factory-analysis, .factory-result-foot'),null);
  assert.equal(w.document.querySelector('.factory-result').lastElementChild.className,'factory-generation-settings');
  const text=w.document.querySelector('#factory-prompt');text.value='\n  用户调整后的完整提示词\n\n'+record.analysis.prompt+'\n'+('保留发丝、皮肤和文案细节。'.repeat(200))+'\n  ';const editedPrompt=text.value;assert.ok(editedPrompt.length>2000);text.dispatchEvent(new w.Event('input',{bubbles:true}));
  w.testApp.render();assert.equal(w.document.querySelector('#factory-prompt').value,editedPrompt);
  const buttons=w.document.querySelectorAll('[data-action=factory-use]');assert.equal(buttons.length,2);
  for(const button of buttons){assert.equal(button.textContent.trim(),'带入提示词');assert.equal(button.disabled,false);}
  buttons[position].click();await until(()=>w.document.querySelector('.workspace'));await tick();
  assert.equal(w.location.hash,'#create');assert.equal(w.document.querySelector('#prompt').maxLength,32000);assert.equal(w.document.querySelector('#prompt').value,editedPrompt);assert.equal(w.document.querySelector('#prompt').disabled,false);
  assert.equal(calls.filter(row=>row.init.method==='POST').length,0);assert.equal(w.testApp.taskCenter.snapshot().activeCount,0);assert.equal(w.document.querySelector('.generate-btn').disabled,false);assert.doesNotMatch(w.document.querySelector('.generate-btn').textContent,/正在提交|生成中/);
  const input=w.document.querySelector('#prompt'),finalPrompt='工作台修改后的提示词\n\n'+editedPrompt.trim();input.value=finalPrompt;input.dispatchEvent(new w.Event('input',{bubbles:true}));
  w.document.querySelector('.generate-btn').click();await until(()=>calls.some(row=>row.path==='/api/tasks'&&row.init.method==='POST'));await until(()=>!w.document.querySelector('.generate-btn').textContent.includes('正在提交'));
  const payload=JSON.parse(calls.find(row=>row.path==='/api/tasks'&&row.init.method==='POST').init.body);
  assert.equal(calls.filter(row=>row.path==='/api/tasks'&&row.init.method==='POST').length,1);assert.equal(payload.prompt,finalPrompt);assert.equal(payload.model,'gpt-image-2.6-flare');assert.equal(payload.ratio,'4:5');assert.equal(payload.size,'1600x2000');
  assert.equal(payload.complexity,'medium');assert.equal(payload.quality,'high');assert.equal(payload.count,1);assert.equal(payload.outputFormat,'jpeg');assert.equal(payload.images,undefined);
});

test('生图任务满额仍可带入提示词与可选原图，前进后退及重新初始化不会自动提交',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');const record=structuredClone(factoryFixture);
  const rows=Array.from({length:3},(_,i)=>({id:'existing-task-'+i,kind:'image',state:'running',count:1,workIds:[],started:Date.now()}));
  const {w,calls,app}=setup(t,{handler:async path=>path==='/api/prompt-factory'?Response.json({config:{model:'gpt-6-luna',effort:'max'},tasks:[record]}):path==='/api/prompt-factory/'+record.id?Response.json(record):path==='/api/tasks'?Response.json({tasks:rows}):null});
  await until(()=>w.document.querySelector('.workspace'));w.location.hash='factory';await until(()=>w.document.querySelector('#factory-prompt'));
  const navigation=[];w.addEventListener('studio:navigate',()=>navigation.push(w.location.hash));
  await app.taskCenter.refresh();assert.equal(app.taskCenter.snapshot().activeCount,3);
  assert.ok([...w.document.querySelectorAll('[data-action=factory-use]')].every(button=>!button.disabled));
  w.document.querySelector('[data-factory-field=useReference]').click();w.document.querySelector('[data-action=factory-use]').click();await until(()=>w.document.querySelector('.workspace'));
  assert.deepEqual(navigation,['#create']);
  assert.equal(w.document.querySelector('#prompt').value,record.analysis.prompt);assert.equal(w.document.querySelectorAll('.reference-item').length,1);
  assert.equal(w.document.querySelector('.generate-btn').disabled,true);assert.equal(w.document.querySelector('#prompt').disabled,false);
  w.location.hash='library';await until(()=>w.document.querySelector('.gallery-grid'));
  w.history.back();await until(()=>w.location.hash==='#create'&&w.document.querySelector('.workspace'));
  w.history.forward();await until(()=>w.location.hash==='#library'&&w.document.querySelector('.gallery-grid'));
  w.history.back();await until(()=>w.location.hash==='#create'&&w.document.querySelector('.workspace'));
  await app.initialize();assert.equal(app.taskCenter.snapshot().activeCount,3);
  assert.equal(calls.filter(row=>row.init.method==='POST').length,0);
});

test('优化只替换文字，精确撤销；三个模式与全部参数、参考图保持不变',async t=>{
  const {w,app,calls}=setup(t,{handler:async path=>path==='/api/prompt-optimizer'?Response.json({candidate:'优化后\n\n- 保留换行',changes:['补充光线。']}):null});
  await until(()=>w.document.querySelector('#prompt'));
  const doc=w.document,click=action=>doc.querySelector(`[data-action=${action}]`).click();
  const edit=(id,value)=>{doc.getElementById(id).value=value;doc.getElementById(id).dispatchEvent(new w.Event('input',{bubbles:true}));};
  for(const [hash,format] of [['create','jpeg'],['edit','jpeg'],['edit','gif']]){
    w.location.hash=hash;await tick();
    if(format==='gif')doc.querySelector('[data-option=outputFormat][data-value=gif]').click();
    const original='  原文第一行\n\n- 原文第二行  ';edit('prompt',original);
    const before=app.getState(),canvas=doc.querySelector('canvas');
    click('opt-open');assert.equal(doc.getElementById('opt-original').textContent,original);assert.equal(calls.filter(x=>x.path==='/api/prompt-optimizer').length,['createjpeg','editjpeg','editgif'].indexOf(hash+format));
    click('opt-start');await until(()=>!doc.getElementById('opt-apply').disabled);assert.equal(doc.getElementById('prompt').value,original);
    const sent=JSON.parse(calls.filter(x=>x.path==='/api/prompt-optimizer').at(-1).init.body);assert.equal(sent.mode,hash==='edit'?'edit':'generate');assert.equal(sent.outputFormat,format);assert.equal(sent.model,undefined);
    click('opt-apply');assert.equal(doc.getElementById('prompt').value,'优化后\n\n- 保留换行');assert.equal(JSON.stringify({...app.getState(),prompt:original}),JSON.stringify(before));assert.equal(doc.querySelector('canvas'),canvas);
    await tick();assert.equal(doc.activeElement.dataset.action,'opt-open');
    click('opt-undo');assert.equal(doc.getElementById('prompt').value,original);
  }
  assert.equal(calls.filter(x=>x.path==='/api/tasks'&&x.init?.method==='POST').length,0);
  edit('prompt','  \n');assert.equal(doc.querySelector('[data-action=opt-open]').disabled,true);
});
