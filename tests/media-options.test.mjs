import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_REFERENCE_PAYLOAD, supportsGif, gifError, mediaExtension, referenceFilesError, prepareReferences, animationSummary } from '../public/media-options.mjs';
import { gifInfo } from '../server/gif.mjs';
import { modelCapabilities } from '../public/image-options.mjs';

export function animatedGif() {
  const header = '47494638396101000100800000000000ffffff';
  const frame = color => '21f90400140000002c0000000001000100000202' + (color ? '4c' : '44') + '0100';
  return Buffer.from(header + frame(0) + frame(1) + '3b', 'hex');
}

test('GIF 参数仅适用于 2.6，帧数与时长校验，下载扩展名保留动图', () => {
  for (const model of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.6-flare-2026-11-04']) {
    assert.equal(supportsGif(model), true); assert.ok(modelCapabilities(model).outputFormats.includes('gif'));
  }
  assert.equal(supportsGif('gpt-image-2.5-flare'), false);
  assert.equal(gifError(9, 200), '');
  for (const count of [1, 17, 2.5, NaN]) assert.ok(gifError(count, 200));
  for (const delay of [0, 19, 2001, NaN]) assert.ok(gifError(9, delay));
  assert.equal(mediaExtension({ mime: 'image/gif' }), 'gif');
  assert.match(animationSummary({ mime: 'image/gif', frameCount: 2, durationMs: 400 }), /2 帧 · 0.4 秒/);
});

test('读取 GIF 实际尺寸、帧数和时长，拒绝截断或损坏的动图', () => {
  const gif = animatedGif();
  assert.deepEqual(gifInfo(gif), { width: 1, height: 1, frameCount: 2, durationMs: 400 });
  assert.throws(() => gifInfo(gif.subarray(0, -1)));
  assert.throws(() => gifInfo(Buffer.from('GIF89a')));
  const corrupted = Buffer.from(gif); corrupted[6] = 0; assert.throws(() => gifInfo(corrupted));
});

test('多参考图保持顺序、共享上传容量，涂选只随第一张发送', async () => {
  const calls = [];
  const result = await prepareReferences(['主体', '风格', '背景'], '选区', async (source, selection, limit) => { calls.push({ source, selection, limit }); return { image: source, ...(selection ? { mask: selection } : {}) }; });
  assert.deepEqual(result, { images: ['主体', '风格', '背景'], mask: '选区' });
  assert.deepEqual(calls.map(row => row.selection), ['选区', null, null]);
  assert.ok(calls.every(row => row.limit === Math.floor(MAX_REFERENCE_PAYLOAD / 3)));
  await assert.rejects(() => prepareReferences([], null, () => {}));
  await assert.rejects(() => prepareReferences(Array(17).fill('图'), null, () => {}));
  await assert.rejects(() => prepareReferences(['图'], null, async () => ({ image: 'a'.repeat(MAX_REFERENCE_PAYLOAD + 1) })), /总大小/);
});

test('上传可以累加到 16 张，拒绝超限、超大与非静态图片', () => {
  const file = { name: '参考图.png', type: 'image/png', size: 123 };
  assert.equal(referenceFilesError([file, file], 14), '');
  assert.match(referenceFilesError([file, file], 15), /最多添加 16/);
  assert.match(referenceFilesError([{ ...file, size: 9 * 1024 * 1024 }], 0), /8 MB/);
  assert.match(referenceFilesError([{ ...file, type: 'image/gif' }], 0), /静态图片/);
});
