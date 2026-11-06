import test from 'node:test';
import assert from 'node:assert/strict';
import { compareWorks, workSelection, stepWork } from '../public/work-selection.mjs';

test('四张同批图片完整保留，刷新后按批次序号左右切换',()=>{
  const batch=Array.from({length:4},(_,i)=>({id:'image-'+i,batchId:'batch-a',batchIndex:i,timestamp:200}));
  const works=[{id:'older',timestamp:100},batch[3],batch[1],batch[0],batch[2]].sort(compareWorks);
  assert.deepEqual(works.slice(0,4).map(w=>w.id),batch.map(w=>w.id));
  const selection=workSelection(works,'image-0');assert.equal(selection.items.length,4);assert.equal(selection.grouped,true);assert.equal(selection.index,0);
  assert.equal(stepWork(works,'image-0',1),'image-1');assert.equal(stepWork(works,'image-1',-1),'image-0');
  assert.equal(stepWork(works,'image-3',1),'image-3');assert.equal(stepWork(works,'image-0',-1),'image-0');
});
test('旧图片没有批次信息时仍能浏览作品，示例和上传原图不混入切换',()=>{
  const works=[{id:'first',timestamp:2},{id:'second',timestamp:1}];
  assert.equal(workSelection(works,'first').grouped,false);assert.equal(stepWork(works,'first',1),'second');
  assert.equal(workSelection(works,'uploaded-reference').items.length,0);assert.equal(stepWork(works,'sample',1),null);
});
