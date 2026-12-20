import { createAgentStudio } from '../public/agent-studio.mjs';
import { canvasNodes, createCanvas } from '../public/agent-canvas.mjs';
import * as drafts from '../public/workspace-draft.mjs';
import * as imageFeedback from '../public/image-feedback.mjs';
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
import { createCommunity } from '../public/community.js';
import { changelogHTML } from '../public/changelog.mjs';

const source=(await readFile(new URL('../public/app.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'');
const models=['gpt-image-2.6-flare','gpt-image-1.5'].map(options.modelCapabilities);
const user={id:'view-test-user',displayName:'测试账户',role:'member'};
const works=Array.from({length:4},(_,i)=>({id:'work-000000000'+i,batchId:'batch-00000001',batchIndex:i,batchCount:4,title:'测试画面 '+i,prompt:'测试描述',image:'/sample.jpg',ratio:'3:2',quality:'快速',model:models[0].id,mime:'image/jpeg',fileBytes:100,live:true}));
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
async function until(check){for(let i=0;i<50;i++){if(check())return;await tick();}throw new Error('等待界面状态超时');}
function setup(t,{session,handler,withCommunity=false,storage={},storageError=false,imageSizes}={}){
  const dom=new JSDOM('<div id="app"></div><dialog id="modal"></dialog><div id="toast"></div>',{url:'https://workspace.test/#create',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
  for(const [key,value] of Object.entries(storage))w.localStorage.setItem(key,value);
  if(storageError)Object.defineProperty(w,'localStorage',{get(){throw new Error('storage denied');}});
  const calls=[];
  const pendingImages=[];
  if(imageSizes){
    w.URL.createObjectURL=file=>'blob:'+file.name;w.URL.revokeObjectURL=()=>{};
    w.Image=class{
      set src(url){const size=imageSizes[url]||imageSizes[url.replace(/^blob:/,'')];assert.ok(size,'测试图片需要真实尺寸夹具');this.naturalWidth=size.width;this.naturalHeight=size.height;if(size.defer)pendingImages.push(this);else queueMicrotask(()=>this.onload());}
    };
  }
  Object.assign(w,{createAgentStudio,createPromptOptimizer:config=>createPromptOptimizer({...config,document:w.document})},drafts,imageFeedback,promptFormat,media,selection,options,imageDimensions,pricing,bulk,{createPromptFactory:config=>createPromptFactory({...config,document:w.document,navigator:w.navigator}),changelogHTML,structuredClone,AbortSignal,Response,ResizeObserver:class{observe(){}disconnect(){}},matchMedia:()=>({matches:true}),scrollTo:()=>{},enhanceSelects:()=>{},closeSelectMenu:()=>{},createTaskCenter:config=>tasks.createTaskCenter({...config,schedule:w.setTimeout.bind(w),cancel:w.clearTimeout.bind(w)}),activeTask:tasks.activeTask,taskLabel:tasks.taskLabel,createInviteAdmin:()=>({reset(){}}),createCommunity:()=>({budgetSummary:()=> '图片额度 · 待校准余额',estimateHint:()=>'',refreshBudget:async()=>{},reset(){}})});
  w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
  if(withCommunity)w.createCommunity=createCommunity;
  w.HTMLElement.prototype.scrollIntoView=function(){};
  w.fetch=async(path,init)=>{calls.push({path,init});if(handler){const result=await handler(path,init);if(result)return result;}const routes={'/api/session':session?await session:{authenticated:true,user,role:'member'},'/api/config':{enabled:true,models,defaultModel:models[0].id},'/api/works':{works:structuredClone(works)},'/api/tasks':{tasks:[]}};return Response.json(routes[path]||{});};
  w.eval(source+'\nwindow.testApp={taskCenter,render,batchRail,generate,initialize,resetSession,useFactoryPrompt,undoFactoryHandoff,setupPreviewFit,getState:()=>({apiSettings,bootState,...workspaceSnapshot()}),setWorks:value=>{state.works=value;},finish:()=>{taskCenter.stop();}};');
  t.after(()=>{w.testApp.finish();w.close();});
  return {w,calls,app:w.testApp,pendingImages};
}

async function uploadReference(w,name){
  const input=w.document.querySelector('#upload');Object.defineProperty(input,'files',{configurable:true,value:[new w.File(['image'],name,{type:'image/png'})]});
  input.dispatchEvent(new w.Event('change',{bubbles:true}));await until(()=>!w.document.querySelector('.upload-control').disabled);
}
function editPixels(w,axis,value){const field=w.document.querySelector(`[data-dimension=${axis}]`);field.value=String(value);field.dispatchEvent(new w.Event('input',{bubbles:true}));field.dispatchEvent(new w.Event('change',{bubbles:true}));}
function dimensionsShown(w){return [w.document.querySelector('#width-main').valueAsNumber,w.document.querySelector('#height-main').valueAsNumber];}
function stepPixels(w,axis,direction){const field=w.document.querySelector(`[data-dimension=${axis}]`);if(direction>0)field.stepUp();else field.stepDown();editPixels(w,axis,field.valueAsNumber);}

test('打开选图器后重绘工作台或加载反推历史，文件选择事件仍能到达页面',async t=>{
  const history=Promise.withResolvers();
  const {w,app}=setup(t,{imageSizes:{'原图.png':{width:1280,height:960}},handler:path=>path==='/api/prompt-factory'?history.promise:null});
  await until(()=>w.document.querySelector('.workspace'));
  const choose=input=>{
    Object.defineProperty(input,'files',{configurable:true,value:[new w.File(['image'],'原图.png',{type:'image/png'})]});
    input.dispatchEvent(new w.Event('change',{bubbles:true}));
  };
  const normal=w.document.getElementById('upload');
  app.render();
  assert.ok(normal.isConnected);
  choose(normal);
  await until(()=>w.document.querySelector('.reference-item'));
  w.location.hash='factory';await until(()=>w.document.querySelector('.factory-layout'));
  const picker=w.document.getElementById('factory-upload'),zone=w.document.querySelector('.factory-upload-zone');
  history.resolve(Response.json({tasks:[],config:{model:'gpt-6-luna',effort:'max'}}));
  await until(()=>!zone.isConnected);
  assert.ok(picker.isConnected);
  choose(picker);
  await until(()=>w.document.querySelector('.factory-source-image img'));
  assert.equal(w.document.querySelector('.factory-source-image img').alt,'原图.png');
  assert.equal(w.document.querySelectorAll('#factory-upload').length,1);
});

test('普通创作旧默认自动切换到 Sunburst，保留另选的型号，新建时恢复默认',async t=>{
  const sunburst='gpt-image-2.6-sunburst',old='gpt-image-2.5-flare';
  const key='yingjian-live-v1:'+user.id;
  const handler=path=>path==='/api/config'?Response.json({enabled:true,models:[...models,old,sunburst].map(m=>typeof m==='string'?options.modelCapabilities(m):m),defaultModel:sunburst}):null;
  const first=setup(t,{handler,storage:{[key]:JSON.stringify({selectedModel:old})}});
  await until(()=>first.w.document.querySelector('.workspace'));
  assert.equal(first.app.getState().selectedModel,sunburst);
  const field=first.w.document.querySelector('#image-model');
  field.value=old;field.dispatchEvent(new first.w.Event('change',{bubbles:true}));
  const again=setup(t,{handler,storage:{[key]:first.w.localStorage.getItem(key)}});
  await until(()=>again.w.document.querySelector('.workspace'));
  assert.equal(again.app.getState().selectedModel,old);
  again.w.document.querySelector('[data-action=new]').click();
  assert.equal(again.app.getState().selectedModel,sunburst);
});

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

test('近似适配的参考图按实际可用比例步进，连续增减宽高不会弹回',async t=>{
  for(const [width,height] of [[1000,667],[1280,853]]){
    const {w}=setup(t,{imageSizes:{'近似比例.png':{width,height}}});
    await until(()=>w.document.querySelector('.workspace'));await uploadReference(w,'近似比例.png');
    const [startWidth,startHeight]=dimensionsShown(w);
    assert.match(w.document.querySelector('[data-dimension-note]').textContent,/适配为/);
    assert.equal(w.document.querySelector('[data-locked-aspect]').textContent,options.ratioOf(`${startWidth}x${startHeight}`));
    stepPixels(w,'width',1);const [wider,taller]=dimensionsShown(w);
    assert.ok(wider>startWidth);assert.ok(taller>startHeight);assert.equal(wider*startHeight,taller*startWidth);
    assert.equal(options.sizeError(`${wider}x${taller}`,models[0]),'');
    stepPixels(w,'height',-1);assert.deepEqual(dimensionsShown(w),[startWidth,startHeight]);
  }
});

test('重锁超限画幅后展示可用比例，输入与提交使用同一比例',async t=>{
  const {w}=setup(t,{imageSizes:{'原图.png':{width:1600,height:1200}}});
  await until(()=>w.document.querySelector('.workspace'));await uploadReference(w,'原图.png');
  const lock=()=>w.document.querySelector('[data-dimension-lock]');
  lock().click();editPixels(w,'width',3200);editPixels(w,'height',800);
  assert.deepEqual(dimensionsShown(w),[3200,800]);assert.match(w.document.querySelector('.dimension-rules').textContent,/解锁时/);
  lock().click();assert.equal(w.document.querySelector('[data-locked-aspect]').textContent,'3:1');
  assert.match(w.document.querySelector('[data-dimension-note]').textContent,/已锁定 3:1/);
  const width=w.document.querySelector('#width-main');width.value='3072';width.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.deepEqual(dimensionsShown(w),[3072,1024]);width.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.deepEqual(dimensionsShown(w),[3072,1024]);
});

for(const entry of ['作品库','广场'])test(`${entry}首次及跨画幅复用都以本次作品尺寸锁定比例`,async t=>{
  const landscape={...works[0],ratio:'4:3',size:'1600x1200',author:'测试作者'};
  const portrait={...works[1],ratio:'4:5',size:'1024x1280',author:'测试作者'};
  const {w,app}=setup(t,{withCommunity:true,handler:async path=>path==='/api/square'?Response.json({posts:[landscape,portrait],cursor:null}):null});
  const doc=w.document;
  await until(()=>doc.querySelector('.workspace'));app.setWorks([landscape,portrait]);
  const reuse=async work=>{
    w.location.hash=entry==='作品库'?'library':'square';
    if(entry==='作品库'){
      const control=`[data-action=work-menu][data-id="${work.id}"]`;
      await until(()=>doc.querySelector(control));doc.querySelector(control).click();doc.querySelector('[data-action=use-work]').click();
    }else{
      const control=`[data-action=square-reuse][data-id="${work.id}"]`;
      await until(()=>doc.querySelector(control));doc.querySelector(control).click();
    }
    await until(()=>w.location.hash==='#create'&&doc.querySelector('#width-main'));
    assert.equal(doc.querySelector('[data-dimension-lock]').checked,true);
  };
  await reuse(landscape);editPixels(w,'width',3200);assert.deepEqual(dimensionsShown(w),[3200,2400]);
  await reuse(portrait);editPixels(w,'width',1536);assert.deepEqual(dimensionsShown(w),[1536,1920]);
});

for(const entry of ['作品库','灵感模板'])test(`旧图尺寸读取期间切换${entry}，迟到结果不会覆盖新的参数`,async t=>{
  const newWork={...works[1],ratio:'1:1',size:'1024x1024'};
  const {w,app,pendingImages}=setup(t,{imageSizes:{'/sample.jpg':{width:1600,height:1200,defer:true}}});
  const doc=w.document;
  await until(()=>doc.querySelector('.workspace'));app.setWorks([works[0],newWork]);
  w.location.hash='edit';await until(()=>pendingImages.length===1);
  assert.equal(doc.querySelector('.generate-btn').disabled,true);
  if(entry==='作品库'){
    w.location.hash='library';const button=`[data-action=work-menu][data-id="${newWork.id}"]`;
    await until(()=>doc.querySelector(button));doc.querySelector(button).click();doc.querySelector('[data-action=use-work]').click();
  }else{
    w.location.hash='templates';const button='[data-action=use-template][data-template="0"]';
    await until(()=>doc.querySelector(button));doc.querySelector(button).click();
  }
  await until(()=>w.location.hash==='#create'&&doc.querySelector('.generate-btn'));
  assert.equal(doc.querySelector('.generate-btn').disabled,false);
  pendingImages[0].onload();await tick();
  assert.equal(app.getState().ratio,entry==='作品库'?'custom':'4:5');
  if(entry==='作品库')assert.deepEqual(dimensionsShown(w),[1024,1024]);
  inputValue(w,'#image-model',models[1].id,'change');
  assert.equal(app.getState().ratio,entry==='作品库'?'1:1':'2:3');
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

for(const scenario of [
  {name:'空提示词',field:'#prompt',value:'  \n',pane:'prompt',error:/先描述/},
  {name:'空数量',field:'#count-main',value:'',pane:'parameters',error:/填写整数/},
  {name:'数量越界',field:'#count-main',value:'11',pane:'parameters',error:/填写整数/},
  {name:'小数数量',field:'#count-main',value:'1.5',pane:'parameters',error:/填写整数/},
  {name:'宽度无效',custom:true,field:'#width-main',value:'1001',pane:'parameters',error:/16 的倍数/},
  {name:'高度为空',custom:true,field:'#height-main',value:'',pane:'parameters',error:/有效的图片宽度和高度/},
  {name:'高度越界',custom:true,field:'#height-main',value:'4000',pane:'parameters',error:/不能超过/},
  {name:'总像素不足',custom:true,width:'512',field:'#height-main',value:'512',target:'#width-main',pane:'parameters',error:/总像素不能少于/},
  {name:'GIF 帧数无效',gif:true,field:'#gif-frames-main',value:'1',pane:'parameters',error:/GIF 帧数/},
  {name:'GIF 时长为空',gif:true,field:'#gif-delay-main',value:'',pane:'parameters',error:/每帧时长/},
])test(`生成校验定位：${scenario.name}切换标签后聚焦，保留草稿与预览且不提交`,async t=>{
  const {w,app,calls}=setup(t);await until(()=>w.document.querySelector('.workspace'));
  const doc=w.document,input=(selector,value)=>{const field=doc.querySelector(selector);field.value=value;field.dispatchEvent(new w.Event('input',{bubbles:true}));};
  if(scenario.custom){const resolution=doc.querySelector('[data-option=resolution]');resolution.value='custom';resolution.dispatchEvent(new w.Event('change',{bubbles:true}));doc.querySelector('[data-dimension-lock]').click();}
  if(scenario.gif)doc.querySelector('[data-option=outputFormat][data-value=gif]').click();
  if(scenario.width)input('#width-main',scenario.width);
  input(scenario.field,scenario.value);
  const originalPrompt=doc.querySelector('#prompt'),preview=doc.querySelector('.preview-column');
  const otherPane=scenario.pane==='prompt'?'parameters':'prompt';
  doc.querySelector(`[data-pane=${otherPane}]`).click();
  const target=doc.querySelector(scenario.target||scenario.field);let focusedPane,scrolled=false;
  target.addEventListener('focus',()=>{focusedPane=doc.querySelector('.workspace').dataset.editorPane;});
  target.scrollIntoView=()=>{scrolled=true;};
  assert.equal(doc.querySelector('.generate-btn').disabled,false);
  doc.querySelector('.generate-btn').click();
  assert.equal(focusedPane,scenario.pane);assert.equal(doc.activeElement,target);assert.equal(scrolled,true);
  assert.equal(doc.querySelector('.workspace').dataset.editorPane,scenario.pane);
  assert.equal(doc.querySelector(`[data-pane=${scenario.pane}]`).getAttribute('aria-pressed'),'true');
  assert.equal(doc.querySelector(`[data-pane=${otherPane}]`).getAttribute('aria-pressed'),'false');
  assert.match(doc.getElementById('toast').textContent,scenario.error);
  if(scenario.pane==='prompt')assert.match(doc.getElementById('prompt-error').textContent,scenario.error);
  assert.equal(calls.filter(row=>row.init.method==='POST').length,0);
  assert.equal(doc.querySelector('#prompt'),originalPrompt);assert.equal(doc.querySelector('.preview-column'),preview);
  app.render();assert.equal(doc.querySelector('.workspace').dataset.editorPane,scenario.pane);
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

test('GIF 提交响应丢失后按请求编号确认任务，恢复进度且不重复生成',async t=>{
  const rows=[];
  const {w,app,calls}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/tasks'&&init.method==='POST'){
      const input=JSON.parse(init.body);assert.equal(input.outputFormat,'gif');
      rows.push({...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]});
      throw new TypeError('Failed to fetch');
    }
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }});
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();
  w.document.querySelector('[data-option=outputFormat][data-value=gif]').click();
  await app.generate();
  assert.equal(calls.filter(row=>row.path==='/api/tasks'&&row.init.method==='POST').length,1);
  assert.equal(w.document.querySelector('#prompt-error').textContent,'');
  assert.equal(app.taskCenter.snapshot().activeCount,1);
  assert.match(w.document.querySelector('#toast').textContent,/已确认/);
  assert.match(w.document.querySelector('.preview-stage [role=status]').textContent,/正在生成/);
});

test('参考图准备失败显示真实原因且不提交，后续成功提交清除旧错误',async t=>{
  const rows=[];
  const {w,app,calls}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/tasks'&&init.method==='POST'){const input=JSON.parse(init.body),task={...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]};rows.push(task);return Response.json({task},{status:202});}
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }});
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();
  app.getState().references.push({id:'test-reference',url:'data:image/png;base64,broken'});
  w.prepareReferences=async()=>{throw new Error('参考图无法读取');};
  await app.generate();
  assert.equal(w.document.querySelector('#prompt-error').textContent,'参考图无法读取');
  assert.equal(calls.filter(row=>row.init.method==='POST').length,0);
  app.getState().references.length=0;await app.generate();
  assert.equal(w.document.querySelector('#prompt-error').textContent,'');
  assert.equal(calls.filter(row=>row.init.method==='POST').length,1);
});

test('普通创作区分参考图准备、上传和后台生成，慢网只提交一次',async t=>{
  const rows=[];
  let prepared,accepted;
  const {w,app,calls}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/tasks'&&init.method==='POST'){
      const input=JSON.parse(init.body),task={id:input.requestId,state:'running',started:Date.now(),workIds:[]};
      assert.equal(input.images.length,2);
      return new Promise(resolve=>accepted=()=>{rows.push(task);resolve(Response.json({task}));});
    }
    if(path==='/api/tasks')return Response.json({tasks:rows});
  }});
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();
  app.getState().references.push({url:'blob:图1'},{url:'blob:图2'});
  w.editInput=async src=>src==='blob:图1'?{image:'主图'}:new Promise(resolve=>prepared=()=>resolve({image:'参考图'}));
  const pending=app.generate(),label=()=>w.document.querySelector('.loading-overlay strong')?.textContent;
  await until(()=>prepared);
  assert.match(label(),/正在准备参考图 2 \/ 2/);
  prepared();await until(()=>accepted);
  assert.match(label(),/上传参考图/);
  await app.generate();
  assert.equal(calls.filter(call=>call.init.method==='POST').length,1);
  accepted();await pending;
  assert.match(label(),/正在生成/);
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
  buttons[position].click();w.document.querySelector('[data-action=handoff-confirm]').click();await until(()=>w.document.querySelector('.workspace'));await tick();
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
  w.document.querySelector('[data-factory-field=useReference]').click();w.document.querySelector('[data-action=factory-use]').click();w.document.querySelector('[data-action=handoff-confirm]').click();await until(()=>w.document.querySelector('.workspace'));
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

