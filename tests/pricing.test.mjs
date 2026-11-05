import test from 'node:test';
import assert from 'node:assert/strict';
import { outputEstimate, usageCost, formatBytes } from '../public/pricing.mjs';

test('图像费用与官方计算器示例和旧模型价格表一致',()=>{
  assert.equal(outputEstimate('gpt-image-2.6-flare','1024x1024','low').tokens,823);
  assert.equal(outputEstimate('gpt-image-2.6-sunburst','1024x1024','low').usd,.02469);
  assert.equal(outputEstimate('gpt-image-2.5-flare-2026-09-08','1024x1024','low').tokens,196);
  assert.equal(outputEstimate('gpt-image-1.5','1536x1024','high').usd,.2);
  assert.equal(outputEstimate('gpt-image-1-mini','1024x1024','medium').usd,.011);
  assert.equal(outputEstimate('unknown-model','1024x1024','low'),null);
  assert.equal(outputEstimate('gpt-image-1.5','3840x2160','high'),null);
});
test('缺少用量不能当作免费，文件大小按真实字节显示',()=>{
  assert.equal(usageCost('gpt-image-2.6-flare',{total_tokens:42}),null);
  assert.equal(formatBytes(1148223),'1.10 MB');assert.equal(formatBytes(1024),'1.0 KB');assert.equal(formatBytes(null),'大小待读取');
});
