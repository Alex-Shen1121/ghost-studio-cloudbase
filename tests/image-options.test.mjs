import test from 'node:test';
import assert from 'node:assert/strict';
import { modelCapabilities, sizePresets, sizeError, ratioOf, isExperimental } from '../public/image-options.mjs';
import { imagePayload } from '../server/api.mjs';

test('全部预设尺寸满足各模型限制，4K 与竖版 4K 保留精确像素',()=>{
  for(const id of ['gpt-image-2','gpt-image-2-2026-04-21','gpt-image-2.5-flare','gpt-image-2.5-sunburst-2026-09-08','gpt-image-2.6-sunburst','gpt-image-2.6-flare']){
    const model=modelCapabilities(id);assert.equal(model.ratios.length,15);
    for(const ratio of model.ratios)for(const value of sizePresets(model,ratio)){
      assert.equal(sizeError(value.size,model),'');
      const [w,h]=value.size.split('x').map(Number),[a,b]=ratio.split(':').map(Number);assert.equal(w*b,h*a);
    }
    assert.equal(sizePresets(model,'16:9').find(value=>value.id==='ultra').size,'3840x2160');
    assert.equal(sizePresets(model,'9:16').find(value=>value.id==='ultra').size,'2160x3840');
  }
});

test('自定义宽高校验步长、边长、像素量与比例，旧模型保留固定尺寸',()=>{
  const modern=modelCapabilities('gpt-image-2.6-flare');
  for(const size of ['1024x640','1600x1200','3840x2160','2160x3840','2880x2880'])assert.equal(sizeError(size,modern),'');
  for(const size of ['1000x1000','4000x2000','16x3840','512x512','3072x3072','0x1024','1024.5x1024','auto'])assert.notEqual(sizeError(size,modern),'');
  assert.equal(ratioOf('1600x1200'),'4:3');assert.equal(isExperimental('3840x2160',modern),true);assert.equal(isExperimental('1536x1024',modern),false);
  for(const id of ['gpt-image-1-mini','gpt-image-1.5','chatgpt-image-latest','gpt-image-future']){
    const model=modelCapabilities(id);assert.equal(model.customSize,false);assert.equal(sizePresets(model,'1:1').length,1);
    assert.equal(sizeError('1024x1024',model),'');assert.notEqual(sizeError('2048x2048',model),'');
  }
});

test('服务端将用户的有效分辨率传给 OpenAI，并拒绝伪造或不匹配尺寸',()=>{
  const model=modelCapabilities('gpt-image-2.6-sunburst'),input={prompt:'测试图片',count:1,mode:'generate',quality:'low',ratio:'custom',size:'1600x1200'};
  assert.equal(imagePayload(input,model,'owner').size,'1600x1200');
  // 缓存页面或历史作品带回旧风格字段时，也只发送用户填写的提示词。
  assert.equal(imagePayload({...input,style:'摄影'},model,'owner').prompt,input.prompt);
  assert.equal(imagePayload({...input,ratio:'16:9',size:'3840x2160'},model,'owner').size,'3840x2160');
  assert.throws(()=>imagePayload({...input,ratio:'16:9',size:'1024x1024'},model,'owner'),/比例不一致/);
  assert.throws(()=>imagePayload({...input,size:'1000x1000'},model,'owner'),/16/);
  assert.throws(()=>imagePayload(input,modelCapabilities('gpt-image-1.5'),'owner'),/比例/);
});