test('图片加载失败显示提示并禁用原图操作，切换后恢复且不影响提示词',async t=>{
  const {w,app}=setup(t);await until(()=>w.document.querySelector('.preview-image'));
  const prompt=w.document.querySelector('#prompt'),text='保留正在编辑的提示词';prompt.value=text;prompt.dispatchEvent(new w.Event('input',{bubbles:true}));
  const failed=w.document.querySelector('.preview-image');failed.dispatchEvent(new w.Event('error'));
  const scope=w.document.querySelector('.preview-column');
  assert.equal(scope.querySelector('.image-failure').hidden,false);assert.match(scope.querySelector('.image-failure').textContent,/图片无法显示.*丢失或损坏.*网络暂时异常/);
  assert.equal(scope.querySelector('[data-image-status]').textContent,'加载失败');
  for(const action of ['download','continue-edit'])assert.equal(scope.querySelector(`[data-action=${action}]`).disabled,true);
  assert.equal(scope.querySelector('[data-action=next-work]').disabled,false);
  scope.querySelector('[data-action=next-work]').click();assert.equal(app.getState().selectedId,works[1].id);
  failed.dispatchEvent(new w.Event('error'));
  assert.equal(w.document.querySelector('.image-failure').hidden,true);assert.equal(w.document.querySelector('.image-unavailable'),null);
  assert.equal(w.document.querySelector('[data-action=download]').disabled,false);assert.equal(w.document.querySelector('[data-image-status]').textContent,'已保存');assert.equal(w.document.querySelector('#prompt').value,text);
});

test('重新加载图片可再次失败或成功，不重复生成也不修改作品地址',async t=>{
  const {w,calls}=setup(t);await until(()=>w.document.querySelector('.preview-image'));
  const image=w.document.querySelector('.preview-image'),retry=w.document.querySelector('[data-action=retry-image]');
  image.dispatchEvent(new w.Event('error'));retry.click();
  assert.equal(retry.disabled,true);assert.match(retry.textContent,/正在重新加载/);assert.ok(new URL(image.src).searchParams.has('retry'));
  assert.equal(w.document.querySelector('[data-action=download]').disabled,true);
  image.dispatchEvent(new w.Event('error'));assert.equal(retry.disabled,false);assert.equal(w.document.querySelector('.image-failure').hidden,false);
  retry.click();image.dispatchEvent(new w.Event('load'));
  assert.equal(w.document.querySelector('.image-failure').hidden,true);assert.equal(w.document.querySelector('.image-unavailable'),null);assert.equal(w.document.querySelector('[data-action=download]').disabled,false);assert.equal(w.document.querySelector('[data-image-status]').textContent,'已保存');
  assert.equal(w.document.querySelectorAll('.preview-stage .image-failure').length,1);assert.equal(calls.filter(row=>row.init?.method==='POST').length,0);
  w.document.querySelector('[data-action=next-work]').click();w.document.querySelector('[data-action=previous-work]').click();assert.equal(w.document.querySelector('.preview-image').getAttribute('src'),works[0].image);
});

test('放大查看的加载错误独立于工作台，保留复用描述并支持切换图片',async t=>{
  const {w}=setup(t);await until(()=>w.document.querySelector('.preview-image'));
  const preview=w.document.querySelector('.preview-image');preview.dispatchEvent(new w.Event('error'));
  w.document.querySelector('[aria-label="放大查看"]').click();
  const modal=w.document.querySelector('#modal'),image=modal.querySelector('[data-preview-image]');image.dispatchEvent(new w.Event('error'));
  assert.equal(modal.querySelector('.image-failure').hidden,false);assert.equal(modal.querySelector('[data-image-status]').textContent,'加载失败');assert.equal(modal.querySelector('[data-action=download]').disabled,true);assert.equal(modal.querySelector('[data-action=edit-work]').disabled,true);assert.equal(modal.querySelector('[data-action=use-work]').disabled,false);
  modal.querySelector('[data-action=retry-image]').click();image.dispatchEvent(new w.Event('load'));
  assert.equal(modal.querySelector('.image-failure').hidden,true);assert.equal(modal.querySelector('[data-action=download]').disabled,false);assert.equal(w.document.querySelector('.preview-column .image-failure').hidden,false);
  image.dispatchEvent(new w.Event('error'));modal.querySelector('[data-action=next-work]').click();
  assert.equal(modal.querySelector('.image-failure').hidden,true);assert.equal(modal.querySelector('[data-image-status]').textContent,'已保存');assert.equal(modal.querySelector('[data-action=download]').disabled,false);
});

test('清空重置恢复完整默认配置、释放参考图并聚焦提示词，作品仍保留',async t=>{
  const {w,app,calls}=setup(t);await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();
  const change=(selector,value)=>{const field=w.document.querySelector(selector);field.value=value;field.dispatchEvent(new w.Event('change',{bubbles:true}));};
  const input=(selector,value)=>{const field=w.document.querySelector(selector);field.value=value;field.dispatchEvent(new w.Event('input',{bubbles:true}));};
  change('[data-option=resolution]','custom');input('[data-dimension=width]','2048');input('[data-dimension=height]','2048');
  change('[data-option=quality]','精细');change('[data-option=complexity]','low');input('[data-option=count]','4');
  w.document.querySelector('[data-option=outputFormat][data-value=gif]').click();input('[data-gif=frames]','16');input('[data-gif=duration]','500');
  change('#image-model',models[1].id);
  const revoked=[];w.URL.revokeObjectURL=url=>revoked.push(url);
  app.getState().references.push({id:'temporary-reference',url:'blob:temporary-reference',name:'参考图',ownedURL:true});
  w.document.querySelector('[data-action=new]').click();
  const state=app.getState();
  assert.equal(state.prompt,'');assert.equal(state.references.length,0);assert.equal(state.selectedId,null);assert.equal(state.drawing,false);
  assert.equal(state.selectedModel,models[0].id);assert.equal(state.ratio,'3:2');assert.equal(state.quality,'快速');assert.equal(state.complexity,'high');assert.equal(state.count,1);
  assert.equal(state.outputFormat,'jpeg');assert.equal(state.frameCount,media.GIF_DEFAULTS.frameCount);assert.equal(state.frameDurationMs,media.GIF_DEFAULTS.frameDurationMs);
  assert.equal(w.document.querySelector('[data-option=resolution]').value,'standard');assert.equal(w.document.querySelector('[data-dimension]'),null);
  assert.deepEqual(revoked,['blob:temporary-reference']);assert.equal(w.document.activeElement.id,'prompt');assert.equal(w.document.querySelector('.preview-column img'),null);
  w.location.hash='library';await until(()=>w.document.querySelector('.gallery-grid'));assert.equal(w.document.querySelectorAll('.artwork').length,4);
  assert.equal(calls.filter(row=>row.init.method==='DELETE').length,0);
});

test('生成的提交与后台等待均清除上一轮全部预览，校验失败不清除',async t=>{
  let release;const rows=[];
  const {w,app}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/tasks'&&init.method==='POST'){const input=JSON.parse(init.body);rows.push({...input,id:input.requestId,state:'queued',workIds:[]});return new Promise(resolve=>release=()=>resolve(Response.json({task:rows[0]})));}
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }});
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();
  w.document.querySelector('[data-action=clear-prompt]').click();await app.generate();assert.equal(w.document.querySelectorAll('.batch-thumbnail').length,4);
  const input=w.document.querySelector('#prompt');input.value='新的创作';input.dispatchEvent(new w.Event('input',{bubbles:true}));
  const pending=app.generate();
  const checkEmpty=()=>{assert.equal(w.document.querySelector('.preview-column img, .batch-rail, .image-bottom, .preview-actions, .work-navigation'),null);assert.match(w.document.querySelector('.loading-overlay').textContent,/正在生成/);};
  checkEmpty();assert.equal(w.document.querySelector('[data-action=new]').disabled,true);
  release();await pending;assert.equal(w.document.querySelector('[data-action=new]').disabled,false);
  for(const state of ['queued','running','saving']){rows[0].state=state;await app.taskCenter.refresh();app.render();checkEmpty();}
  rows[0].state='failed';rows[0].error='测试失败';await app.taskCenter.refresh();
  assert.equal(w.document.querySelector('.preview-column img'),null);assert.match(w.document.querySelector('#preview-error').textContent,/测试失败/);
});

test('重置后旧任务完成不填回预览，任务中心仍可主动查看结果',async t=>{
  const rows=[];
  const {w,app}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/tasks'&&init.method==='POST'){const input=JSON.parse(init.body),task={...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]};rows.push(task);return Response.json({task});}
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }});
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();await app.generate();await tick();
  w.document.querySelector('[data-action=new]').click();
  assert.equal(app.taskCenter.snapshot().activeCount,1);app.render();assert.equal(w.document.querySelector('.loading-overlay'),null);
  rows[0]={...rows[0],state:'done',workIds:[works[2].id]};await app.taskCenter.refresh();
  assert.equal(w.document.querySelector('.preview-column img'),null);assert.equal(w.document.querySelector('#prompt').value,'');assert.equal(app.getState().selectedId,null);
  w.document.querySelector('[data-action=tasks]').click();w.document.querySelector('[data-action=task-results]').click();
  await until(()=>app.getState().selectedId===works[2].id);assert.ok(w.document.querySelector('.preview-image'));
});

test('图片编辑重置回文字生图，再切编辑模式不会自动带回旧图片',async t=>{
  const {w,app}=setup(t);await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();
  w.document.querySelector('[data-action=continue-edit]').click();await until(()=>w.location.hash==='#edit'&&w.document.querySelector('.edit-toolbar'));
  assert.equal(app.getState().references.length,1);w.document.querySelector('[data-action=new]').click();
  assert.equal(w.location.hash,'#create');assert.equal(app.getState().references.length,0);assert.equal(w.document.querySelector('.preview-column img'),null);assert.equal(w.document.activeElement.id,'prompt');
  w.location.hash='edit';await tick();assert.equal(app.getState().references.length,0);assert.equal(w.document.querySelector('.preview-column img'),null);
});

test('失败缩略图不影响正常主图，作品库仍可打开详情且不嵌套操作按钮',async t=>{
  const {w}=setup(t);await until(()=>w.document.querySelector('.preview-image'));
  const thumb=w.document.querySelectorAll('.batch-thumbnail')[1];thumb.querySelector('img').dispatchEvent(new w.Event('error'));
  assert.equal(thumb.querySelector('.image-failure').hidden,false);assert.equal(w.document.querySelector('.preview-stage .image-failure').hidden,true);assert.equal(w.document.querySelector('.preview-column [data-action=download]').disabled,false);assert.equal(w.document.querySelector('.image-tag').textContent,'已保存');
  w.location.hash='library';await until(()=>w.document.querySelector('.artwork'));
  const card=w.document.querySelector('.artwork-open');card.querySelector('img').dispatchEvent(new w.Event('error'));
  assert.equal(card.querySelector('.image-failure').hidden,false);assert.equal(card.querySelector('button'),null);card.click();
  const image=w.document.querySelector('.viewer-image img');image.dispatchEvent(new w.Event('error'));assert.equal(w.document.querySelector('.viewer-image .image-failure').hidden,false);
});

const handoffValue=(prompt='工厂提示词',extra={})=>({prompt,settings:{model:models[0].id,ratio:'4:5',resolution:'standard',quality:'high',complexity:'medium'},useReference:false,...extra});
function confirmHandoff(w,app,value=handoffValue()){
  app.useFactoryPrompt(value);w.document.querySelector('[data-action=handoff-confirm]').click();
}

test('工厂带入自定义像素时重建比例锁，并保留选择带入的参考图',async t=>{
  const {w,app}=setup(t);await until(()=>w.document.querySelector('.workspace'));
  w.document.querySelector('[data-option=ratio][data-value="16:9"]').click();
  inputValue(w,'#resolution-main','custom','change');
  confirmHandoff(w,app,handoffValue('使用工厂建议',{
    settings:{...handoffValue().settings,ratio:'custom',resolution:'custom',width:1600,height:1200},
    useReference:true,source:{name:'反推原图.png',image:'/factory-source.png',mime:'image/png',width:1200,height:1600},
  }));
  assert.deepEqual(dimensionsShown(w),[1600,1200]);assert.equal(app.getState().references.length,1);
  assert.equal(w.document.querySelector('[data-locked-aspect]').textContent,'4:3');
  editPixels(w,'width',3200);assert.deepEqual(dimensionsShown(w),[3200,2400]);
});

