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
    active=0;await factory.finished([factoryFixture]);assert.match(factory.html(),/完整提示词/);assert.doesNotMatch(factory.html(),/画面拆解|factory-analysis"|factory-result-foot|<details|反推模型：|本次分析估算/);await factory.action('factory-use',{});assert.equal(handoff.prompt,factoryFixture.analysis.prompt);
    factory.reset();assert.doesNotMatch(factory.html(),/建筑参考示例.jpg|布局示例 · 海风/);
  }finally{factory.reset();dom.window.close();}
});

for(const opening of [false,true])test('首次进入工厂选择新图时，'+(opening?'未返回的历史详情':'迟到的历史列表')+'不能覆盖新图',async t=>{
  const dom=new JSDOM('<div></div>'),list=Promise.withResolvers(),detail=Promise.withResolvers(),image=Promise.withResolvers(),started=Promise.withResolvers();
  const submitted=[];
  const factory=createPromptFactory({
    request:async(path,options)=>{
      if(options){submitted.push(JSON.parse(options.body));return {task:{...factoryFixture,state:'running'}};}
      if(path==='prompt-factory')return list.promise;
      started.resolve();return detail.promise;
    },
    esc:String,icon:()=>'',toast:()=>{},document:dom.window.document,rerender:()=>{},
    prepareImage:()=>image.promise,getModels:()=>[modelCapabilities('gpt-image-2.6-sunburst')],
    getSelectedModel:()=>'',getTasks:()=>({analysisActiveCount:0}),onTask:()=>{},
  });
  t.after(()=>{factory.reset();dom.window.close();});
  const load=factory.refresh(true);
  if(opening){list.resolve({config:{},tasks:[factoryFixture]});await started.promise;}
  const selected=factory.files([{name:'新海报.png'}]);
  list.resolve({config:{},tasks:[factoryFixture]});
  detail.resolve(factoryFixture);
  await load;
  image.resolve({...factoryFixture.source,image:'blob:poster',name:'新海报.png',dataURL:'data:image/png;base64,NEW'});
  await selected;
  assert.match(factory.html(),/新海报.png/);
  assert.doesNotMatch(factory.html(),/正在读取反推结果/);
  await factory.action('factory-analyze',{});
  assert.deepEqual(submitted.map(item=>item.image),['data:image/png;base64,NEW']);
});

for(const mode of ['成功','断线后确认','明确缺失','校验失败','确认超时','退出登录'])test('反推直传 · '+mode,async t=>{
  const dom=new JSDOM('<div id="root"></div>'),doc=dom.window.document,calls=[],tasks=[],forms=[];
  const dataURL='data:image/webp;base64,'+Buffer.from('webp-test').toString('base64');
  const localURL=URL.createObjectURL(new Blob(['webp-test'],{type:'image/webp'}));
  const checksum='a'.repeat(64),upload={url:'https://storage.test/',fields:{key:'analysis-images/owner/one','x-oss-object-acl':'private'}};
  let task;
  const request=async(path,options)=>{
    if(!options)return path==='prompt-factory'?{config:{},tasks:task?[task]:[]}:{...factoryFixture,id:task.id};
    const body=JSON.parse(options.body);calls.push(body);
    assert.equal(path,'prompt-factory');
    if(body.preferDirect)return {upload,checksum};
    if(body.checksum){
      if(mode==='明确缺失')throw Object.assign(new Error('文件未到达'),{code:'reference_not_received',status:404});
      if(mode==='校验失败')throw Object.assign(new Error('原图校验失败'),{code:'invalid_image',status:400});
    }
    task={...factoryFixture,id:body.requestId,state:'running'};
    if(mode==='确认超时')throw new Error('连接超时');
    return {task};
  };
  const factory=createPromptFactory({request,esc:s=>String(s??''),icon:()=>'',toast:()=>{},document:doc,
    rerender:()=>{doc.getElementById('root').innerHTML=factory.html();},
    prepareImage:async()=>({...factoryFixture.source,dataURL,image:localURL,ownedURL:true}),
    getModels:()=>[modelCapabilities('gpt-image-2.6-flare')],getSelectedModel:()=>'',getTasks:()=>({analysisActiveCount:0}),onTask:task=>tasks.push(task)});
  t.after(()=>{factory.reset();dom.window.close();});
  const fetch=globalThis.fetch;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url!==upload.url)return fetch(url,options);
    forms.push(options);
    if(mode==='退出登录')factory.reset();
    if(mode==='断线后确认')throw new TypeError('连接已断开');
    return {type:'opaque',status:0};
  });
  await factory.files([{name:'海报.png'}]);
  assert.equal(calls.length,0);
  await factory.action('factory-analyze',{});
  assert.equal(forms.length,1);
  assert.equal(forms[0].credentials,'omit');
  assert.equal(forms[0].mode,'no-cors');
  assert.equal([...forms[0].body.keys()].at(-1),'file');
  assert.equal(await forms[0].body.get('file').text(),'webp-test');
  assert.equal(new Set(calls.map(body=>body.requestId)).size,1);
  assert.equal(calls[0].image,dataURL);
  if(mode==='退出登录'){assert.equal(calls.length,1);assert.equal(tasks.length,0);return;}
  assert.equal(calls[1].image,undefined);assert.equal(calls[1].checksum,checksum);
  assert.equal(calls.length,mode==='明确缺失'?3:2);
  if(mode==='明确缺失'){assert.equal(calls[2].image,dataURL);assert.ok(!calls[2].preferDirect);}
  if(mode==='校验失败'){assert.equal(tasks.length,0);assert.match(factory.html(),/原图校验失败/);return;}
  assert.equal(tasks.length,1);
  await factory.finished([{...task,state:'done'}]);
  assert.ok(factory.html().includes(localURL));
  assert.ok(!factory.html().includes('/api/prompt-factory/assets/'+task.id));
});

