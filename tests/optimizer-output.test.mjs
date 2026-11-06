import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizationPayload, optimizationResult } from '../server/prompt-optimizer.mjs';
import { OPTIMIZER_DEFAULTS } from '../public/optimizer-options.mjs';
const response=value=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
test('输出为空、格式异常、超长、拒绝或未完成时不接收；32000 字完整保留',()=>{
  const valid={candidate:'x'.repeat(32000),changes:['保留原意。']};assert.deepEqual(optimizationResult(response(valid)),valid);
  for(const value of [null,[],{}, {...valid,candidate:' '},{...valid,candidate:'x'.repeat(32001)},{...valid,changes:[]},{...valid,changes:[null]},{...valid,changes:['x'.repeat(241)]},{...valid,extra:true}])assert.throws(()=>optimizationResult(response(value)));
  for(const value of [{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'not json'}]}]},{status:'incomplete',output:[]},{status:'completed',output:[{type:'message',content:[{type:'refusal'}]}]},{status:'failed',output:[]}])assert.throws(()=>optimizationResult(value));
  const input={prompt:'# 主体\n\n'+('猫'.repeat(31993)),mode:'edit',outputFormat:'gif'};
  assert.equal(JSON.parse(optimizationPayload(input,OPTIMIZER_DEFAULTS,'owner').input).prompt,input.prompt);
  assert.throws(()=>optimizationPayload(input,{model:'unknown',effort:'xhigh'},'owner'),/配置不可用/);
});