test('带入先说明替换范围，取消保留草稿；撤销精确恢复文本、参数、参考图并可再次提交',async t=>{
  const {w,app,calls}=setup(t),revoked=[];w.URL.revokeObjectURL=url=>revoked.push(url);
  await until(()=>w.document.querySelector('.workspace'));
  inputValue(w,'#prompt','  手写草稿\n\n第二段  ');
  inputValue(w,'[data-option=resolution]','custom','change');
  w.document.querySelector('[data-dimension-lock]').click();
  inputValue(w,'[data-dimension=width]','1600');inputValue(w,'[data-dimension=height]','1200');
  inputValue(w,'[data-option=count]','3');inputValue(w,'[data-option=quality]','标准','change');
  app.getState().references.push({id:'local-image',url:'blob:original',ownedURL:true,name:'本地图片',mime:'image/png',width:1600,height:1200});
  const before=app.getState();app.useFactoryPrompt(handoffValue());
  assert.match(w.document.querySelector('#modal').textContent,/提示词、模型、画幅、分辨率、质量和思考强度/);
  assert.match(w.document.querySelector('#modal').textContent,/已有参考图将清空，涂选将清除/);
  w.document.querySelector('[data-action=close-modal]').click();assert.equal(app.getState().prompt,before.prompt);assert.deepEqual(revoked,[]);
  confirmHandoff(w,app);assert.equal(app.getState().count,1);assert.equal(app.getState().references.length,0);
  assert.equal(calls.filter(row=>row.init.method==='POST').length,0);assert.deepEqual(revoked,[]);
  w.document.querySelector('[data-action=handoff-undo]').click();
  for(const key of ['prompt','selectedModel','ratio','lastRatio','resolution','customWidth','customHeight','quality','complexity','count','outputFormat','frameCount','frameDurationMs','selectedId'])assert.equal(app.getState()[key],before[key],key);
  assert.equal(w.document.querySelector('[data-dimension-lock]').checked,false);
  assert.equal(app.getState().references,before.references);assert.deepEqual(revoked,[]);
  assert.equal(w.document.querySelector('[data-action=handoff-undo]'),null);
  let submittedSources;w.prepareReferences=async sources=>{submittedSources=sources;return {images:['原参考图内容']};};
  await app.generate();assert.deepEqual(Array.from(submittedSources),['blob:original']);
  const payload=JSON.parse(calls.find(row=>row.path==='/api/tasks'&&row.init.method==='POST').init.body);
  assert.equal(payload.count,3);assert.equal(payload.size,'1600x1200');assert.equal(payload.prompt,before.prompt.trim());
});

test('连续带入只撤销最近一次，旧快照资源释放；本地工厂原图不依赖工厂对象 URL',async t=>{
  const {w,app}=setup(t),revoked=[];w.URL.revokeObjectURL=url=>revoked.push(url);
  await until(()=>w.document.querySelector('.workspace'));
  app.getState().references.push({id:'old',url:'blob:old',ownedURL:true});
  confirmHandoff(w,app,handoffValue('第一次',{useReference:true,source:{name:'工厂原图',image:'blob:factory-owned',dataURL:'data:image/png;base64,AAAA',ownedURL:true,width:800,height:1000,mime:'image/png'}}));
  assert.equal(app.getState().references[0].url,'data:image/png;base64,AAAA');
  confirmHandoff(w,app,handoffValue('第二次'));assert.deepEqual(revoked,['blob:old']);
  w.document.querySelector('[data-action=handoff-undo]').click();
  assert.equal(app.getState().prompt,'第一次');assert.equal(app.getState().references[0].url,'data:image/png;base64,AAAA');
  app.undoFactoryHandoff();assert.equal(app.getState().prompt,'第一次');assert.deepEqual(revoked,['blob:old']);
});

for(const [label,change] of [
  ['提示词',w=>inputValue(w,'#prompt','新的创作')],
  ['数量',w=>inputValue(w,'[data-option=count]','2')],
  ['画幅',w=>w.document.querySelector('[data-option=ratio][data-value="1:1"]').click()],
  ['质量',w=>inputValue(w,'[data-option=quality]','快速','change')],
  ['模型',w=>inputValue(w,'#image-model',models[1].id,'change')],
  ['参考图',w=>w.document.querySelector('[data-action=remove-upload]').click()],
  ['生成',async(w,app)=>{w.prepareReferences=async()=>({images:['模拟参考图']});await app.generate();}],
  ['重置',w=>w.document.querySelector('[data-action=new]').click()]
])test(`带入后修改${label}使撤销失效且释放快照，旧入口不能覆盖新创作`,async t=>{
  const {w,app}=setup(t),revoked=[];w.URL.revokeObjectURL=url=>revoked.push(url);
  await until(()=>w.document.querySelector('.workspace'));
  app.getState().references.push({id:'old',url:'blob:old',ownedURL:true});
  confirmHandoff(w,app,handoffValue('工厂',{useReference:true,source:{name:'原图',image:'/source.png',width:800,height:1000,mime:'image/png'}}));
  await change(w,app);const after=app.getState();
  assert.equal(w.document.querySelector('[data-action=handoff-undo]'),null);assert.deepEqual(revoked,['blob:old']);
  app.undoFactoryHandoff();assert.equal(app.getState().prompt,after.prompt);assert.equal(app.getState().count,after.count);assert.equal(app.getState().references,after.references);
});

test('退出及账户变化后不能恢复前账户快照或确认旧带入',async t=>{
  const {w,app}=setup(t),revoked=[];w.URL.revokeObjectURL=url=>revoked.push(url);
  await until(()=>w.document.querySelector('.workspace'));
  app.getState().references.push({id:'old',url:'blob:private',ownedURL:true});
  confirmHandoff(w,app);app.getState().apiSettings.user={id:'other-account'};
  app.undoFactoryHandoff();assert.deepEqual(revoked,['blob:private']);assert.equal(app.getState().prompt,'工厂提示词');
  app.useFactoryPrompt(handoffValue('禁止跨账户带入'));app.getState().apiSettings.user={id:'third-account'};
  w.document.querySelector('[data-action=handoff-confirm]').click();assert.equal(app.getState().prompt,'工厂提示词');
  app.getState().references.push({id:'next',url:'blob:next',ownedURL:true});confirmHandoff(w,app);app.resetSession();
  assert.deepEqual(revoked,['blob:private','blob:next']);app.undoFactoryHandoff();assert.equal(app.getState().references.length,0);
});

test('撤销恢复 GIF 参数；局部编辑画布经过工厂和撤销后仍可提交',async t=>{
  const {w,app,calls}=setup(t,{imageSizes:{'/sample.jpg':{width:1600,height:1200}},handler:async path=>path==='/api/prompt-factory'?Response.json({config:{model:'gpt-6-luna',effort:'max'},tasks:[]}):null});await until(()=>w.document.querySelector('.workspace'));
  w.document.querySelector('[data-option=outputFormat][data-value=gif]').click();
  inputValue(w,'[data-gif=frames]','12');inputValue(w,'[data-gif=duration]','450');
  confirmHandoff(w,app);app.undoFactoryHandoff();
  assert.equal(app.getState().outputFormat,'gif');assert.equal(app.getState().frameCount,12);assert.equal(app.getState().frameDurationMs,450);
  w.document.querySelector('[data-option=outputFormat][data-value=jpeg]').click();
  w.HTMLCanvasElement.prototype.getContext=()=>({});w.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/png;base64,paint';
  w.location.hash='edit';await until(()=>w.document.querySelector('[data-action=edit-area]'));
  w.document.querySelector('[data-action=edit-area]').click();const canvas=w.document.querySelector('#mask');
  inputValue(w,'#brush-size','65');const before=app.getState();
  w.location.hash='factory';await until(()=>w.document.querySelector('.factory-layout'));
  confirmHandoff(w,app);app.undoFactoryHandoff();
  assert.equal(w.location.hash,'#edit');assert.equal(w.document.querySelector('#mask'),canvas);assert.equal(app.getState().drawing,true);assert.equal(app.getState().brushSize,65);assert.equal(app.getState().references,before.references);
  let sentMask;w.prepareReferences=async(sources,mask)=>{sentMask=mask;return {images:['模拟参考图'],mask};};
  await app.generate();assert.equal(sentMask,'data:image/png;base64,paint');assert.equal(app.getState().editMask.canvas,canvas);assert.ok(calls.some(row=>row.path==='/api/tasks'&&row.init.method==='POST'));
});

for(const entry of ['作品库','广场'])for(const format of ['jpeg','gif'])test(`${entry}复用${format}描述清理旧参考图、涂选与撤销，重新添加的参考图才会提交`,async t=>{
  const reused={...works[1],prompt:'  复用描述\n\n保留换行  ',size:'1536x1024',complexity:'medium',mime:'image/'+format,frameCount:6,frameDurationMs:160,author:'测试作者'};
  const rows=[],revoked=[],prepared=[];
  const {w,app,calls}=setup(t,{withCommunity:true,handler:async(path,init)=>{
    if(path==='/api/square')return Response.json({posts:[reused],cursor:null});
    if(path==='/api/prompt-optimizer')return Response.json({candidate:reused.prompt,changes:['调整描述。']});
    if(path==='/api/tasks'&&init.method==='POST'){const input=JSON.parse(init.body),task={...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]};rows.push(task);return Response.json({task},{status:202});}
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }});
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();
  const doc=w.document,click=action=>doc.querySelector(`[data-action=${action}]`).click();
  app.setWorks([works[0],reused]);
  const canvas=mockEditCanvas(w);
  w.URL.createObjectURL=file=>'blob:'+file.name;w.URL.revokeObjectURL=url=>revoked.push(url);
  w.loadImage=async()=>({naturalWidth:100,naturalHeight:100});
  w.prepareReferences=async(sources,mask)=>{prepared.push({sources:[...sources],mask});return {images:sources.map(()=> 'data:image/png;base64,new-reference')};};
  await w.handleFiles([new w.File(['a'],'旧参考图 A.png',{type:'image/png'}),new w.File(['b'],'旧参考图 B.png',{type:'image/png'})]);
  w.location.hash='edit';await until(()=>doc.querySelector('[data-action=edit-area]'));click('edit-area');assert.equal(app.getState().drawing,true);canvas.paint();
  click('opt-open');click('opt-start');await until(()=>!doc.getElementById('opt-apply').disabled);click('opt-apply');assert.ok(doc.querySelector('[data-action=opt-undo]'));
  if(entry==='作品库'){
    w.location.hash='library';await until(()=>doc.querySelector('.gallery-grid'));
    doc.querySelector(`[data-action=work-menu][data-id="${reused.id}"]`).click();click('use-work');
  }else{
    w.location.hash='square';await until(()=>doc.querySelector('[data-action=square-reuse]'));click('square-reuse');
  }
  await until(()=>doc.querySelector('#prompt')&&w.location.hash==='#create');
  assert.equal(doc.querySelector('#prompt').value,reused.prompt);assert.equal(app.getState().references.length,0);assert.equal(app.getState().drawing,false);
  assert.equal(doc.querySelector('.reference-list'),null);assert.equal(doc.querySelector('#mask'),null);assert.equal(doc.querySelector('[data-action=opt-undo]'),null);
  assert.match(doc.querySelector('#toast').textContent,/已清除 2 张旧参考图/);assert.deepEqual(revoked,['blob:旧参考图 A.png','blob:旧参考图 B.png']);
  assert.equal(calls.filter(row=>row.path==='/api/tasks'&&row.init.method==='POST').length,0);
  await app.generate();
  let input=JSON.parse(calls.filter(row=>row.path==='/api/tasks'&&row.init.method==='POST').at(-1).init.body);
  assert.equal(input.mode,'generate');assert.equal(input.prompt,reused.prompt.trim());assert.equal(input.images,undefined);assert.equal(input.mask,undefined);assert.equal(input.parentId,null);assert.equal(input.outputFormat,format);assert.equal(input.complexity,'medium');assert.equal(prepared.length,0);
  if(format==='gif'){assert.equal(input.frameCount,6);assert.equal(input.frameDurationMs,160);}else assert.equal(input.size,'1536x1024');
  await w.handleFiles([new w.File(['new'],'新参考图.png',{type:'image/png'})]);
  assert.match(doc.querySelector('.reference-list').textContent,/新参考图.png/);
  await app.generate();input=JSON.parse(calls.filter(row=>row.path==='/api/tasks'&&row.init.method==='POST').at(-1).init.body);
  assert.equal(input.mode,'edit');assert.deepEqual(input.images,['data:image/png;base64,new-reference']);assert.equal(input.mask,undefined);assert.equal(input.parentId,null);
  assert.deepEqual(prepared,[{sources:['blob:新参考图.png'],mask:null}]);
});

for(const pending of ['读取参考图','提交任务'])test(`广场在${pending}期间不复用，完成后可以复用`,async t=>{
  let release;
  const {w,app}=setup(t,{withCommunity:true,handler:async(path,init)=>{
    if(path==='/api/square')return Response.json({posts:[{...works[1],author:'作者'}],cursor:null});
    if(path==='/api/tasks'&&init.method==='POST')return new Promise(resolve=>{release=()=>{const input=JSON.parse(init.body);resolve(Response.json({task:{...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]}}));};});
  }});
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();
  w.location.hash='square';await until(()=>w.document.querySelector('[data-action=square-reuse]'));
  w.location.hash='create';await until(()=>w.document.querySelector('#prompt'));
  const original=app.getState().prompt;
  w.URL.createObjectURL=()=> 'blob:pending-reference';w.URL.revokeObjectURL=()=>{};
  w.loadImage=()=>new Promise(resolve=>{release=()=>resolve({naturalWidth:100,naturalHeight:100});});
  const operation=pending==='读取参考图'?w.handleFiles([new w.File(['a'],'原参考图.png',{type:'image/png'})]):app.generate();
  await until(()=>release);
  w.location.hash='square';await until(()=>w.document.querySelector('[data-action=square-reuse]'));
  w.document.querySelector('[data-action=square-reuse]').click();await tick();
  assert.equal(app.getState().prompt,original);assert.equal(w.location.hash,'#square');
  release();await operation;
  if(pending==='读取参考图')assert.equal(app.getState().references.length,1);
  w.document.querySelector('[data-action=square-reuse]').click();await until(()=>w.document.querySelector('#prompt'));
  assert.equal(app.getState().prompt,works[1].prompt);assert.equal(app.getState().references.length,0);
});

test('预览中复用上传图描述会清理参考图并保留当前生成参数；无参考图时也可复用',async t=>{
  const {w,app}=setup(t);await until(()=>w.document.querySelector('.workspace'));
  w.URL.createObjectURL=()=> 'blob:uploaded';w.URL.revokeObjectURL=()=>{};
  w.loadImage=async()=>({naturalWidth:100,naturalHeight:100});
  await w.handleFiles([new w.File(['a'],'上传图.png',{type:'image/png'})]);
  w.location.hash='edit';await until(()=>w.document.querySelector('[data-action=preview-source]'));
  const before=app.getState();w.document.querySelector('.expand-btn').click();w.document.querySelector('[data-action=use-work]').click();
  await until(()=>w.document.querySelector('[href="#create"].active'));
  const after=app.getState();assert.equal(after.prompt,before.prompt);assert.equal(after.references.length,0);
  for(const key of ['ratio','quality','complexity','count','selectedModel','outputFormat'])assert.equal(after[key],before[key]);
  w.document.querySelector('.expand-btn').click();w.document.querySelector('[data-action=use-work]').click();
  assert.equal(app.getState().references.length,0);assert.equal(w.document.querySelector('#modal').open,false);
  assert.match(w.document.querySelector('#toast').textContent,/描述已填入/);
});

const draftKey=drafts.DRAFT_PREFIX+user.id;
const inputValue=(w,selector,value,event='input')=>{const el=w.document.querySelector(selector);assert.ok(el,selector);el.value=value;el.dispatchEvent(new w.Event(event,{bubbles:true}));};
const storageSnapshot=w=>Object.fromEntries(Array.from({length:w.localStorage.length},(_,i)=>{const key=w.localStorage.key(i);return [key,w.localStorage.getItem(key)];}));

test('草稿刷新后显式恢复完整提示词、自定义尺寸、数量、质量和思考强度',async t=>{
  const {w}=setup(t);await until(()=>w.document.querySelector('.workspace'));await tick();
  assert.equal(w.localStorage.getItem(draftKey),null,'未改动初始页面不创建草稿');
  inputValue(w,'#prompt','\n第一行 <script>不可执行</script>\n第二行');
  inputValue(w,'#resolution-main','custom','change');
  w.document.querySelector('[data-dimension-lock]').click();
  inputValue(w,'#width-main','1600');inputValue(w,'#height-main','1280');
  inputValue(w,'#count-main','4');inputValue(w,'#quality-main','极精细','change');inputValue(w,'#complexity-main','medium','change');
  w.dispatchEvent(new w.Event('pagehide'));
  const restored=setup(t,{storage:storageSnapshot(w)});await until(()=>restored.w.document.querySelector('[data-action=restore-draft]'));
  assert.notEqual(restored.w.document.querySelector('#prompt').value,'\n第一行 <script>不可执行</script>\n第二行');
  assert.ok(restored.w.document.querySelector('.workspace').hasAttribute('inert'));
  restored.w.document.querySelector('[data-action=restore-draft]').click();await tick();
  const state=restored.app.getState();assert.equal(state.prompt,'\n第一行 <script>不可执行</script>\n第二行');
  assert.equal(state.ratio,'custom');assert.equal(state.resolution,'custom');assert.equal(state.customWidth,1600);assert.equal(state.customHeight,1280);assert.equal(state.count,4);assert.equal(state.quality,'极精细');assert.equal(state.complexity,'medium');assert.equal(state.selectedModel,models[0].id);
  assert.equal(restored.w.document.querySelector('[data-dimension-lock]').checked,false);
  assert.equal(restored.w.document.querySelector('.workspace').hasAttribute('inert'),false);
  assert.equal(restored.w.document.querySelector('script'),null);
});

