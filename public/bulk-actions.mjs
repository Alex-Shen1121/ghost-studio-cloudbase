import { mediaExtension } from './media-options.mjs';

export async function processSelected(items, action, concurrency = 3) {
  const outcomes = new Array(items.length); let index = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = index++, item = items[current];
      try { outcomes[current] = { item, ok: true, value: await action(item) }; }
      catch (error) { outcomes[current] = { item, ok: false, error }; }
    }
  }));
  return outcomes;
}

export function downloadName(work, index) {
  const title = String(work.title || '作品').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').slice(0, 60);
  return `${String(index + 1).padStart(3, '0')}-${title}.${mediaExtension(work)}`;
}

export async function downloadArchive(works) {
  const limit = 200 * 1024 * 1024;
  if (works.reduce((sum, work) => sum + (work.fileBytes || 0), 0) > limit) throw new Error('所选原图超过 200 MB，请分批下载。');
  let total = 0;
  const results = await processSelected(works, async (work) => {
    let response;
    try { response = await fetch(work.image, { credentials: 'same-origin', signal: AbortSignal.timeout(30000) }); }
    catch { throw new Error('部分原图下载失败，请检查网络后重试。'); }
    if (!response.ok) throw new Error('部分原图无法读取，请刷新作品库后再试。');
    const data = new Uint8Array(await response.arrayBuffer()); total += data.length;
    if (total > limit) throw new Error('所选原图超过 200 MB，请分批下载。');
    return data;
  });
  const failure = results.find(result => !result.ok);
  if (failure) throw failure.error;
  const { zipSync } = await import('./vendor/fflate.mjs');
  const files = Object.fromEntries(results.map((result, index) => [downloadName(result.item, index), result.value]));
  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
}
