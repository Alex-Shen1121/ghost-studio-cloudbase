// 按 GIF 块结构读取实际尺寸、帧数和时长，跳过压缩像素数据，避免误认数据中的分隔字节。
export function gifInfo(bytes) {
  const fail = () => { throw new Error('GIF 数据不完整或格式不正确。'); };
  let offset = 13, frameCount = 0, durationMs = 0, delay = 0;
  const word = i => bytes[i] | bytes[i + 1] << 8;
  const skip = count => { offset += count; if (offset > bytes.length) fail(); };
  const blocks = () => { while (true) { if (offset >= bytes.length) fail(); const length = bytes[offset++]; if (!length) break; skip(length); } };
  const signature = String.fromCharCode(...bytes.slice(0, 6));
  if (!['GIF87a', 'GIF89a'].includes(signature) || bytes.length < 14 || !word(6) || !word(8)) fail();
  const width = word(6), height = word(8);
  if (bytes[10] & 128) skip(3 * 2 ** ((bytes[10] & 7) + 1));
  while (offset < bytes.length) {
    const marker = bytes[offset++];
    if (marker === 0x3b) { if (!frameCount) fail(); return { width, height, frameCount, durationMs }; }
    if (marker === 0x21) {
      if (offset >= bytes.length) fail();
      const label = bytes[offset++];
      if (label === 0xf9) {
        if (offset + 6 > bytes.length || bytes[offset] !== 4 || bytes[offset + 5] !== 0) fail();
        delay = word(offset + 2) * 10; skip(6);
      } else blocks();
    } else if (marker === 0x2c) {
      if (offset + 9 > bytes.length) fail();
      const packed = bytes[offset + 8]; skip(9);
      if (packed & 128) skip(3 * 2 ** ((packed & 7) + 1));
      skip(1); blocks(); frameCount++; durationMs += delay; delay = 0;
    } else fail();
  }
  fail();
}