test('GIF 草稿恢复帧数和时长，跨页面浏览不会丢失编辑模式',async t=>{
  const {w}=setup(t);await until(()=>w.document.querySelector('.workspace'));await tick();
  inputValue(w,'#prompt','循环的波浪');w.document.querySelector('[data-option=outputFormat][data-value=gif]').click();
  inputValue(w,'#gif-frames-main','12');inputValue(w,'#gif-delay-main','340');
  w.location.hash='edit';await until(()=>w.document.querySelector('[href="#edit"].active'));
  w.location.hash='library';await until(()=>w.document.querySelector('.gallery-grid'));w.dispatchEvent(new w.Event('pagehide'));
  const restored=setup(t,{storage:storageSnapshot(w)});await until(()=>restored.w.document.querySelector('[data-action=restore-draft]'));
  restored.w.document.querySelector('[data-action=restore-draft]').click();await tick();
  const state=restored.app.getState();assert.equal(state.outputFormat,'gif');assert.equal(state.frameCount,12);assert.equal(state.frameDurationMs,340);assert.equal(restored.w.location.hash,'#edit');
  assert.equal(state.references.length,0);assert.ok(state.missingReferences>0);assert.match(restored.w.document.querySelector('#draft-notice').textContent,/重新选择参考图/);
  await restored.app.generate();assert.equal(restored.calls.filter(row=>row.path==='/api/tasks'&&row.init.method==='POST').length,0);
  const stored=restored.w.localStorage.getItem(draftKey);assert.doesNotMatch(stored,/sample.jpg|sourceWorkId|data:image/);
});

test('放弃草稿和编辑模式清空重置后，后台刷新与再次进入不会重新保存旧稿',async t=>{
  const {w,app}=setup(t);await until(()=>w.document.querySelector('.workspace'));await tick();inputValue(w,'#prompt','应该删除的旧稿');await tick();
  const storage=storageSnapshot(w),restored=setup(t,{storage});await until(()=>restored.w.document.querySelector('[data-action=discard-draft]'));
  restored.w.document.querySelector('[data-action=discard-draft]').click();await tick();restored.app.render();restored.w.dispatchEvent(new restored.w.Event('pagehide'));
  assert.equal(restored.w.localStorage.getItem(draftKey),null);
  const discarded=setup(t,{storage:storageSnapshot(restored.w)});await until(()=>discarded.w.document.querySelector('.workspace'));assert.equal(discarded.app.getState().pendingDraft,null);
  w.location.hash='edit';await until(()=>w.document.querySelector('[href="#edit"].active'));
  w.document.querySelector('[data-action=new]').click();await tick();app.render();w.dispatchEvent(new w.Event('pagehide'));
  assert.equal(w.localStorage.getItem(draftKey),null);assert.equal(app.getState().prompt,'');
  inputValue(w,'#prompt','重置后的新稿');await tick();assert.match(w.localStorage.getItem(draftKey),/重置后的新稿/);assert.doesNotMatch(w.localStorage.getItem(draftKey),/应该删除/);
});

test('账户退出、切换及重新登录隔离内存与本地草稿，不使用另一账户的参数',async t=>{
  let sessionUser=user;
  const {w,app}=setup(t,{handler:async path=>path==='/api/session'?Response.json({authenticated:true,role:'member',user:sessionUser}):null});
  await until(()=>w.document.querySelector('.workspace'));inputValue(w,'#prompt','账户 A 私有描述');inputValue(w,'#count-main','7');inputValue(w,'#image-model',models[1].id,'change');await tick();
  sessionUser={...user,id:'another-user',displayName:'账户 B'};await app.initialize();
  assert.notEqual(app.getState().prompt,'账户 A 私有描述');assert.equal(app.getState().count,1);assert.equal(app.getState().selectedModel,models[0].id);assert.equal(app.getState().pendingDraft,null);
  inputValue(w,'#prompt','账户 B 私有描述');await tick();app.resetSession();
  assert.notEqual(app.getState().prompt,'账户 B 私有描述');assert.equal(app.getState().selectedModel,'');
  sessionUser=user;await app.initialize();assert.ok(w.document.querySelector('[data-action=restore-draft]'));w.document.querySelector('[data-action=restore-draft]').click();
  assert.equal(app.getState().prompt,'账户 A 私有描述');assert.equal(app.getState().count,7);assert.equal(app.getState().selectedModel,models[1].id);
  assert.doesNotMatch(w.document.querySelector('#draft-notice').textContent,/账户 B 私有描述/);
  assert.match(w.localStorage.getItem(drafts.DRAFT_PREFIX+'another-user'),/账户 B 私有描述/);
});

test('损坏模型与参数恢复为当前能力的有效值，并显示回退说明',async t=>{
  const raw={prompt:'继续这幅图',selectedModel:'removed-model',mode:'create',ratio:'custom',customWidth:17,customHeight:2,resolution:'bad',count:99,quality:'不存在',complexity:'invalid',outputFormat:'gif',frameCount:50,frameDurationMs:0,referenceCount:2};
  const {w,app,calls}=setup(t,{storage:{[draftKey]:JSON.stringify({version:1,values:raw})}});await until(()=>w.document.querySelector('[data-action=restore-draft]'));w.document.querySelector('[data-action=restore-draft]').click();
  const state=app.getState();assert.equal(state.prompt,raw.prompt);assert.equal(state.selectedModel,models[0].id);assert.equal(state.ratio,'3:2');assert.equal(state.count,1);assert.equal(state.quality,'快速');assert.equal(state.complexity,'high');assert.equal(state.frameCount,9);
  assert.match(w.document.querySelector('#draft-notice').textContent,/原模型已不可用/);assert.match(w.document.querySelector('#draft-notice').textContent,/自定义尺寸无效/);assert.match(w.document.querySelector('#draft-notice').textContent,/GIF 参数无效/);
  await app.generate();assert.equal(calls.filter(row=>row.init.method==='POST').length,0);
  w.document.querySelector('[data-action=forget-references]').click();await tick();assert.equal(app.getState().missingReferences,0);assert.doesNotMatch(w.document.querySelector('#draft-notice').textContent,/重新选择参考图/);
});

test('本地存储被禁用或内容损坏不阻断进入、编辑与提交',async t=>{
  for(const config of [{storageError:true},{storage:{[draftKey]:'{broken'}},{storage:{[draftKey]:'{"version":99,"values":{}}'}}]){
    const {w,app,calls}=setup(t,{...config,handler:async(path,init)=>path==='/api/tasks'&&init.method==='POST'?Response.json({task:{id:'storage-failure-task',state:'running',workIds:[]}}):null});
    await until(()=>w.document.querySelector('.workspace'));assert.match(w.document.querySelector('#draft-notice').textContent,/本地草稿无法读取/);
    inputValue(w,'#prompt','存储故障仍可创作');await tick();await app.generate();assert.equal(calls.filter(row=>row.path==='/api/tasks'&&row.init.method==='POST').length,1);
  }
});

test('待恢复期间从作品库主动编辑图片，使用新输入而非旧草稿',async t=>{
  const {w,app}=setup(t,{storage:{[draftKey]:JSON.stringify({version:1,values:{prompt:'待处理的旧稿'}})}});
  await until(()=>w.document.querySelector('[data-action=restore-draft]'));w.location.hash='library';await until(()=>w.document.querySelector('.gallery-grid'));
  w.document.querySelector('.artwork-open').click();w.document.querySelector('[data-action=edit-work]').click();await until(()=>w.location.hash==='#edit');await tick();
  assert.equal(app.getState().pendingDraft,null);assert.equal(app.getState().references.length,1);assert.match(app.getState().prompt,/保留主体和构图/);assert.doesNotMatch(w.localStorage.getItem(draftKey),/待处理的旧稿/);
});

test('待恢复的本地草稿被带入替换后，撤销还原待恢复状态和存储原稿',async t=>{
  const first=setup(t);await until(()=>first.w.document.querySelector('.workspace'));await tick();
  inputValue(first.w,'#prompt','尚未恢复的原始草稿');inputValue(first.w,'#count-main','4');await tick();
  const {w,app}=setup(t,{storage:storageSnapshot(first.w)});await until(()=>w.document.querySelector('[data-action=restore-draft]'));
  const original=w.localStorage.getItem(draftKey);app.useFactoryPrompt(handoffValue());
  assert.match(w.document.querySelector('#modal').textContent,/待恢复的本地草稿也将替换/);
  w.document.querySelector('[data-action=close-modal]').click();assert.equal(w.localStorage.getItem(draftKey),original);
  confirmHandoff(w,app);await tick();assert.equal(app.getState().pendingDraft,null);assert.equal(JSON.parse(w.localStorage.getItem(draftKey)).values.prompt,'工厂提示词');
  app.undoFactoryHandoff();await tick();assert.equal(w.localStorage.getItem(draftKey),original);assert.ok(w.document.querySelector('[data-action=restore-draft]'));
  const reloaded=setup(t,{storage:storageSnapshot(w)});await until(()=>reloaded.w.document.querySelector('[data-action=restore-draft]'));
  reloaded.w.document.querySelector('[data-action=restore-draft]').click();assert.equal(reloaded.app.getState().prompt,'尚未恢复的原始草稿');assert.equal(reloaded.app.getState().count,4);
});

test('已恢复草稿的缺图提示随撤销恢复，撤销后的文本与参数继续保存',async t=>{
  const first=setup(t);await until(()=>first.w.document.querySelector('.workspace'));await tick();
  inputValue(first.w,'#prompt','需要重新选择参考图的草稿');inputValue(first.w,'#count-main','2');
  first.app.getState().references.push({id:'reference-to-reselect',url:'/old.png'});first.w.dispatchEvent(new first.w.Event('pagehide'));
  const {w,app}=setup(t,{storage:storageSnapshot(first.w)});await until(()=>w.document.querySelector('[data-action=restore-draft]'));
  w.document.querySelector('[data-action=restore-draft]').click();assert.equal(app.getState().missingReferences,1);
  confirmHandoff(w,app);await tick();assert.equal(app.getState().missingReferences,0);
  app.undoFactoryHandoff();await tick();assert.equal(app.getState().missingReferences,1);assert.match(w.document.querySelector('#draft-notice').textContent,/重新选择参考图/);
  const saved=JSON.parse(w.localStorage.getItem(draftKey)).values;assert.equal(saved.prompt,'需要重新选择参考图的草稿');assert.equal(saved.count,2);assert.equal(saved.referenceCount,1);
});

for(const entry of ['作品库','广场'])for(const recovered of [false,true])test(`${entry}复用替换${recovered?'已恢复':'待恢复'}草稿，刷新后不再要求旧参考图`,async t=>{
  const values={prompt:'旧草稿描述',selectedModel:models[0].id,mode:'edit',ratio:'3:2',lastRatio:'3:2',resolution:'standard',customWidth:1536,customHeight:1024,quality:'快速',complexity:'high',count:1,outputFormat:'jpeg',frameCount:9,frameDurationMs:200,referenceCount:2};
  const {w,app,calls}=setup(t,{withCommunity:true,storage:{[draftKey]:JSON.stringify({version:1,values})},handler:async(path,init)=>{
    if(path==='/api/square')return Response.json({posts:[{...works[1],author:'作者'}],cursor:null});
    if(path==='/api/tasks'&&init.method==='POST'){const input=JSON.parse(init.body);return Response.json({task:{...input,id:input.requestId,state:'running',started:Date.now(),workIds:[]}});}
  }});
  await until(()=>w.document.querySelector('[data-action=restore-draft]'));
  if(recovered){w.document.querySelector('[data-action=restore-draft]').click();assert.equal(app.getState().missingReferences,2);}
  w.location.hash=entry==='作品库'?'library':'square';
  if(entry==='作品库'){
    await until(()=>w.document.querySelector('.artwork-open'));w.document.querySelector('.artwork-open').click();w.document.querySelector('[data-action=use-work]').click();
  }else{
    await until(()=>w.document.querySelector('[data-action=square-reuse]'));w.document.querySelector('[data-action=square-reuse]').click();
  }
  w.dispatchEvent(new w.Event('pagehide'));
  assert.equal(app.getState().pendingDraft,null);assert.equal(app.getState().missingReferences,0);assert.equal(app.getState().references.length,0);
  assert.equal(w.document.querySelector('.workspace').hasAttribute('inert'),false);assert.doesNotMatch(w.document.querySelector('#draft-notice').textContent,/重新选择参考图/);
  const saved=JSON.parse(w.localStorage.getItem(draftKey)).values;
  assert.equal(saved.prompt,works[1].prompt);assert.equal(saved.mode,'create');assert.equal(saved.referenceCount,0);
  await app.generate();const sent=JSON.parse(calls.find(row=>row.path==='/api/tasks'&&row.init.method==='POST').init.body);
  assert.equal(sent.mode,'generate');assert.equal(sent.images,undefined);
  const reload=setup(t,{storage:storageSnapshot(w)});await until(()=>reload.w.document.querySelector('[data-action=restore-draft]'));
  reload.w.document.querySelector('[data-action=restore-draft]').click();
  assert.equal(reload.app.getState().prompt,works[1].prompt);assert.equal(reload.app.getState().missingReferences,0);assert.equal(reload.w.location.hash,'#create');
});

// jsdom 不提供像素画布；用可序列化的小画布模拟重设尺寸、绘制与蒙版转换。
function mockEditCanvas(w){
  const buffers=new WeakMap(),prototype=w.HTMLCanvasElement.prototype;
  const pixels=canvas=>{if(!buffers.has(canvas))buffers.set(canvas,new Uint8ClampedArray(canvas.width*canvas.height*4));return buffers.get(canvas);};
  for(const key of ['width','height']){
    const descriptor=Object.getOwnPropertyDescriptor(prototype,key);
    Object.defineProperty(prototype,key,{...descriptor,set(value){descriptor.set.call(this,value);buffers.delete(this);}});
  }
  prototype.getContext=function(){const canvas=this;return {
    beginPath(){},moveTo(){},lineTo(){},stroke(){pixels(canvas)[3]=122;},
    clearRect(){pixels(canvas).fill(0);},
    drawImage(image){buffers.set(canvas,new Uint8ClampedArray(image.pixels||pixels(image)));},
    getImageData(){return {data:pixels(canvas).slice()};},
    putImageData(image){buffers.set(canvas,image.data.slice());}
  };};
  prototype.toDataURL=function(){return 'data:image/png;base64,'+Buffer.from(JSON.stringify([...pixels(this)])).toString('base64');};
  prototype.setPointerCapture=()=>{};
  prototype.getBoundingClientRect=()=>({left:0,top:0,width:4,height:3});
  for(const [key,value] of Object.entries({naturalWidth:4,naturalHeight:3,complete:true}))Object.defineProperty(w.HTMLImageElement.prototype,key,{configurable:true,get:()=>value});
  w.blobDataURL=async blob=>'data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
  w.loadImage=async data=>({naturalWidth:4,naturalHeight:3,pixels:JSON.parse(Buffer.from(data.split(',')[1],'base64').toString())});
  return {
    original:'data:image/png;base64,'+Buffer.from(JSON.stringify(Array(48).fill(255))).toString('base64'),
    paint(){const canvas=w.document.querySelector('#mask');canvas.onpointerdown({pointerId:1,clientX:1,clientY:1});canvas.onpointerup();return canvas.toDataURL();},
    empty(){return [...w.document.querySelector('#mask').getContext('2d').getImageData().data].every(value=>value===0);}
  };
}
async function enterArea(w){
  w.document.querySelector('[data-action=continue-edit]').click();
  await until(()=>w.document.querySelector('.edit-toolbar'));
  w.document.querySelector('[data-action=edit-area]').click();
}

test('局部编辑普通重绘、重复涂选和模式切换保留像素，主动清除才清空',async t=>{
  const {w,app}=setup(t),canvas=mockEditCanvas(w);
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();await enterArea(w);
  const painted=canvas.paint();
  app.render();assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
  w.document.querySelector('[data-action=edit-area]').click();assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
  const model=w.document.querySelector('#image-model');model.value=models[1].id;model.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
  for(const action of ['edit-whole','preview-result','preview-source']){
    w.document.querySelector('[data-action='+action+']').click();w.document.querySelector('[data-action=edit-area]')?.click();
  }
  assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
  w.document.querySelector('[data-action=clear-mask]').click();assert.equal(canvas.empty(),true);
  app.render();assert.equal(canvas.empty(),true);
});

