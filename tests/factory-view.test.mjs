import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPromptFactory } from '../public/prompt-factory.js';
import { modelCapabilities } from '../public/image-options.mjs';
import { factoryFixture } from '../scripts/factory-fixture.mjs';

test('上传原图后提交分析结构与补充要求，完成后可带入；切换账号不会保留旧图片',async()=>{
  const dom=new JSDOM('<div id="root"></div>'),doc=dom.window.document,calls=[];let handoff,active=0;
  const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  let factory;
  factory=createPromptFactory({request:async(path,options)=>{calls.push({path,options});return options?{task:{...factoryFixture,state:'running',analysisId:null}}:factoryFixture;},esc,icon:()=>'',toast:()=>{},document:doc,navigator:dom.window.navigator,rerender:()=>{doc.getElementById('root').innerHTML=factory.html();},prepareImage:async file=>({...factoryFixture.source,name:file.name,dataURL:'data:image/jpeg;base64,TEST'}),sourceData:async()=>'',getModels:()=>[modelCapabilities('gpt-image-2.6-flare')],getSelectedModel:()=>'',getTasks:()=>({activeCount:0,analysisActiveCount:active}),onTask:()=>active=1,onHandoff:value=>handoff=value});
  try{
    await factory.files([{name:'我的原图.jpg'}]);factory.input({dataset:{factoryField:'goal'},value:'产品封面'});await factory.action('factory-analyze',{});
    const input=JSON.parse(calls[0].options.body);assert.equal(input.goal,'产品封面');assert.equal(input.image,'data:image/jpeg;base64,TEST');assert.equal(input.model,undefined);assert.equal(input.effort,undefined);
    active=0;await factory.finished([factoryFixture]);assert.match(factory.html(),/完整提示词/);assert.doesNotMatch(factory.html(),/画面拆解|factory-analysis"|factory-result-foot|<details|反推模型：|本次分析估算/);await factory.action('factory-use',{});assert.equal(handoff.generateNow,false);assert.equal(handoff.prompt,factoryFixture.analysis.prompt);
    factory.reset();assert.doesNotMatch(factory.html(),/建筑参考示例.jpg|布局示例 · 海风/);
  }finally{factory.reset();dom.window.close();}
});

test('复制与带入使用同一份完整分章内容，手动修改后仍保留全文和换行',async()=>{
  const {analysisPrompt}=await import('../public/prompt-format.mjs');const dom=new JSDOM('<div id="root"></div>');let copied,handoff;
  const record={...factoryFixture,analysis:{...factoryFixture.analysis,subject:'- **皮肤：**保留真实纹理。\n'+('保持发丝、衣饰与构图细节。'.repeat(220)),setting:'| 位置 | 文案 |\n| --- | --- |\n| 中央 | 黄霄雲 |',prompt:'旧的单段摘要'}};
  const factory=createPromptFactory({request:async()=>record,esc:value=>String(value??'').replaceAll('<','&lt;'),icon:()=>'',toast:()=>{},document:dom.window.document,navigator:{clipboard:{writeText:async text=>copied=text}},rerender:()=>{},prepareImage:async()=>{},sourceData:async()=>'',getModels:()=>[modelCapabilities('gpt-image-2.6-flare')],getSelectedModel:()=>'',getTasks:()=>({activeCount:0,analysisActiveCount:0}),onTask:()=>{},onHandoff:value=>handoff=value});
  try{
    await factory.action('factory-open',{dataset:{id:record.id}});assert.doesNotMatch(factory.html(),/画面拆解|factory-analysis"|factory-result-foot|<details|反推模型：|本次分析估算/);await factory.action('factory-copy',{});assert.equal(copied,analysisPrompt(record.analysis));assert.ok(copied.length>2000);
    await factory.action('factory-use',{});assert.equal(handoff.prompt,copied);assert.match(factory.html(),/maxlength="32000"/);
    const edited=copied+'\n\n- 用户补充：优先保留「雲」字形。';factory.input({dataset:{factoryField:'prompt'},value:edited});await factory.action('factory-copy',{});await factory.action('factory-use',{});assert.equal(copied,edited);assert.equal(handoff.prompt,edited);
  }finally{factory.reset();dom.window.close();}
});

test('反推等待页隐藏模型与后台说明，并可停止当前任务',async()=>{
  const dom=new JSDOM('<div id="root"></div>'),calls=[];let notified;
  const pending={...factoryFixture,state:'running',analysis:null,analysisId:null,canCancel:true,notice:'后台状态暂时无法同步'};
  const factory=createPromptFactory({request:async(path,options)=>{calls.push({path,options});return options?{...pending,state:'failed',canCancel:false,error:'已停止这次反推。'}:pending;},esc:value=>String(value??''),icon:()=>'',toast:()=>{},document:dom.window.document,rerender:()=>{},prepareImage:async()=>{},sourceData:async()=>'',getModels:()=>[modelCapabilities('gpt-image-2.6-flare')],getSelectedModel:()=>'',getTasks:()=>({activeCount:0,analysisActiveCount:1}),onTask:task=>notified=task,onHandoff:()=>{}});
  try{await factory.open(pending.id);assert.match(factory.html(),/停止反推/);dom.window.document.getElementById('root').innerHTML=factory.html();const result=dom.window.document.querySelector('.factory-result');assert.match(result.textContent,/正在读懂这张画面/);assert.match(result.textContent,/查看任务中心/);assert.doesNotMatch(result.textContent,/gpt-6-luna|max|后台状态暂时无法同步|反推在 OpenAI 后台执行/);await factory.action('factory-cancel',{});assert.equal(calls[1].path,'prompt-factory/'+pending.id+'/cancel');assert.equal(calls[1].options.method,'POST');assert.equal(notified.state,'failed');assert.match(factory.html(),/已停止这次反推/);}finally{factory.reset();dom.window.close();}
});