test('复制与带入使用同一份完整分章内容，手动修改后仍保留全文和换行',async()=>{
  const {analysisPrompt}=await import('../public/prompt-format.mjs');const dom=new JSDOM('<div id="root"></div>');let copied,handoff;
  const record={...factoryFixture,analysis:{...factoryFixture.analysis,subject:'- **皮肤：**保留真实纹理。\n'+('保持发丝、衣饰与构图细节。'.repeat(220)),setting:'| 位置 | 文案 |\n| --- | --- |\n| 中央 | 黄霄雲 |',prompt:'旧的单段摘要'}};
  const factory=createPromptFactory({request:async()=>record,esc:value=>String(value??'').replaceAll('<','&lt;'),icon:()=>'',toast:()=>{},document:dom.window.document,navigator:{clipboard:{writeText:async text=>copied=text}},rerender:()=>{},prepareImage:async()=>{},sourceData:async()=>'',getModels:()=>[modelCapabilities('gpt-image-2.6-flare')],getSelectedModel:()=>'',getTasks:()=>({activeCount:0,analysisActiveCount:0}),onTask:()=>{},onHandoff:value=>handoff=value});
  try{
    await factory.action('factory-open',{dataset:{id:record.id}});assert.doesNotMatch(factory.html(),/画面拆解|factory-analysis"|factory-result-foot|<details|反推模型：|本次分析估算/);await factory.action('factory-copy',{});assert.equal(copied,analysisPrompt(record.analysis));assert.ok(copied.length>2000);
    await factory.action('factory-use',{});assert.equal(handoff.prompt,copied);assert.match(factory.html(),/maxlength="32000"/);
    const edited='  \n'+copied+'\n\n- 用户补充：优先保留「雲」字形。\n  ';factory.input({dataset:{factoryField:'prompt'},value:edited});await factory.action('factory-copy',{});await factory.action('factory-use',{});assert.equal(copied,edited);assert.equal(handoff.prompt,edited);
  }finally{factory.reset();dom.window.close();}
});

test('反推等待页隐藏模型与后台说明，并可停止当前任务',async()=>{
  const dom=new JSDOM('<div id="root"></div>'),calls=[];let notified;
  const pending={...factoryFixture,state:'running',analysis:null,analysisId:null,canCancel:true,notice:'后台状态暂时无法同步'};
  const factory=createPromptFactory({request:async(path,options)=>{calls.push({path,options});return options?{...pending,state:'failed',canCancel:false,error:'已停止这次反推。'}:pending;},esc:value=>String(value??''),icon:()=>'',toast:()=>{},document:dom.window.document,rerender:()=>{},prepareImage:async()=>{},sourceData:async()=>'',getModels:()=>[modelCapabilities('gpt-image-2.6-flare')],getSelectedModel:()=>'',getTasks:()=>({activeCount:0,analysisActiveCount:1}),onTask:task=>notified=task,onHandoff:()=>{}});
  try{await factory.open(pending.id);assert.match(factory.html(),/停止反推/);dom.window.document.getElementById('root').innerHTML=factory.html();const result=dom.window.document.querySelector('.factory-result');assert.match(result.textContent,/正在读懂这张画面/);assert.match(result.textContent,/查看任务中心/);assert.doesNotMatch(result.textContent,/gpt-6-luna|max|后台状态暂时无法同步|反推在 OpenAI 后台执行/);await factory.action('factory-cancel',{});assert.equal(calls[1].path,'prompt-factory/'+pending.id+'/cancel');assert.equal(calls[1].options.method,'POST');assert.equal(notified.state,'failed');assert.match(factory.html(),/已停止这次反推/);}finally{factory.reset();dom.window.close();}
});