test('原图读取失败及接口明确拒绝均恢复涂选，手动重试发送相同蒙版',async t=>{
  let readFails=true,reject=true;const rows=[],inputs=[];
  const {w,app,calls}=setup(t,{handler:async(path,init)=>{
    if(path==='/sample.jpg')return readFails?new Response('',{status:404}):new Response(Buffer.from(canvas.original.split(',')[1],'base64'),{headers:{'Content-Type':'image/png'}});
    if(path==='/api/tasks'&&init.method==='POST'){
      const input=JSON.parse(init.body);inputs.push(input);
      if(reject)return Response.json({error:{code:'task_limit',message:'任务接口明确拒绝'}},{status:409});
      const task={...input,id:input.requestId,state:'queued',workIds:[]};rows.push(task);return Response.json({task});
    }
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }}),canvas=mockEditCanvas(w);
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();await enterArea(w);
  const painted=canvas.paint();await app.generate();
  const assertRestored=()=>{assert.equal(app.getState().drawing,true);assert.ok(w.document.querySelector('[data-action=edit-area].selected'));assert.equal(w.document.querySelector('#mask').toDataURL(),painted);assert.equal(w.document.querySelector('.loading-overlay'),null);};
  assertRestored();assert.match(w.document.querySelector('#prompt-error').textContent,/原图无法读取/);assert.equal(inputs.length,0);
  readFails=false;await app.generate();assertRestored();assert.match(w.document.querySelector('#prompt-error').textContent,/明确拒绝/);assert.equal(inputs.length,1);
  assert.equal(inputs[0].mode,'edit');assert.ok(inputs[0].mask);
  const mask=JSON.parse(Buffer.from(inputs[0].mask.split(',')[1],'base64').toString());assert.equal(mask[3],0);assert.equal(mask[7],255);
  reject=false;await app.generate();assert.equal(inputs.length,2);assert.equal(inputs[1].mask,inputs[0].mask);assert.equal(inputs[1].images[0],inputs[0].images[0]);
  assert.equal(w.document.querySelector('#prompt-error').textContent,'');assert.equal(app.getState().drawing,false);assert.equal(app.taskCenter.snapshot().activeCount,1);
  assert.equal(calls.filter(row=>row.init?.method==='POST').length,2);
});

test('更换或移除主图立即清除旧选区，增删辅助参考图保留选区',async t=>{
  const {w,app}=setup(t),canvas=mockEditCanvas(w);
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();await enterArea(w);
  const painted=canvas.paint(),primary=app.getState().references[0].id;
  w.URL.createObjectURL=()=>canvas.original;w.URL.revokeObjectURL=()=>{};
  await w.handleFiles([new w.File(['image'],'辅助.png',{type:'image/png'})]);
  assert.equal(app.getState().drawing,true);assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
  w.document.querySelectorAll('[data-action=remove-upload]')[1].click();assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
  await w.handleFiles([new w.File(['image'],'新主图.png',{type:'image/png'})]);
  w.document.querySelectorAll('[data-action=reference-primary]')[1].click();assert.equal(app.getState().drawing,false);
  w.document.querySelector('[data-action=reference-primary][data-id="'+primary+'"]').click();
  w.document.querySelector('[data-action=edit-area]').click();assert.equal(canvas.empty(),true);
  canvas.paint();w.document.querySelectorAll('[data-action=remove-upload]')[0].click();
  w.document.querySelector('[data-action=edit-area]').click();assert.equal(canvas.empty(),true);
  canvas.paint();w.document.querySelector('[data-action=new]').click();assert.equal(app.getState().references.length,0);assert.equal(app.getState().drawing,false);
});

for(const accepted of [false,true])test(`局部编辑提交响应丢失${accepted?'但查询确认成功':'且尚未确认'}时不自动重提`,async t=>{
  const rows=[];let submitted;
  const {w,app,calls}=setup(t,{handler:async(path,init)=>{
    if(path==='/sample.jpg')return new Response(Buffer.from(canvas.original.split(',')[1],'base64'),{headers:{'Content-Type':'image/png'}});
    if(path==='/api/tasks'&&init.method==='POST'){
      submitted=JSON.parse(init.body);if(accepted)rows.push({...submitted,id:submitted.requestId,state:'running',workIds:[]});throw new TypeError('Failed to fetch');
    }
    if(path==='/api/tasks')return Response.json({tasks:structuredClone(rows)});
  }}),canvas=mockEditCanvas(w);
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();await enterArea(w);
  const painted=canvas.paint();await app.generate();await app.taskCenter.refresh();
  assert.ok(submitted?.mask,w.document.querySelector('#prompt-error').textContent);assert.equal(calls.filter(row=>row.init?.method==='POST').length,1);assert.equal(app.getState().drawing,false);
  if(accepted){assert.match(w.document.querySelector('#toast').textContent,/已确认/);assert.equal(app.taskCenter.snapshot().activeCount,1);}
  else assert.match(w.document.querySelector('#prompt-error').textContent,/避免重复生成/);
  w.document.querySelector('[data-action=preview-source]').click();w.document.querySelector('[data-action=edit-area]').click();assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
});

test('原图延迟加载或重试加载时初始化画布，旧预览回调不清空已有像素',async t=>{
  const {w,app}=setup(t),canvas=mockEditCanvas(w);let width=0;
  Object.defineProperty(w.HTMLImageElement.prototype,'naturalWidth',{configurable:true,get:()=>width});
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();await enterArea(w);
  const stale=w.document.querySelector('.preview-image');
  app.render();const image=w.document.querySelector('.preview-image');
  width=4;image.dispatchEvent(new w.Event('load'));const painted=canvas.paint();
  stale.dispatchEvent(new w.Event('load'));image.dispatchEvent(new w.Event('load'));app.render();
  assert.equal(w.document.querySelector('#mask').width,4);assert.equal(w.document.querySelector('#mask').height,3);
  assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
});

test('工厂撤销恢复主图蒙版后，提交被拒仍保留原选区',async t=>{
  let submitted;
  const {w,app}=setup(t,{handler:async(path,init)=>{
    if(path==='/sample.jpg')return new Response(Buffer.from(canvas.original.split(',')[1],'base64'),{headers:{'Content-Type':'image/png'}});
    if(path==='/api/tasks'&&init.method==='POST'){submitted=JSON.parse(init.body);return Response.json({error:{code:'task_limit',message:'模拟提交拒绝'}},{status:409});}
  }}),canvas=mockEditCanvas(w);
  await until(()=>w.document.querySelector('.workspace'));await app.taskCenter.refresh();await enterArea(w);
  const painted=canvas.paint(),primary=app.getState().references[0].id;
  confirmHandoff(w,app);app.undoFactoryHandoff();
  assert.equal(app.getState().editMask.sourceId,primary);assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
  await app.generate();assert.ok(submitted.mask);assert.equal(app.getState().drawing,true);assert.equal(w.document.querySelector('#mask').toDataURL(),painted);
});

test('提示词编辑稿在栏目切换后保留，退出再登录其他账户后清空',async t=>{
  const {factoryFixture}=await import('../scripts/factory-fixture.mjs');let account=user;
  const record=()=>({...structuredClone(factoryFixture),analysis:{title:'账户反推记录',prompt:account.id+' 原始结果',recommendations:factoryFixture.analysis.recommendations}});
  const {w}=setup(t,{handler:async(path,init)=>{
    if(path==='/api/session'&&init.method==='DELETE'){account=null;return Response.json({});}
    if(path==='/api/auth/login'){account={...user,id:'another-user',displayName:'另一账户'};return Response.json({authenticated:true,user:account,role:'member'});}
    if(path==='/api/prompt-factory')return Response.json({config:{model:'gpt-6-luna',effort:'max'},tasks:[record()]});
    if(path==='/api/prompt-factory/'+factoryFixture.id)return Response.json(record());
  }});
  await until(()=>w.document.querySelector('.workspace'));w.location.hash='factory';await until(()=>w.document.querySelector('#factory-prompt'));
  const el=w.document.querySelector('#factory-prompt');el.value='仅属于旧账户的编辑';el.dispatchEvent(new w.Event('input',{bubbles:true}));
  w.location.hash='create';await until(()=>w.document.querySelector('.workspace'));w.location.hash='factory';await until(()=>w.document.querySelector('#factory-prompt'));
  assert.equal(w.document.querySelector('#factory-prompt').value,'仅属于旧账户的编辑');
  w.document.querySelector('[data-action=menu]').click();w.document.querySelector('[data-action=logout]').click();await until(()=>w.document.querySelector('#auth-form'));
  const form=w.document.querySelector('#auth-form');form.querySelector('[name=username]').value='another';form.querySelector('[name=password]').value='test-only-password';
  form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await until(()=>w.document.querySelector('#factory-prompt'));
  assert.equal(w.document.querySelector('#factory-prompt').value,'another-user 原始结果');
  assert.equal(w.document.querySelector('[data-action=factory-restore]').disabled,true);
  assert.doesNotMatch(w.document.body.textContent,/仅属于旧账户的编辑/);
});

test('预览留白按容器内框计算，横图与竖图完整显示且涂选容器保持同一比例',async t=>{
  const {w,app}=setup(t);await until(()=>w.document.querySelector('.preview-canvas'));
  const stage=w.document.querySelector('.preview-stage'),frame=w.document.querySelector('.preview-canvas'),img=frame.querySelector('img');
  stage.style.padding='26px';
  Object.defineProperties(stage,{clientWidth:{value:719,configurable:true},clientHeight:{value:527,configurable:true}});
  for(const [width,height] of [[1536,1024],[1024,1536]]){
    Object.defineProperties(img,{naturalWidth:{value:width,configurable:true},naturalHeight:{value:height,configurable:true}});
    frame.style.width='';app.setupPreviewFit();await until(()=>frame.style.width!=='');
    const displayedWidth=parseFloat(frame.style.width),displayedHeight=parseFloat(frame.style.height);
    assert.ok(displayedWidth<=667&&displayedHeight<=475);
    assert.ok(Math.abs(displayedWidth/displayedHeight-width/height)<.00001);
    assert.ok(Math.abs(Math.max(displayedWidth/667,displayedHeight/475)-1)<.00001);
  }
  Object.defineProperty(stage,'clientWidth',{value:40});frame.style.width='';app.setupPreviewFit();
  await until(()=>frame.style.width!=='');assert.equal(frame.style.width,'0px');assert.equal(frame.style.height,'0px');
});

test('生成数量摘要跟随真实输入，生图与独立反推名额分别展示',async t=>{
  const {w,app}=setup(t);await until(()=>w.document.querySelector('.workspace'));
  const field=w.document.querySelector('#count-main');field.value='4';field.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(w.document.querySelector('[data-generation-count]').textContent,'4 张图片');
  w.document.querySelector('[data-option=outputFormat][data-value=gif]').click();
  assert.equal(w.document.querySelector('[data-generation-count]').textContent,'4 段动图');
  const gifCount=w.document.querySelector('#count-main');gifCount.value='';gifCount.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(w.document.querySelector('[data-generation-count]').textContent,'生成数量待设置');
  for(let i=0;i<3;i++)app.taskCenter.add({id:'count-image-'+i,state:'running',count:1,workIds:[]});
  app.taskCenter.add({id:'count-analysis',kind:'analysis',state:'running',workIds:[]});
  assert.match(w.document.querySelector('.task-count').textContent,/3 \/ 3.*反推 1/);
  assert.equal(w.document.querySelector('.generate-btn').disabled,true);
  assert.match(w.document.querySelector('[data-action=tasks]').getAttribute('aria-label'),/4 个任务/);
});

test('普通创作和 Agent 整页互切不弹窗，三种布局保持同一选择、对话草稿与后台只读配置', async t => {
  const id = 'project-1234567890';
  const project = {
    id, title: '夏日画册', messages: [{ role: 'user', text: '生成四张图' }, { role: 'assistant', text: '请确认计划。' }],
    revision: 'revision-1', planVersion: 1, refs: [], settings: { imageModel: models[0].id, quality: 'high', autoReview: false },
    fees: { image: .85, chat: .03, review: .01 }, shots: works.map((work, i) => ({
      name: '画面 ' + (i + 1), prompt: work.prompt, current: work.id, ratio: '3:2', versions: [{ ...work, quality: 'high', timestamp: Date.now() }],
    })),
  };
  const { w, calls } = setup(t, { handler: path => {
    if (path === '/api/agent') return Response.json({ projects: [{ id }], config: { model: 'gpt-6-luna', effort: 'medium' } });
    if (path === '/api/agent/' + id) return Response.json(project);
  } });
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const ordinary = () => w.document.querySelector('#prompt');
  const studio = () => w.document.querySelector('#agent-studio')?.shadowRoot;
  await until(ordinary);
  ordinary().value = '普通创作未提交';
  ordinary().dispatchEvent(new w.Event('input', { bubbles: true }));
  w.document.querySelector('[data-action=agent-open]').click();
  await until(() => studio()?.querySelector('.node'));
  const root = studio(), find = selector => root.querySelector(selector);
  assert.equal(find('.view-switch .current').dataset.v, 'A');
  assert.equal(root.querySelectorAll('.node').length, 4);
  assert.equal(ordinary(), null);
  find('#words').value = 'Agent 未提交';
  find('#words').dispatchEvent(new w.Event('input', { bubbles: true }));
  find('.node[data-i="2"]').click();
  find('.view-switch [data-v=B]').click();
  assert.equal(find('.gallery-item.chosen').dataset.i, '2');
  assert.equal(find('#words').value, 'Agent 未提交');
  find('.view-switch [data-v=C]').click();
  assert.equal(find('.filmbtn.selected').dataset.i, '2');
  find('.inspecttabs [data-v=talk]').click();
  find('.dialogModel').click();
  await until(() => find('dialog[open] .readonly-model'));
  assert.match(find('.readonly-model').textContent, /gpt-6-luna.*medium/s);
  assert.equal(find('.readonly-model select'), null);
  find('dialog [data-act=close]').click();
  find('[data-act=standard]').click();
  await until(ordinary);
  assert.equal(ordinary().value, '普通创作未提交');
  assert.equal(w.document.querySelector('dialog[open]'), null);
  assert.equal(calls.filter(row => row.init.method === 'POST').length, 0);
});

test('拖动只改变指定版本的位置，双指缩放以触点为中心，一键整理恢复原布局', t => {
  const dom = new JSDOM('<div class="space"><div><svg></svg><button class="node" data-key="a"></button><button class="node" data-key="b"></button></div></div>');
  const w = dom.window, space = w.document.querySelector('.space'), canvas = createCanvas();
  t.after(() => { canvas.detach(); w.close(); });
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.HTMLElement.prototype.setPointerCapture = () => {};
  Object.defineProperties(space, { clientWidth: { value: 360 }, clientHeight: { value: 480 } });
  space.getBoundingClientRect = () => ({ left: 0, top: 0, width: 360, height: 480 });
  canvas.attach(space, canvasNodes([{ ratio: '4:5', current: 'b', versions: [{ id: 'a' }, { id: 'b', parentId: 'a' }] }]));
  const [a, b] = space.querySelectorAll('button'), links = space.querySelector('svg');
  const initial = [a.style.left, b.style.left, links.innerHTML];
  const touch = (el, type, id, x) => el.dispatchEvent(new w.PointerEvent(type, {
    pointerType: 'touch', pointerId: id, isPrimary: id === 1, bubbles: true, button: 0, clientX: x, clientY: 240,
  }));
  touch(a, 'pointerdown', 1, 50);
  touch(a, 'pointermove', 1, 85);
  touch(a, 'lostpointercapture', 1, 85);
  assert.equal(parseFloat(a.style.left), parseFloat(initial[0]) + 35);
  assert.equal(b.style.left, initial[1]);
  assert.notEqual(links.innerHTML, initial[2]);
  touch(space, 'pointerdown', 1, 130);
  touch(space, 'pointerdown', 2, 230);
  touch(space, 'pointermove', 1, 80);
  touch(space, 'pointermove', 2, 280);
  assert.equal(canvas.percent(), '200%');
  assert.equal(space.firstElementChild.style.transform, 'translate(0px,0px) scale(2)');
  canvas.fit();
  assert.equal(canvas.percent(), '100%');
  assert.deepEqual([a.style.left, b.style.left, links.innerHTML], initial);
});

