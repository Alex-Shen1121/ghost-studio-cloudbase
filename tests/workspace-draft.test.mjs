import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftStorage, DRAFT_PREFIX, restoreDraft } from '../public/workspace-draft.mjs';
import { modelCapabilities, countError, sizeError } from '../public/image-options.mjs';
const qualityLabels={low:'快速',medium:'标准',high:'精细',xhigh:'极精细',max:'最高'};

test('草稿存储拒绝缺少账户、账户间隔离，删除失败用空记录覆盖',()=>{
  const entries=new Map(),notices=[];
  const storage={getItem:key=>entries.get(key),setItem:(key,value)=>entries.set(key,value),removeItem:()=>{throw new Error('remove denied');}};
  const drafts=createDraftStorage(()=>storage,message=>notices.push(message));
  drafts.write(null,{prompt:'匿名'});assert.equal(entries.size,0);
  drafts.write('a',{prompt:'A'});drafts.write('b',{prompt:'B'});
  assert.equal(drafts.read('a').prompt,'A');assert.equal(drafts.read('b').prompt,'B');
  drafts.remove('a');assert.equal(drafts.read('a'),null);assert.equal(drafts.read('b').prompt,'B');assert.equal(notices.length,0);
  storage.setItem=()=>{throw new Error('quota');};drafts.write('a',{});drafts.remove('b');assert.equal(notices.length,2);assert.match(notices[1],/旧稿可能/);
  assert.ok(entries.has(DRAFT_PREFIX+'b'));
});

test('移除模型后不支持的格式、比例、质量、强度降级且给出提示',()=>{
  const model=modelCapabilities('gpt-image-1.5');
  const {values,notices}=restoreDraft({prompt:'原文',selectedModel:'gone',ratio:'9:16',lastRatio:'9:16',resolution:'ultra',customWidth:1536,customHeight:1024,count:2,quality:'最高',complexity:'medium',outputFormat:'gif',frameCount:9,frameDurationMs:200},[model],model.id,qualityLabels);
  assert.equal(values.outputFormat,'jpeg');assert.equal(values.selectedModel,model.id);assert.equal(values.ratio,'3:2');assert.equal(values.quality,'快速');assert.equal(countError(values.count),'');assert.equal(sizeError(model.sizes[values.ratio],model),'');
  for(const text of ['原模型','比例','分辨率','质量','思考强度','输出格式'])assert.ok(notices.some(notice=>notice.includes(text)),text);
});

test('空模型目录仍恢复文本，超长或非文本提示词明确清空',()=>{
  for(const prompt of ['保留全文',null,'长'.repeat(32001)]){
    const {values,notices}=restoreDraft({prompt},[],null,qualityLabels);
    assert.equal(values.selectedModel,'');assert.equal(values.prompt,prompt==='保留全文'?prompt:'');assert.match(notices.join(' '),/没有可用模型/);
    if(prompt!=='保留全文')assert.match(notices.join(' '),/提示词无效或过长/);
  }
});
