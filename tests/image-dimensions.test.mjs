import test from 'node:test';
import assert from 'node:assert/strict';
import { fitDimensions } from '../public/image-dimensions.mjs';
import { modelCapabilities, sizeError } from '../public/image-options.mjs';

const modern = modelCapabilities('gpt-image-2.6-flare');

test('原图尺寸合法时保留原像素，锁定比例后改宽和改高双向联动', () => {
  assert.deepEqual(fitDimensions(1600, 1200, modern), { width: 1600, height: 1200, ratio: '4:3', adjusted: false });
  const wider = fitDimensions(3200, 1200, modern, { aspect: { width: 4, height: 3 }, axis: 'width' });
  assert.equal(wider.width, 3200); assert.equal(wider.height, 2400);
  const taller = fitDimensions(3200, 1440, modern, { aspect: { width: 16, height: 9 }, axis: 'height' });
  assert.equal(taller.width, 2560); assert.equal(taller.height, 1440);
});

test('不合规原图适配步长、像素总量与边长，优先保持比例', () => {
  for (const [width, height] of [[1920, 1080], [4032, 3024], [1000, 667], [300, 200], [8000, 1000], [1000, 8000]]) {
    const fitted = fitDimensions(width, height, modern);
    assert.equal(sizeError(`${fitted.width}x${fitted.height}`, modern), '');
    assert.equal(fitted.adjusted, true);
    if (width === 4032) assert.equal(fitted.width * 3, fitted.height * 4);
  }
  assert.equal(fitDimensions(0, 1200, modern), null);
  assert.equal(fitDimensions(NaN, 1200, modern), null);
});

test('固定尺寸模型选择最接近原图比例的支持尺寸', () => {
  const old = modelCapabilities('gpt-image-1.5');
  assert.equal(fitDimensions(1600, 900, old).ratio, '3:2');
  assert.equal(fitDimensions(900, 1600, old).ratio, '2:3');
  assert.equal(fitDimensions(1600, 1600, old).ratio, '1:1');
});