test('对话画布同时显示历史版本，选图不改变采用状态，确认修改锁定方案底图', async t => {
  const id = 'project-versions-123456', posts = [];
  const versions = works.map((work, i) => ({ ...work, quality: 'high', prompt: '提示词 V' + (i + 1),
    parentId: i ? works[i === 3 ? 0 : i - 1].id : null, timestamp: Date.now() }));
  const shot = { name: '咖啡机宣传主视觉', current: versions[2].id, prompt: '咖啡机', ratio: '4:5', versions: versions.slice(0, 3) };
  const project = { id, title: '咖啡机海报', shots: [shot], refs: [], messages: [{ role: 'user', text: '做海报' }],
    revision: 'first', planVersion: 1, settings: { imageModel: models[0].id, quality: 'high' }, fees: { image: 0, chat: 0, review: 0 } };
  const { w, app } = setup(t, { handler: (path, init) => {
    if (path === '/api/agent') return Response.json({ projects: [{ id }], config: { model: 'gpt-6.2-sol', effort: 'medium' } });
    if (path === '/api/tasks' && project.activity) return Response.json({ tasks: [{ ...project.activity, revision: project.revision }] });
    if (path !== '/api/agent/' + id) return;
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      posts.push(body);
      if (body.action === 'message') {
        project.messages.push({ role: 'user', text: body.text, index: body.index, source: body.source });
        project.proposal = { index: 0, source: body.source, instruction: '背景换成餐厅' };
        project.revision = 'proposal';
      }
      if (body.action === 'edit') {
        project.proposal = null;
        project.run = { action: 'edit', config: { model: 'gpt-6.2-sol' }, jobs: [{ index: 0, kind: 'image', state: 'running' }] };
        project.activity = { id: 'task-edit', projectId: id, kind: 'agent', state: 'running', started: 1 };
        project.revision = 'editing';
      }
    }
    return Response.json(project);
  } });
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  await until(() => w.document.querySelector('[data-action=agent-open]'));
  w.document.querySelector('[data-action=agent-open]').click();
  const find = selector => w.document.querySelector('#agent-studio')?.shadowRoot.querySelector(selector);
  await until(() => find('.node'));
  assert.equal(find('.world').querySelectorAll('.node').length, 3);
  assert.equal(find('.wires').querySelectorAll('g').length, 2);
  assert.equal(find('.node.chosen').dataset.v, versions[2].id);
  assert.equal(find('.counttext').textContent, '1 个节点 · 3 个版本');
  find('.node').click();
  assert.match(find('.quote').textContent, /V1/);
  assert.equal(find('.node.chosen').dataset.v, versions[0].id);
  assert.equal(find('.node-status').closest('.node').dataset.v, versions[2].id);
  assert.equal(find('.canvas-foot [data-act=download]').dataset.v, versions[0].id);
  find('.canvas-foot [data-act=prompt]').click();
  assert.equal(find('#shotPrompt').value, versions[0].prompt);
  find('dialog [data-act=close]').click();
  find('[data-act=grid]').click();
  assert.equal(find('.compactgrid').children.length, 3);
  find('.view-switch [data-v=B]').click();
  assert.equal(find('.gallery').children.length, 1);
  assert.equal(find('.gallery img').getAttribute('src'), '/api/assets/' + shot.current);
  find('.view-switch [data-v=A]').click();
  find('[data-act=map]').click();
  assert.equal(find('.node.chosen').dataset.v, versions[0].id);
  assert.equal(posts.length, 0);
  find('#words').value = '改成餐厅';
  find('#words').dispatchEvent(new w.Event('input', { bubbles: true }));
  find('[data-act=send]').click();
  await until(() => find('[data-act=proposal]'));
  assert.equal(posts[0].source, versions[0].id);
  assert.equal(posts[0].index, 0);
  assert.match(find('.quality').textContent, /V1/);
  find(`.node[data-v="${versions[1].id}"]`).click();
  find('[data-act=proposal]').click();
  assert.equal(find('dialog .source-head img').getAttribute('src'), '/api/assets/' + versions[0].id);
  assert.equal(posts.length, 1);
  find('dialog [data-act=runEdit]').click();
  await until(() => find('.activity'));
  assert.equal(posts[1].source, versions[0].id);
  assert.equal(posts[1].confirm, true);
  shot.versions.push(versions[3]);
  shot.pending = versions[3].id;
  project.run.jobs[0].state = project.activity.state = 'done';
  project.revision = 'branch';
  await app.taskCenter.refresh();
  await until(() => find('.node-status.pending'));
  assert.equal(find('.world').querySelectorAll('.node').length, 4);
  assert.equal(find('.node.chosen').dataset.v, shot.pending);
  assert.match(find('.version-result').textContent, /V4 已生成.*基于 V1.*使用 V3/);
  assert.equal(find('dialog[open]'), null);
  assert.match(find('.quote').textContent, /V4/);
  find('.node.chosen').click();
  assert.match(find('.quote').textContent, /V4/);
  find('.canvas-foot [data-act=compare]').click();
  assert.match(find('.compare-stage').textContent, /V3.*V4/s);
  assert.equal(posts.length, 2);
});

test('节点候选数量联动预估，AI 推荐与手动勾选独立，连线摘要可查看来源与结果', async t => {
  const id = 'project-picks-123', posts = [];
  const versions = [{ ...works[0], quality: 'high' }, { ...works[1], parentId: works[0].id, changeSummary: '换成餐厅背景' }];
  const items = Array.from({ length: 10 }, (_, i) => ({ ...works[1], id: 'candidate-' + i, parentId: works[0].id }));
  const shot = { name: '海报', current: works[1].id, prompt: '海报', ratio: '3:2', versions };
  const project = { id, title: '测试候选', shots: [shot], messages: [{ role: 'user', text: '宣传海报' }],
    revision: 'first', planVersion: 1, refs: [], settings: { imageModel: models[0].id, quality: 'high' }, fees: { image: 0, chat: 0, review: 0 } };
  const { w } = setup(t, { handler: (path, init) => {
    if (path === '/api/agent') return Response.json({ projects: [{ id }], config: { model: 'gpt-6.2-sol', effort: 'medium' } });
    if (path !== '/api/agent/' + id) return;
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      posts.push(body);
      project.revision = body.action;
      if (body.action === 'reroll') shot.candidates = { id: 'batch-123', requested: 10, items };
      if (body.action === 'recommend') shot.candidates.recommendations = items.slice(1, 4).map(item => ({ id: item.id, reason: '光线自然' }));
      if (body.action === 'keep') {
        shot.versions.push(...items.filter(item => body.workIds.includes(item.id)));
        shot.current = body.current;
        delete shot.candidates;
      }
    }
    return Response.json(project);
  } });
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  await until(() => w.document.querySelector('[data-action=agent-open]'));
  w.document.querySelector('[data-action=agent-open]').click();
  const find = selector => w.document.querySelector('#agent-studio')?.shadowRoot.querySelector(selector);
  const action = name => find(`[data-act="${name}"]`).click();
  await until(() => find('.edge-note'));
  assert.equal(find('.edge-note').textContent, '换成餐厅背景');
  action('edge');
  assert.equal(find('.edge-images').querySelectorAll('img').length, 2);
  find('dialog .modal-head [data-act=close]').click();
  find('.node').click();
  action('reroll');
  assert.equal(find('#originalPrompt').value, versions[0].prompt);
  assert.equal(find('#originalPrompt').readOnly, true);
  assert.equal(find('#instruction'), null);
  const count = find('.output-count'), cost = find('#outputCost').textContent;
  assert.equal(count.options.length, 10);
  assert.equal(find('#autoRecommend').checked, true);
  assert.match(find('#recommendHint').textContent, /最多推荐 1 张/);
  count.value = '2';
  count.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(find('#recommendOption').hidden, true);
  count.value = '10';
  count.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(find('#recommendOption').hidden, false);
  assert.match(find('#recommendHint').textContent, /最多推荐 3 张/);
  find('#autoRecommend').click();
  assert.notEqual(find('#outputCost').textContent, cost);
  assert.equal(find('[data-act=runReroll]').textContent, '确认抽 10 张');
  assert.equal(posts.length, 0);
  action('runReroll');
  await until(() => find('.batch-node'));
  assert.equal(posts[0].count, 10);
  assert.equal(posts[0].autoRecommend, false);
  assert.equal(posts[0].source, versions[0].id);
  assert.equal(posts[0].instruction, undefined);
  assert.equal(posts[0].prompt, undefined);
  find('.batch-node').click();
  assert.equal(find('.pick-grid').children.length, 10);
  assert.equal(find('[data-act=keep]').disabled, true);
  action('togglePick');
  action('recommend');
  assert.match(find('dialog').textContent, /最多推荐 3 张/);
  assert.equal(posts.length, 1);
  action('runRecommend');
  await until(() => find('[data-act=usePicks]'));
  assert.equal(find('.pick-grid').querySelectorAll('[aria-pressed=true]').length, 1);
  assert.equal(find('.pick-grid').querySelectorAll('.pick-reason').length, 3);
  action('usePicks');
  assert.match(find('[data-act=keep]').textContent, /4 张/);
  const primary = find('#primaryPick');
  primary.value = items[1].id;
  primary.dispatchEvent(new w.Event('change', { bubbles: true }));
  action('keep');
  await until(() => find('.world')?.querySelectorAll('.node').length === 6);
  assert.deepEqual(posts.map(post => post.action), ['reroll', 'recommend', 'keep']);
  assert.equal(posts[2].summarize, true);
  assert.equal(posts[2].current, items[1].id);
  assert.equal(find('.node.chosen').dataset.v, items[1].id);
  assert.equal(find('.world').querySelectorAll('.edge-note.unsummarized').length, 4);
});

test('默认同词抽卡自动展示推荐，不点推荐按钮、不自动勾选或采用', async t => {
  const id = 'project-auto-picks', posts = [];
  const shot = { name: '主图', current: works[0].id, ratio: '3:2', prompt: '海报', versions: [{ ...works[0], quality: 'high' }] };
  const project = { id, title: '自动选图', shots: [shot], messages: [{ role: 'user', text: '海报' }], planVersion: 1,
    revision: 'old', refs: [], settings: { imageModel: models[0].id, quality: 'high' }, fees: { image: 0, chat: 0, review: 0 } };
  const { w, app } = setup(t, { handler: (path, init) => {
    if (path === '/api/agent') return Response.json({ projects: [{ id }], config: { model: 'gpt-6.2-sol', effort: 'medium' } });
    if (path === '/api/tasks' && project.activity) return Response.json({ tasks: [{ ...project.activity, revision: project.revision }] });
    if (path !== '/api/agent/' + id) return;
    if (init.method === 'POST') {
      posts.push(JSON.parse(init.body));
      project.run = { action: 'reroll', config: { model: 'gpt-6.2-sol' }, jobs: [
        { index: 0, kind: 'image', state: 'running', count: 3 }, { index: 0, kind: 'recommend', state: 'blocked' },
      ] };
      project.activity = { id: 'auto-select', projectId: id, kind: 'agent', state: 'running', started: 1 };
      project.revision = 'image';
    }
    return Response.json(project);
  } });
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  await until(() => w.document.querySelector('[data-action=agent-open]'));
  w.document.querySelector('[data-action=agent-open]').click();
  const find = selector => w.document.querySelector('#agent-studio')?.shadowRoot.querySelector(selector);
  await until(() => find('.node'));
  find('.canvas-foot [data-act=reroll]').click();
  assert.equal(find('#autoRecommend').checked, true);
  find('[data-act=runReroll]').click();
  await until(() => find('.activity'));
  assert.equal(posts[0].autoRecommend, true);
  shot.candidates = { id: 'auto-3', requested: 3, items: works.slice(1) };
  project.run.jobs[0].state = 'done';
  project.run.jobs[1].state = 'running';
  project.revision = 'picking';
  await app.taskCenter.refresh();
  await until(() => find('dialog[open] .pick-intro'));
  assert.match(find('.pick-intro').textContent, /正在比较/);
  assert.equal(find('[data-act=recommend]'), null);
  assert.equal(find('[data-act=keep]').disabled, true);
  shot.candidates.recommendations = [{ id: works[1].id, reason: '主体清晰' }];
  project.activity.state = project.run.jobs[1].state = 'done';
  project.revision = 'picked';
  await app.taskCenter.refresh();
  await until(() => find('dialog[open] .pick-reason'));
  assert.equal(find('.pick-reason').textContent, '主体清晰');
  assert.equal(find('.pick-image[aria-pressed=true]'), null);
  assert.equal(find('.node.chosen').dataset.v, shot.current);
  assert.deepEqual(posts.map(item => item.action), ['reroll']);
});

async function parameterStudio(t, shots, extra={}) {
  const id = 'agent-parameter-project', posts = [];
  const project = { id, title: '海报', shots, messages: [{ role: 'user', text: '测试' }], planVersion: 1,
    revision: 'initial', refs: [], settings: { imageModel: models[0].id, quality: 'high' }, fees: { image: 0, chat: 0, review: 0 }, ...extra };
  const { w } = setup(t, { handler: (path, init) => {
    if (path === '/api/agent') return Response.json({ projects: [{ id }], config: { model: 'gpt-6.2-sol', effort: 'medium' } });
    if (path !== '/api/agent/' + id) return;
    if (init.method === 'POST') posts.push(JSON.parse(init.body));
    return Response.json(project);
  } });
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  await until(() => w.document.querySelector('[data-action=agent-open]'));
  w.document.querySelector('[data-action=agent-open]').click();
  const find = selector => w.document.querySelector('#agent-studio')?.shadowRoot.querySelector(selector);
  await until(() => find('.canvas'));
  const control = name => [...find('#imageParameters').querySelectorAll('.output-row')].find(panel => !panel.hidden)
    .querySelector(`[data-output="${name}"]`);
  const change = (el, value, event = 'change') => {
    if (typeof value === 'boolean') el.checked = value;
    else el.value = value;
    el.dispatchEvent(new w.Event(event, { bubbles: true }));
  };
  return { find, control, change, posts };
}

test('一组十张候选在生成时按确认数量和画质计预估，不把两个步骤显示成两张图片',async t=>{
  const shot={name:'海报',prompt:'保留标题',ratio:'3:1',versions:[]};
  const output={model:models[0].id,quality:'max',size:'3840x1280',ratio:'3:1'};
  const {find}=await parameterStudio(t,[shot],{
    activity:{state:'running',progress:'0/2'},
    run:{action:'generate',config:{model:'gpt-6.2-sol'},jobs:[
      {kind:'image',index:0,state:'running',count:10,output},
      {kind:'recommend',index:0,state:'blocked'},
    ]},
  });
  for(const selector of ['.activity','.planline','.placeholder']){
    assert.match(find(selector).textContent,/10 张候选图/);
    assert.doesNotMatch(find(selector).textContent,/0\/2/);
  }
  assert.equal(find('.counttext').textContent,'1 个节点');
  assert.equal(find('.cost-line strong').textContent,'$'+(pricing.outputEstimate(output.model,output.size,output.quality).usd*10).toFixed(2));
});

test('部分候选保存失败时区分请求张数、模型返回和已保存张数',async t=>{
  const candidates={id:'partial-batch',requested:10,returned:10,items:works.slice(0,2)};
  const {find}=await parameterStudio(t,[{name:'海报',ratio:'3:2',versions:[],candidates}]);
  assert.match(find('.planline').textContent,/已保存 2 \/ 10 张候选图/);
  find('.batch-node').click();
  assert.match(find('.pick-panel .amber').textContent,/请求 10 张，模型返回 10 张，已保存 2 张。没有自动补做/);
});

