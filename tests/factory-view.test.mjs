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
    active=0;await factory.finished([factoryFixture]);assert.match(factory.html(),/完整提示词/);assert.match(factory.html(),/画面拆解/);await factory.action('factory-use',{});assert.equal(handoff.generateNow,false);assert.equal(handoff.prompt,factoryFixture.analysis.prompt);
    factory.reset();assert.doesNotMatch(factory.html(),/建筑参考示例.jpg|布局示例 · 海风/);
  }finally{factory.reset();dom.window.close();}
});
