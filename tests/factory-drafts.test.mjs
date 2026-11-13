import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPromptFactory } from '../public/prompt-factory.js';
import { modelCapabilities } from '../public/image-options.mjs';
import { analysisPrompt } from '../public/prompt-format.mjs';
import { factoryFixture } from '../scripts/factory-fixture.mjs';

function setup(t,request){
  const dom=new JSDOM('<div id="root"></div>'),doc=dom.window.document;
  const records=['A','B'].map(id=>({...structuredClone(factoryFixture),id,analysis:{title:id,prompt:'原始结果 '+id,recommendations:factoryFixture.analysis.recommendations}}));
  const output={};
  const factory=createPromptFactory({
    request:request|| (async path=>path==='prompt-factory'?{config:{},tasks:records}:records.find(row=>path.endsWith('/'+row.id))),
    esc:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),icon:()=>'',toast:message=>output.notice=message,
    document:doc,navigator:{clipboard:{writeText:async value=>output.copied=value}},rerender:()=>doc.getElementById('root').innerHTML=factory.html(),
    prepareImage:async()=>factoryFixture.source,sourceData:async()=>'',getModels:()=>[modelCapabilities('gpt-image-2.6-flare')],getSelectedModel:()=>'',getTasks:()=>({analysisActiveCount:0}),onTask:()=>{},onHandoff:value=>output.handoff=value
  });
  const value=()=>doc.getElementById('factory-prompt')?.value;
  const edit=value=>{const el=doc.getElementById('factory-prompt');el.value=value;factory.input(el);};
  t.after(()=>{factory.reset();dom.window.close();});
  return {factory,doc,records,value,edit,output};
}

test('历史重复打开与 A→B→A 保留各自编辑稿，复制和带入逐字使用编辑稿',async t=>{
  const {factory,records,value,edit,output}=setup(t),original=structuredClone(records);
  const draftA='\n  A 的手动修改\n\n<保留格式> & 尾部空格  ',draftB='B 的手动修改';
  await factory.open('A');edit(draftA);await factory.open('A');assert.equal(value(),draftA);
  await factory.open('B');assert.equal(value(),'原始结果 B');edit(draftB);
  await factory.open('A');assert.equal(value(),draftA);
  await factory.action('factory-copy');await factory.action('factory-use');assert.equal(output.copied,draftA);assert.equal(output.handoff.prompt,draftA);
  await factory.refresh();await factory.finished([records[0]]);assert.equal(value(),draftA);
  await factory.open('B');assert.equal(value(),draftB);assert.deepEqual(records,original);
});

test('清空也是编辑稿；恢复只清除当前记录的编辑并恢复原始全文',async t=>{
  const {factory,doc,value,edit,output}=setup(t);
  await factory.open('B');edit('保留 B');await factory.open('A');edit('');
  await factory.open('A');assert.equal(value(),'');await factory.action('factory-copy');assert.equal(output.copied,'');
  await factory.action('factory-use');assert.equal(output.handoff,undefined);assert.match(output.notice,/请填写/);
  assert.equal(doc.querySelector('[data-action=factory-restore]').disabled,false);
  assert.match(doc.getElementById('factory-draft-status').textContent,/编辑稿/);
  await factory.action('factory-restore');assert.equal(value(),'原始结果 A');assert.equal(doc.querySelector('[data-action=factory-restore]').disabled,true);
  assert.match(doc.getElementById('factory-draft-status').textContent,/原始结果/);
  await factory.open('B');assert.equal(value(),'保留 B');await factory.open('A');assert.equal(value(),'原始结果 A');
  assert.match(doc.body.textContent,/不会同步到云端/);assert.match(doc.body.textContent,/刷新、关闭页面或退出登录后清除/);
});

test('新图与乱序历史响应不覆盖已有编辑，账户重置后旧请求不能带回编辑稿',async t=>{
  let resolveOld,delay=false;
  const {factory,value,edit}=setup(t,async path=>{
    if(delay)return new Promise(resolve=>resolveOld=resolve);
    return {...factoryFixture,id:path.split('/').at(-1)};
  });
  await factory.open('A');edit('旧账户 A 的私有编辑');
  await factory.files([{name:'新图片.jpg'}]);await factory.open('A');assert.equal(value(),'旧账户 A 的私有编辑');
  delay=true;const old=factory.open('A');delay=false;await factory.open('B');edit('旧账户 B 的私有编辑');
  resolveOld({...factoryFixture,id:'A'});await old;assert.equal(value(),'旧账户 B 的私有编辑');
  delay=true;const late=factory.open('B');factory.reset();delay=false;
  await factory.open('A');assert.equal(value(),analysisPrompt(factoryFixture.analysis));edit('新账户 A 的编辑');
  resolveOld({...factoryFixture,id:'B'});await late;assert.equal(value(),'新账户 A 的编辑');
  await factory.open('B');assert.equal(value(),analysisPrompt(factoryFixture.analysis));
});