test('Agent 套图确认分别设定横竖、档位和模型，预估与本次提交数量一致，主图多选时保留后续参数', async t => {
  const shots = ['4:5', '1:1', '3:2'].map((ratio, i) => ({ name: '图片' + i, prompt: '描述', ratio, versions: [] }));
  const { find, control, change, posts } = await parameterStudio(t, shots);
  find('.assistant [data-act=generate][data-v=all]').click();
  assert.equal(find('.output-tabs').children.length, 3);
  assert.equal(control('resolution').value, 'standard');
  find('[data-frame="16:9"]').click();
  change(control('resolution'), 'ultra');
  change(control('quality'), 'medium');
  change(control('complexity'), 'low');
  change(control('count'), '3');
  assert.match(find('#recommendHint').textContent, /1 张/);
  assert.match(find('.output-note').textContent, /实验尺寸/);
  assert.equal(find('#outputTotal').textContent, '3 张');
  const amount = pricing.outputEstimate(models[0].id, '3840x2160', 'medium').usd * 3;
  assert.equal(find('#outputCost').textContent, '$' + amount.toFixed(2));
  find('[data-output-tab="1"]').click();
  change(control('model'), models[1].id);
  assert.equal(control('complexity'), null);
  assert.equal(control('resolution').disabled, true);
  assert.equal(control('ratio'), null);
  assert.equal(control('model').closest('.output-row').querySelectorAll('[data-frame]').length, 3);
  change(control('quality'), 'low');
  find('[data-output-tab="2"]').click();
  change(control('ratio'), '21:9');
  change(control('resolution'), 'high');
  change(control('count'), '6');
  assert.equal(find('#outputCost').textContent, '$' + amount.toFixed(2));
  assert.match(find('[data-output-tab="2"]').textContent, /下一步.*2016 × 864/);
  find('[data-output-tab="0"]').click();
  assert.equal(control('resolution').value, 'ultra');
  assert.equal(control('complexity').value, 'low');
  assert.equal(posts.length, 0);
  find('[data-act=run]').click();
  await until(() => posts.length === 1);
  assert.deepEqual(posts[0].counts, [3, 1, 6]);
  assert.deepEqual(posts[0].outputs, [
    { model: models[0].id, ratio: '16:9', size: '3840x2160', quality: 'medium', complexity: 'low' },
    { model: models[1].id, ratio: '1:1', size: '1024x1024', quality: 'low' },
    { model: models[0].id, ratio: '21:9', size: '2016x864', quality: 'high', complexity: 'high' },
  ]);
  assert.equal(posts[0].autoRecommend, true);
  assert.equal(posts[0].summarize, false);
});

test('Agent 历史版抽卡继承参数，锁定比例双向联动，输入错误禁止提交，恢复初始参数不改原图', async t => {
  const v1 = { ...works[0], ratio: '16:9', size: '2048x1152', complexity: 'low', quality: 'medium' };
  const v2 = { ...works[1], ratio: '4:5', size: '1024x1280', quality: 'high', parentId: v1.id };
  const { find, control, change, posts } = await parameterStudio(t, [
    { name: '海报', ratio: '4:5', versions: [v1, v2], current: v2.id, prompt: '海报' },
  ]);
  find('.node').click();
  assert.match(find('.canvas-foot .picked').textContent, /16:9.*2048 × 1152/);
  find('.canvas-foot [data-act=reroll]').click();
  assert.equal(control('quality').value, 'medium');
  assert.equal(control('complexity').value, 'low');
  assert.equal(control('resolution').value, 'high');
  assert.equal(find('#originalPrompt').value, v1.prompt);
  const width = () => find('[data-dimension=width]'), height = () => find('[data-dimension=height]');
  change(control('resolution'), 'custom');
  assert.equal(control('lock').checked, true);
  change(width(), '2560', 'input');
  assert.equal(height().value, '1440');
  change(height(), '2160');
  assert.equal(width().value, '3840');
  change(control('lock'), false);
  const submit = find('[data-act=runReroll]');
  change(height(), '2011', 'input');
  assert.equal(submit.disabled, true);
  assert.match(find('.output-note').textContent, /16 的倍数/);
  submit.click();
  assert.equal(posts.length, 0);
  change(height(), '-1');
  find('[data-frame="16:9"]').click();
  assert.equal(height().value, '2160');
  change(control('lock'), false);
  change(width(), '1600');
  change(height(), '1200');
  assert.equal(control('ratio').value, '4:3');
  assert.match(control('resolution').textContent, /2048 × 1536/);
  change(control('resolution'), 'high');
  assert.match(control('resolution').selectedOptions[0].textContent, /2048 × 1536/);
  assert.equal(control('ratio').value, '4:3');
  find('[data-output-reset]').click();
  assert.equal(width(), null);
  assert.equal(control('resolution').value, 'high');
  assert.equal(submit.disabled, false);
  change(control('resolution'), 'custom');
  change(control('lock'), false);
  change(height(), '1408');
  change(control('count'), '4');
  assert.equal(width().value, '2048');
  assert.match(find('.output-note').textContent, /16:11/);
  submit.click();
  await until(() => posts.length === 1);
  assert.deepEqual(posts[0].outputs[0], { model: v1.model, quality: v1.quality, size: '2048x1408', ratio: 'custom', complexity: 'low' });
  assert.equal(posts[0].count, 4);
  assert.equal(posts[0].source, v1.id);
  assert.equal(posts[0].action, 'reroll');
  assert.equal(posts[0].prompt, undefined);
});

test('Agent 精修继承自定义尺寸，切换固定尺寸模型后不提交旧思考强度，保留修改文字', async t => {
  const version = { ...works[0], ratio: '7:5', size: '1792x1280', customSize: true, quality: 'max', complexity: 'medium' };
  const { find, control, change, posts } = await parameterStudio(t, [
    { name: '活动海报', ratio: '1:1', versions: [version], current: version.id, prompt: '主视觉' },
  ]);
  find('.canvas-foot [data-act=more]').click();
  find('dialog [data-act=edit]').click();
  assert.equal(control('resolution').value, 'custom');
  assert.equal(find('[data-dimension=width]').value, '1792');
  assert.equal(control('quality').value, 'max');
  assert.equal(control('complexity').value, 'medium');
  find('#instruction').value = '保留标题，降低亮度';
  change(control('model'), models[1].id);
  assert.equal(control('complexity'), null);
  assert.equal(find('[data-dimension=width]'), null);
  assert.equal(control('quality').value, 'high');
  assert.equal(control('resolution').disabled, true);
  find('[data-frame="2:3"]').click();
  change(control('count'), '2');
  find('[data-act=runEdit]').click();
  await until(() => posts.length === 1);
  assert.equal(posts[0].instruction, '保留标题，降低亮度');
  assert.deepEqual(posts[0].outputs[0], { model: models[1].id, quality: 'high', size: '1024x1536', ratio: '2:3' });
  assert.equal(posts[0].count, 2);
  assert.equal(posts[0].action, 'edit');
});

async function referenceStudio(t, { refs = [], busy = false, onUpload, afterUpload, prepareImage, direct, mobile = false, candidates } = {}) {
  const { window: w } = new JSDOM('<main></main>', { url: 'https://workspace.test/#agent', pretendToBeVisual: true });
  w.matchMedia = () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} });
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.HTMLElement.prototype.scrollIntoView = function () {};
  const host = w.document.querySelector('main'), messages = [], requests = [];
  const version = { ...works[0], quality: 'high', size: '1536x1024' };
  const shot = { name: '海报', ratio: '3:2', prompt: '竖版海报', versions: [version], current: version.id, ...(candidates ? { candidates } : {}) };
  const project = { id: 'paste-test-project', title: '测试项目', revision: 'first', refs, planVersion: 1,
    shots: [shot],
    messages: [{ role: 'user', text: '设计海报', refs: [...refs] }], fees: { chat: 0, image: 0, review: 0 },
    settings: { imageModel: models[0].id, quality: 'high' } };
  const config = { model: 'gpt-6.2-sol', effort: 'medium' };
  if (busy) Object.assign(project, { activity: { state: 'running' }, run: { action: 'message', jobs: [], config } });
  const studio = createAgentStudio({
    esc: String, toast: text => messages.push(text), getConfig: () => ({ models }), taskCenter: { refresh() {} },
    prepareImage: prepareImage || (async file => 'data:image/png;base64,' + w.btoa(file.name)),
    request: async (path, init) => {
      if (path === 'agent') return { projects: [{ id: project.id }], config };
      assert.equal(path, 'agent/' + project.id);
      if (init?.method === 'POST') {
        const body = JSON.parse(init.body);
        requests.push(body);
        assert.equal(body.revision, project.revision);
        if (body.action === 'attach') {
          if (direct && body.preferDirect) return direct;
          await onUpload?.(body);
          project.refs.push({ id: 'ref-' + requests.length, role: '主体', requestId: body.requestId });
        }
        if (body.action === 'detach') project.refs = project.refs.filter(ref => ref.id !== body.ref);
        project.revision = 'revision-' + requests.length;
        if (body.action === 'attach') await afterUpload?.(body);
      }
      return structuredClone(project);
    },
  });
  studio.mount(host);
  t.after(() => { studio.unmount(); w.close(); });
  const find = selector => host.shadowRoot.querySelector(selector);
  await until(() => find('#words'));
  const file = (name = 'shot.png', type = 'image/png') => new w.File(['png'], name, { type });
  const transfer = (selector, files, items = [], kind = 'paste', html = '') => {
    const e = new w.Event(kind, { bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(e, kind === 'paste' ? 'clipboardData' : 'dataTransfer',
      { value: { files, items, types: files.length ? ['Files'] : [], getData: type => type === 'text/html' ? html : '' } });
    find(selector).dispatchEvent(e);
    return e.defaultPrevented;
  };
  const openEdit = () => {
    find('.canvas-foot [data-act=more]').click();
    find('dialog [data-act=edit]').click();
    find('#instruction').value = '只调整背景';
  };
  return { w, find, transfer, file, openEdit, requests, messages };
}

test('Agent 移动视图的画布、候选和任务入口保持键盘焦点与返回路径', async t => {
  const candidates = { id: 'keyboard-batch', requested: 2, returned: 2, items: works.slice(0, 2) };
  const { w, find } = await referenceStudio(t, { mobile: true, candidates });
  const shadow = w.document.querySelector('main').shadowRoot;
  assert.ok(find('.mobile-tabs'));
  const node = find('.batch-node');
  assert.equal(node.tagName, 'BUTTON');
  assert.equal(node.tabIndex, 0);
  node.focus();
  assert.equal(shadow.activeElement, node);
  node.click();
  const candidate = find('.pick-image');
  assert.equal(candidate.tagName, 'BUTTON');
  assert.equal(candidate.getAttribute('aria-pressed'), 'false');
  assert.ok(candidate.getAttribute('aria-label'));
  candidate.focus();
  assert.equal(shadow.activeElement, candidate);
  candidate.click();
  assert.equal(candidate.getAttribute('aria-pressed'), 'true');
  find('[data-act=close]').click();
  find('[data-act=full]').click();
  assert.ok(find('.workspace').classList.contains('focus'));
  shadow.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(find('.workspace').classList.contains('focus'), false);
});

test('Agent 粘贴兼容两种图片来源，同一文件不重复上传，文字照常粘贴，缩略图可逐张移除', async t => {
  const { w, find, transfer, file, requests } = await referenceStudio(t);
  const draft = find('#words');
  draft.value = '保留输入的描述';
  draft.dispatchEvent(new w.Event('input', { bubbles: true }));
  const item = { kind: 'file', type: 'image/png', getAsFile: () => file() };
  assert.equal(transfer('#words', [], [{ kind: 'string', type: 'text/plain' }]), false);
  assert.equal(transfer('#words', [], [item]), true);
  await until(() => find('.composer .reference img'));
  assert.equal(find('#words').value, draft.value);
  assert.equal(transfer('#words', [file('second.png')], [item]), true);
  await until(() => find('.composer .refs').querySelectorAll('img').length === 2);
  assert.deepEqual(requests.map(r => r.action), ['attach', 'attach']);
  assert.equal(find('#words').value, draft.value);
  find('.composer .remove-ref').click();
  await until(() => find('.composer .refs').querySelectorAll('img').length === 1);
  assert.equal(requests[2].action, 'detach');
  assert.equal(requests[2].ref, 'ref-1');
  assert.match(find('.composer .reference img').src, /ref-2$/);
});

test('Agent 精修图片粘贴和拖入先预览，删除或取消不写入项目，提交依次上传再精修', async t => {
  const { w, find, transfer, file, openEdit, requests } = await referenceStudio(t);
  openEdit();
  const resolution = find('[data-output=resolution]');
  resolution.value = 'high';
  resolution.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(transfer('#instruction', [file()]), true);
  await until(() => find('#editRefs img'));
  assert.equal(transfer('dialog .modal-core', [file('two.jpg', 'image/jpeg')], [], 'drop'), true);
  await until(() => find('#editRefs').querySelectorAll('img').length === 2);
  assert.equal(find('#instruction').value, '只调整背景');
  assert.equal(find('[data-output=resolution]').value, 'high');
  find('#editRefs .remove-ref').click();
  assert.equal(find('#editRefs').querySelectorAll('img').length, 1);
  find('dialog [data-act=close]').click();
  openEdit();
  assert.equal(find('#editRefs').querySelectorAll('img').length, 0);
  assert.equal(requests.length, 0);
  transfer('#instruction', [file('new.png')]);
  await until(() => find('#editRefs img'));
  find('[data-act=runEdit]').click();
  await until(() => requests.length === 2);
  assert.deepEqual(requests.map(r => r.action), ['attach', 'edit']);
  assert.equal(requests[0].image, 'data:image/png;base64,' + w.btoa('new.png'));
  assert.equal(requests[1].instruction, '只调整背景');
  assert.equal(requests[1].source, works[0].id);
  assert.equal(requests[1].revision, 'revision-1');
});

test('Agent 精修多图上传失败时保留参数、图片和文字，重试跳过已上传项', async t => {
  let count = 0;
  const { find, transfer, file, openEdit, requests } = await referenceStudio(t, { onUpload: () => {
    if (++count === 2) throw Object.assign(new Error('图片保存失败'), { status: 503 });
  } });
  openEdit();
  transfer('#instruction', [file(), file('second.png')]);
  await until(() => find('#editRefs')?.querySelectorAll('img').length === 2);
  find('[data-act=runEdit]').click();
  await until(() => find('dialog[open]')?.textContent.includes('图片保存失败'));
  assert.equal(find('#instruction').value, '只调整背景');
  assert.equal(find('#editRefs').querySelectorAll('img').length, 2);
  assert.deepEqual(requests.map(r => r.action), ['attach', 'attach']);
  assert.equal(find('[data-act=runEdit]').disabled, false);
  find('[data-act=runEdit]').click();
  await until(() => requests.length === 4);
  assert.deepEqual(requests.map(r => r.action), ['attach', 'attach', 'attach', 'edit']);
  assert.equal(requests[1].image, requests[2].image);
  assert.equal(requests[1].requestId, requests[2].requestId);
  assert.notEqual(requests[0].image, requests[2].image);
});

test('Agent 参考图在任务执行中、读取失败时显示原因，输入草稿仍然可用', async t => {
  const running = await referenceStudio(t, { busy: true });
  running.transfer('#words', [running.file()]);
  assert.match(running.find('.composer .ref-notice').textContent, /任务结束/);
  assert.equal(running.requests.length, 0);
  const { find, transfer, file, requests } = await referenceStudio(t, { prepareImage: async () => { throw new Error('图片已损坏'); } });
  transfer('#words', [file()]);
  await tick();
  assert.match(find('.composer .ref-notice').textContent, /图片已损坏/);
  assert.equal(find('[data-act=send]').disabled, false);
  assert.equal(requests.length, 0);
});

test('Agent 图片只接收真实文件，提示无效粘贴、格式和大小，保留混合富文本粘贴，其他弹窗不添加图片', async t => {
  const { find, transfer, file, requests } = await referenceStudio(t);
  const broken = { type: 'image/png', getAsFile: () => null };
  assert.equal(transfer('#words', [], [broken]), true);
  assert.match(find('.ref-notice').textContent, /未读到图片/);
  assert.equal(transfer('#words', [], [], 'paste', '<p>一段文字<img src="https://example.test/photo"></p>'), false);
  transfer('#words', [file('clip.gif', 'image/gif')]);
  assert.match(find('.ref-notice').textContent, /PNG、JPEG 或 WebP/);
  transfer('#words', [{ type: 'image/png', name: 'large.png', size: 8 * 1024 * 1024 + 1 }]);
  assert.match(find('.ref-notice').textContent, /8 MB/);
  find('.canvas-foot [data-act=reroll]').click();
  assert.equal(transfer('#originalPrompt', [file()]), false);
  assert.equal(requests.length, 0);
});

test('Agent 精修图片选择文件和拖入共用四张限制，移除已有引用需确认且不关闭精修', async t => {
  const refs = [{ id: 'prior', role: '色彩' }];
  const { w, find, transfer, file, requests, openEdit } = await referenceStudio(t, { refs });
  openEdit();
  const input = find('#editFiles');
  Object.defineProperty(input, 'files', { value: [file(), file('two.png'), file('three.webp', 'image/webp')] });
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
  await until(() => find('#editRefs').querySelectorAll('img').length === 4);
  assert.equal(find('[data-act=editUpload]').disabled, true);
  transfer('#instruction', [file()], [], 'drop');
  assert.match(find('#editRefNotice').textContent, /最多添加 4 张/);
  find('#editRefs .remove-ref').click();
  assert.match(find('#editRefs .confirm-ref').textContent, /历史消息/);
  find('#editRefs [data-act=cancelRemove]').click();
  assert.equal(requests.length, 0);
  find('#editRefs .remove-ref').click();
  find('#editRefs [data-act=detach]').click();
  await until(() => find('#editRefs')?.querySelectorAll('img').length === 3);
  assert.deepEqual(requests.map(r => r.action), ['detach']);
  assert.equal(find('dialog').open, true);
  assert.equal(find('#instruction').value, '只调整背景');
  assert.equal(find('[data-act=editUpload]').disabled, false);
  assert.equal(find('#editRefNotice').textContent, '');
});

test('Agent 精修图片读取中不能提交，关闭弹窗不带入下次编辑，缺少修改要求不会先上传', async t => {
  let finish;
  const reading = new Promise(resolve => { finish = resolve; });
  const { find, transfer, file, requests, openEdit } = await referenceStudio(t, { prepareImage: () => reading });
  openEdit();
  transfer('#instruction', [file()]);
  assert.equal(find('[data-act=runEdit]').disabled, true);
  find('dialog [data-act=close]').click();
  finish('data:image/png;base64,AA==');
  await tick();
  openEdit();
  assert.equal(find('#editRefs').querySelectorAll('img').length, 0);
  find('#instruction').value = '  ';
  transfer('#instruction', [file()]);
  await until(() => find('#editRefs img'));
  find('[data-act=runEdit]').click();
  assert.match(find('#editRefNotice').textContent, /请填写修改要求/);
  assert.equal(requests.length, 0);
});

test('Agent 大图上传响应丢失后按请求核对已保存的参考图，继续下一张且不重复上传', async t => {
  let first = true;
  const { find, transfer, file, requests } = await referenceStudio(t, { afterUpload() {
    if (first) {
      first = false;
      throw new Error('连接超时，请检查网络后重试。');
    }
  } });
  transfer('#words', [file('poster.png'), file('portrait.jpg', 'image/jpeg')]);
  await until(() => find('.notice') || find('.composer .refs')?.querySelectorAll('img').length === 2);
  assert.equal(find('.notice')?.textContent || '', '');
  assert.deepEqual(requests.map(r => r.action), ['attach', 'attach']);
  assert.notEqual(requests[0].requestId, requests[1].requestId);
  assert.equal(requests[1].revision, 'revision-1');
  assert.equal(find('.composer .refs').querySelectorAll('img').length, 2);
});

test('Agent 大图上传中断支持继续上传，只重试未完成部分，同一张沿用请求编号', async t => {
  let count = 0;
  const { find, transfer, file, requests } = await referenceStudio(t, { onUpload: () => {
    if (++count === 2) throw Object.assign(new Error('图片保存失败'), { status: 503 });
  } });
  transfer('#words', [file('poster.png'), file('portrait.jpg'), file('pose.jpg')]);
  await until(() => find('.notice'));
  assert.equal(requests.length, 2);
  assert.equal(find('.composer .refs').querySelectorAll('img').length, 1);
  assert.equal(find('[data-act=send]').disabled, true);
  find('[data-act=retryUpload]').click();
  await until(() => find('.composer .refs')?.querySelectorAll('img').length === 3);
  assert.equal(requests.length, 4);
  assert.ok(requests.every(item => item.action === 'attach'));
  assert.equal(requests[1].requestId, requests[2].requestId);
  assert.equal(requests[1].image, requests[2].image);
  assert.equal(new Set(requests.map(item => item.requestId)).size, 3);
  assert.equal(find('[data-act=retryUpload]'), null);
  assert.equal(find('[data-act=send]').disabled, false);
});

test('Agent 大图上传未确认时可取消剩余文件，不上传其他文件也不移除已有图片', async t => {
  const { find, transfer, file, requests } = await referenceStudio(t, {
    refs: [{ id: 'saved', requestId: 'different', role: '主体' }],
    onUpload() { throw Object.assign(new Error('图片服务暂时不可用'), { status: 503 }); },
  });
  transfer('#words', [file(), file('next.png')]);
  await until(() => find('.notice'));
  find('[data-act=cancelUpload]').click();
  assert.equal(find('[data-act=retryUpload]'), null);
  assert.equal(find('[data-act=send]').disabled, false);
  assert.equal(requests.length, 1);
  assert.match(find('.composer .reference img').src, /saved$/);
});

test('Agent 大图上传精修已保存但响应超时，核对后沿用最新版本号，只发一次生图指令', async t => {
  const { find, transfer, file, requests, openEdit } = await referenceStudio(t, {
    afterUpload() { throw Object.assign(new Error('请求超时'), { status: 504 }); },
  });
  openEdit();
  transfer('#instruction', [file()]);
  await until(() => find('#editRefs img'));
  find('[data-act=runEdit]').click();
  await until(() => requests.length === 2);
  assert.deepEqual(requests.map(item => item.action), ['attach', 'edit']);
  assert.equal(requests[1].revision, 'revision-1');
  assert.equal(requests[1].instruction, '只调整背景');
});

test('Agent 大图压缩保留小图原文件，优先保留海报宽高，必要时按比例缩小', async t => {
  const { w } = setup(t);
  const draws = [], encodings = [];
  w.Image = class {
    set src(value) {
      this.naturalWidth = 2158;
      this.naturalHeight = 729;
      queueMicrotask(() => this.onload());
    }
  };
  w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage: (_source, _x, _y, width, height) => draws.push([width, height]) });
  w.HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
    encodings.push({ type, quality });
    const bytes = this.width === 2158 ? 625000 : 300000;
    done(new w.Blob([new Uint8Array(bytes)], { type }));
  };
  const small = new w.File(['original'], 'small.png', { type: 'image/png' });
  assert.equal(await w.prepareAgentImage(small), 'data:image/png;base64,' + w.btoa('original'));
  assert.equal(draws.length, 0);
  const large = new w.File([new Uint8Array(2627632)], 'poster.png', { type: 'image/png' });
  const output = await w.prepareAgentImage(large);
  assert.ok(output.startsWith('data:image/webp;base64,'));
  assert.equal(Buffer.from(output.split(',')[1], 'base64').length, 300000);
  assert.deepEqual(draws.slice(0, 2), [[2158, 729], [2158, 729]]);
  assert.ok(encodings[0].quality > encodings[1].quality);
  assert.ok(draws[2][0] < 2158);
  assert.ok(Math.abs(draws[2][0] / draws[2][1] - 2158 / 729) < 0.01);
});

