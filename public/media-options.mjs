export const MAX_REFERENCE_IMAGES = 16;
export const MAX_REFERENCE_PAYLOAD = Math.floor(3.7 * 1024 * 1024);
export const GIF_DEFAULTS = { frameCount: 9, frameDurationMs: 200 };

export function supportsGif(id) { return /^gpt-image-2\.6-(?:sunburst|flare)(?:-\d{4}-\d{2}-\d{2})?$/.test(id || ''); }
export function gifError(frameCount, frameDurationMs) {
  if (!Number.isInteger(frameCount) || frameCount < 2 || frameCount > 16) return 'GIF 帧数需为 2–16 的整数。';
  if (!Number.isInteger(frameDurationMs) || frameDurationMs < 20 || frameDurationMs > 2000) return '每帧时长需为 20–2000 毫秒的整数。';
  return '';
}
export function mediaExtension(work) { return ({ 'image/gif': 'gif', 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' })[work.mime] || 'jpg'; }
export function animationSummary(work) {
  if (work.mime !== 'image/gif') return '';
  return ['GIF 动图', Number.isInteger(work.frameCount) ? work.frameCount + ' 帧' : '', Number.isFinite(work.durationMs) ? (work.durationMs / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' 秒' : ''].filter(Boolean).join(' · ');
}
export function referenceFilesError(files, existingCount) {
  if (files.length + existingCount > MAX_REFERENCE_IMAGES) return `最多添加 ${MAX_REFERENCE_IMAGES} 张参考图，当前已有 ${existingCount} 张。`;
  for (const file of files) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return `${file.name}：请使用 PNG、JPEG 或 WebP 静态图片。`;
    if (file.size > 8 * 1024 * 1024) return `${file.name}：单张图片不能超过 8 MB。`;
  }
  return '';
}
export async function prepareReferences(sources, selection, encode) {
  if (!sources.length || sources.length > MAX_REFERENCE_IMAGES) throw new Error(`请选择 1–${MAX_REFERENCE_IMAGES} 张参考图。`);
  const limit = Math.floor(MAX_REFERENCE_PAYLOAD / sources.length), images = [];
  let mask;
  for (const [index, source] of sources.entries()) {
    const result = await encode(source, index === 0 ? selection : null, limit);
    images.push(result.image);
    if (index === 0) mask = result.mask;
  }
  if (images.reduce((sum, image) => sum + image.length, mask?.length || 0) > MAX_REFERENCE_PAYLOAD) throw new Error('参考图总大小过大，请减少图片数量后重试。');
  return { images, ...(mask ? { mask } : {}) };
}

export async function finishReferenceUpload({ upload, checksum }, { file, image, post, isCurrent, report }) {
  if (!isCurrent()) return;
  const body = new FormData();
  for (const [name, value] of Object.entries(upload.fields)) body.append(name, value);
  body.append('file', file, 'reference');
  // 跨站表单不读取 OSS 响应，即使直传断线也先由站内核对，再决定是否补传。
  let interrupted = false;
  try {
    await fetch(upload.url, { method: 'POST', body, mode: 'no-cors', credentials: 'omit',
      referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30_000) });
  } catch {
    interrupted = true;
  }
  if (!isCurrent()) return;
  report(interrupted ? '直传连接中断，正在核对图片' : '正在校验图片');
  try {
    return await post({ checksum });
  } catch (error) {
    if (error.code !== 'reference_not_received' || !isCurrent()) throw error;
    report('直传未到达，正在经服务器上传');
    return post({ image });
  }
}
