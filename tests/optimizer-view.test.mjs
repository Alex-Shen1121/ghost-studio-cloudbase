import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPromptOptimizer } from '../public/prompt-optimizer.mjs';
import { createOptimizerAdmin } from '../public/optimizer-admin.mjs';

function setup(t,request) {
  const dom=new JSDOM('<button data-action="opt-open"></button><div id="modal"></div>'),doc=dom.window.document;
  let prompt='  # 主体\n\n- 两只猫\n ',version=0,optimizer;
  optimizer=createPromptOptimizer({request,esc:String,icon:()=>'',toast:()=>{},document:doc,openDialog:(title,html)=>doc.getElementById('modal').innerHTML=html,closeDialog:()=>optimizer.closed(),getPrompt:()=>prompt,getVersion:()=>version,getContext:()=>({mode:'generate',outputFormat:'jpeg'}),setPrompt:value=>{prompt=value;version++;optimizer.invalidateUndo();},onChange:()=>{}});
  t.after(()=>{optimizer.reset();dom.window.close();});
  return {optimizer,doc,get:()=>prompt,change:value=>{prompt=value;version++;optimizer.invalidateUndo();}};
}
const result={candidate:'# 主体\n\n- 两只猫，柔和光线\n',changes:['<img src=x onerror=alert(1)>']};
test('要求改动立即失效，空候选不可应用，原文版本变化阻止覆盖',async t=>{
  const {optimizer:o,doc,get,change}=setup(t,async()=>result);o.open();await o.start();assert.equal(doc.querySelector('#opt-change-list img'),null);
  o.input({id:'opt-intent',value:'日落'});o.apply();assert.match(get(),/两只猫/);assert.equal(doc.getElementById('opt-apply').disabled,true);
  o.input({id:'opt-intent',value:''});assert.equal(doc.getElementById('opt-apply').disabled,true);await o.start();
  o.input({id:'opt-candidate',value:' '});o.apply();assert.notEqual(get(),' ');o.input({id:'opt-candidate',value:result.candidate});
  const original=get();change('外部编辑');change(original);o.apply();assert.equal(get(),original);assert.match(doc.getElementById('opt-error').textContent,/重新优化/);
});
test('重复点击只有一个请求，取消和关闭后迟到响应不能污染新候选',async t=>{
  const pending=[];const {optimizer:o,doc}=setup(t,()=>new Promise(resolve=>pending.push(resolve)));
  o.open();const old=o.start();o.start();assert.equal(pending.length,1);o.cancel();o.input({id:'opt-intent',value:'新要求'});
  const fresh=o.start();pending[0]({candidate:'过期',changes:['过期']});await old;assert.equal(doc.getElementById('opt-candidate').value,'');pending[1](result);await fresh;assert.equal(doc.getElementById('opt-candidate').value,result.candidate);
  const closed=o.start();o.closed();o.open();pending[2]({candidate:'已关闭的旧结果',changes:['过期']});await closed;assert.equal(doc.getElementById('opt-candidate').value,result.candidate);assert.equal(doc.getElementById('opt-intent').value,'新要求');
});
test('失败保留要求与已有候选，可重试；撤销精确还原且编辑后失效',async t=>{
  let fail=false;const {optimizer:o,doc,get,change}=setup(t,async()=>{if(fail)throw new Error('连接失败');return result;});const original=get();
  o.open();o.input({id:'opt-intent',value:'光线'});await o.start();fail=true;await o.start();assert.equal(doc.getElementById('opt-candidate').value,result.candidate);assert.match(doc.getElementById('opt-error').textContent,/连接失败/);assert.equal(get(),original);
  fail=false;await o.start();o.apply();assert.equal(get(),result.candidate);o.undo();assert.equal(get(),original);
  o.open();await o.start();o.apply();change('手动编辑');o.undo();assert.equal(get(),'手动编辑');assert.equal(o.undoHTML(),'');
});
test('优化配置独立读取与保存，刷新中不能提交，默认不可用明确显示',async()=>{
  const calls=[];let release,rendered;const admin=createOptimizerAdmin({request:async(path,options)=>{calls.push({path,options});if(options)return {model:'gpt-6-luna',effort:'max',revision:'next',models:['gpt-6-luna']};return new Promise(resolve=>release=resolve);},esc:String,icon:()=>'',toast:()=>{},rerender:()=>rendered=admin.html()});
  const loading=admin.refresh();await admin.submit();assert.equal(calls.length,1);release({model:'gpt-6.1-sol',effort:'xhigh',revision:null,models:['gpt-6-luna']});await loading;assert.match(rendered,/不会自动切换/);
  admin.input({name:'model',value:'gpt-6-luna'});admin.input({name:'effort',value:'max'});await admin.submit();assert.equal(calls[1].path,'admin/prompt-optimizer');assert.deepEqual(JSON.parse(calls[1].options.body),{model:'gpt-6-luna',effort:'max',revision:null});admin.reset();
});
