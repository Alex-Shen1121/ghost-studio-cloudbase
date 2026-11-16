export function imageFailureHTML(icon,compact=false){
  if(compact)return `<span class="image-failure image-failure-compact" role="img" aria-label="图片无法显示" hidden>${icon('image')}<strong>图片无法显示</strong></span>`;
  return `<div class="image-failure" role="alert" hidden>${icon('image')}<strong>图片无法显示</strong><p>原图可能已丢失或损坏，也可能是网络暂时异常。<br>请重新加载，或切换到其他图片。</p><button class="btn" data-action="retry-image">重新加载</button></div>`;
}
export function updateImageFeedback(image,failed){
  if(!image.matches?.('[data-preview-image]')||!image.isConnected)return;
  const view=image.closest('[data-image-view]');
  // 缩略图只更新自身，不能覆盖当前主图或同页其他图片的状态。
  const scope=view.matches('.preview-stage')?view.closest('.preview-column'):view.closest('dialog')||view;
  view.classList.toggle('image-unavailable',failed);
  view.querySelector('.image-failure').hidden=!failed;
  const retry=view.querySelector('[data-action="retry-image"]');if(retry){retry.disabled=false;retry.textContent='重新加载';}
  const status=scope.querySelector('[data-image-status]');if(status)status.textContent=failed?'加载失败':status.dataset.imageStatus;
  scope.querySelectorAll('[data-action="download"],[data-action="continue-edit"],[data-action="edit-work"]').forEach(button=>button.disabled=failed);
}
export function retryImage(button){
  const image=button.closest('[data-image-view]').querySelector('[data-preview-image]'),url=new URL(image.src);
  if(['http:','https:'].includes(url.protocol))url.searchParams.set('retry',Date.now());
  button.disabled=true;button.textContent='正在重新加载…';image.src=url.href;
}