test('普通创作与反推共用大图编码，预览维持原尺寸，小图保留字节，多图按总预算缩放',async t=>{
  const {w}=setup(t,{imageSizes:{'海报.png':{width:2158,height:729},'小图.png':{width:42,height:30}}});
  await until(()=>w.document.querySelector('.workspace'));
  const large=new w.File([new Uint8Array(2627632)],'海报.png',{type:'image/png'});
  const small=new w.File(['original'],'小图.png',{type:'image/png'});
  const fileURLs=new Map(),revoked=[];
  w.URL.createObjectURL=file=>{const url='blob:'+(file.name||'压缩图');fileURLs.set(url,file);return url;};
  w.URL.revokeObjectURL=url=>{fileURLs.delete(url);revoked.push(url);};
  w.fetch=async url=>({ok:true,blob:async()=>fileURLs.get(url)});
  const draws=[];
  w.HTMLCanvasElement.prototype.getContext=()=>({drawImage:(_src,_x,_y,width,height)=>draws.push([width,height])});
  w.HTMLCanvasElement.prototype.toBlob=function(done,type,quality){
    assert.equal(type,'image/webp');
    done(new w.Blob([new Uint8Array(this.width===2158?430864:140000)],{type}));
  };
  const src=w.URL.createObjectURL(large);
  const prepared=await w.editInput(src,null);
  assert.equal(Buffer.from(prepared.image.split(',')[1],'base64').length,430864);
  assert.ok(prepared.image.startsWith('data:image/webp;base64,'));
  const poster=await w.prepareFactoryImage(large);
  assert.equal(poster.dataURL,prepared.image);
  assert.deepEqual([poster.width,poster.height,poster.fileBytes,poster.mime],[2158,729,430864,'image/webp']);
  assert.deepEqual(draws,[[2158,729],[2158,729]]);
  assert.deepEqual(revoked,[src]);
  const original=await w.prepareFactoryImage(small);
  assert.equal(original.image,'blob:小图.png');
  assert.equal(original.dataURL,'data:image/png;base64,'+w.btoa('original'));
  assert.equal((await w.editInput(original.image,null)).image,original.dataURL);
  assert.equal(draws.length,2);
  const perImage=Math.floor(media.MAX_REFERENCE_PAYLOAD/16);
  assert.ok((await w.editInput(w.URL.createObjectURL(large),null,perImage)).image.length<=perImage);
  assert.ok(draws.at(-1)[0]<2158);
  assert.ok(Math.abs(draws.at(-1)[0]/draws.at(-1)[1]-2158/729)<0.01);
});

test('Agent 参考图直传使用私有表单，浏览器只在站内核对完成后显示缩略图', async t => {
  const direct = { checksum: 'e'.repeat(64), upload: { url: 'https://bucket.example.test/', fields: { key: 'private/key', 'x-oss-object-acl': 'private' } } };
  const { find, transfer, file, requests } = await referenceStudio(t, { direct });
  const fetch = globalThis.fetch;
  let sent;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (url.startsWith('data:')) return fetch(url, options);
    sent = { url, options };
    return Promise.resolve({ type: 'opaque', status: 0 });
  });
  transfer('#words', [file()]);
  await until(() => find('.composer .reference img'));
  assert.equal(sent?.url, direct.upload.url);
  assert.equal(sent.options.credentials, 'omit');
  assert.equal(sent.options.body.get('x-oss-object-acl'), 'private');
  assert.equal([...sent.options.body.keys()].at(-1), 'file');
  assert.equal(await sent.options.body.get('file').text(), 'shot.png');
  assert.equal(requests.length, 2);
  assert.equal(requests[0].requestId, requests[1].requestId);
  assert.equal(requests[1].checksum, direct.checksum);
  assert.equal(requests[1].image, undefined);
  const preview = find('.composer .reference img').src;
  assert.match(preview, /^blob:/);
  assert.equal(await (await fetch(preview)).text(), 'shot.png');
  find('.composer .remove-ref').click();
  await until(() => !find('.composer .reference img'));
  await assert.rejects(fetch(preview));
});

test('Agent 直传失败先回查，仅在存储端明确缺失时走原通道，精修只提交一次', async t => {
  const direct = { checksum: 'f'.repeat(64), upload: { url: 'https://bucket.example.test/', fields: {} } };
  const { find, transfer, file, requests, openEdit } = await referenceStudio(t, { direct, onUpload(body) {
    if (body.checksum) throw Object.assign(new Error('图片尚未收到'), { status: 404, code: 'reference_not_received' });
  } });
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, options) => url.startsWith('data:') ? fetch(url, options) : Promise.reject(new TypeError('网络断开')));
  openEdit();
  transfer('#instruction', [file()]);
  await until(() => find('#editRefs img'));
  find('[data-act=runEdit]').click();
  await until(() => requests.at(-1)?.action === 'edit');
  assert.deepEqual(requests.map(item => item.action), ['attach', 'attach', 'attach', 'edit']);
  assert.equal(requests[1].checksum, direct.checksum);
  assert.equal(requests[2].image, requests[0].image);
  assert.ok(!requests[2].preferDirect);
  assert.equal(new Set(requests.slice(0, 3).map(item => item.requestId)).size, 1);
  assert.equal(requests.at(-1).instruction, '只调整背景');
});

test('Agent 失败补做沿用失败批次参数和数量，确认前可调整且不自动提交', async t => {
  const id = 'agent-failed-retry-1';
  const output = { model: models[0].id, quality: 'medium', ratio: '16:9', size: '1792x1008', complexity: 'low' };
  const project = { id, title: '失败补做', shots: [{ name: '主视觉', prompt: '海报', ratio: '4:5', versions: [], error: '保存失败' }],
    messages: [{ role: 'user', text: '做一张海报' }], revision: 'failed', planVersion: 1, refs: [],
    settings: { imageModel: models[1].id, quality: 'high' }, fees: { image: .12, chat: 0, review: 0 },
    activity: { state: 'failed', message: '图片保存失败' }, run: { action: 'generate', jobs: [{ index: 0, kind: 'image', state: 'failed', count: 4, output, error: '图片保存失败' }] } };
  const { w } = setup(t, { handler: path => {
    if (path === '/api/agent') return Response.json({ projects: [{ id }], config: { model: 'gpt-6.2-sol', effort: 'medium' } });
    if (path === '/api/agent/' + id) return Response.json(project);
  } });
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  await until(() => w.document.querySelector('[data-action=agent-open]'));
  w.document.querySelector('[data-action=agent-open]').click();
  const find = selector => w.document.querySelector('#agent-studio')?.shadowRoot.querySelector(selector);
  await until(() => find('.canvas-foot [data-act=generate]'));
  find('.canvas-foot [data-act=generate]').click();
  await until(() => find('dialog[open] #imageParameters'));
  assert.equal(find('[data-output=model]').value, output.model);
  assert.equal(find('[data-output=quality]').value, output.quality);
  assert.equal(find('[data-output=complexity]').value, output.complexity);
  assert.equal(find('[data-output=count]').value, '4');
  assert.match(find('dialog').textContent, /失败批次确认的模型、画质、尺寸、比例、数量和复杂度/);
  assert.equal(w.document.querySelectorAll('#agent-studio').length, 1);
});

test('Agent 草稿与布局按账户和项目恢复，候选迟到显示横幅且不抢弹窗焦点', async t => {
  const id = 'agent-ui-state-1', version = { ...works[0], quality: 'high', size: '1536x1024' };
  const project = { id, title: '状态恢复', shots: [{ name: '主视觉', prompt: '海报', ratio: '3:2', versions: [version], current: version.id }],
    messages: [{ role: 'user', text: '做一张海报' }], revision: 'ready', planVersion: 1, refs: [],
    settings: { imageModel: models[0].id, quality: 'high' }, fees: { image: 0, chat: 0, review: 0 } };
  const handler = path => {
    if (path === '/api/agent') return Response.json({ projects: [{ id }], config: { model: 'gpt-6.2-sol', effort: 'medium' } });
    if (path === '/api/tasks' && project.activity) return Response.json({ tasks: [{ ...project.activity, kind: 'agent', projectId: id, revision: project.revision }] });
    if (path === '/api/agent/' + id) return Response.json(project);
  };
  const first = setup(t, { handler });
  first.w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  await until(() => first.w.document.querySelector('[data-action=agent-open]'));
  first.w.document.querySelector('[data-action=agent-open]').click();
  const findFirst = selector => first.w.document.querySelector('#agent-studio')?.shadowRoot.querySelector(selector);
  await until(() => findFirst('#words'));
  findFirst('#words').value = '保留这个草稿';
  findFirst('#words').dispatchEvent(new first.w.Event('input', { bubbles: true }));
  findFirst('.view-switch [data-v=B]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  const restored = setup(t, { handler, storage: storageSnapshot(first.w) });
  restored.w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  await until(() => restored.w.document.querySelector('[data-action=agent-open]'));
  restored.w.document.querySelector('[data-action=agent-open]').click();
  const findRestored = selector => restored.w.document.querySelector('#agent-studio')?.shadowRoot.querySelector(selector);
  await until(() => findRestored('#words'));
  assert.equal(findRestored('#words').value, '保留这个草稿');
  assert.equal(findRestored('.view-switch .current').dataset.v, 'B');

  project.activity = { id: 'candidate-task', projectId: id, state: 'running', started: 1 };
  project.run = { action: 'reroll', jobs: [{ index: 0, kind: 'image', state: 'running', count: 3 }] };
  project.revision = 'running';
  await restored.app.taskCenter.refresh();
  const root = restored.w.document.querySelector('#agent-studio').shadowRoot;
  root.querySelector('#words').focus();
  root.querySelector('#words').value = '用户正在继续输入';
  root.querySelector('#words').dispatchEvent(new restored.w.Event('input', { bubbles: true }));
  project.shots[0].candidates = { id: 'late-batch', requested: 3, items: works.slice(1, 4) };
  project.run.jobs[0].state = 'done';
  project.activity.state = 'done';
  project.revision = 'candidate';
  await restored.app.taskCenter.refresh();
  await until(() => root.querySelector('.candidate-notice'));
  assert.equal(root.querySelector('dialog[open]'), null);
  assert.match(root.querySelector('.candidate-notice').textContent, /打开选图/);
  assert.equal(root.activeElement?.id, 'words');
  root.querySelector('.candidate-notice [data-act=openCandidates]').click();
  await until(() => root.querySelector('dialog[open] .pick-panel'));
  assert.equal(root.querySelector('.candidate-notice'), null);
});
