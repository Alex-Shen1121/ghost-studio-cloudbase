import { imageFailureHTML } from './image-feedback.mjs';
import { formatBytes } from './pricing.mjs';

export function createAccountHistory({ request, esc, icon, toast, rerender, openDialog, closeDialog }) {
  const fresh = () => ({ account: null, rows: [], total: 0, deletedCount: 0, cursor: null, loading: false, loaded: false, error: '' });
  let state = fresh(), epoch = 0, selected = -1;
  const date = row => row.timestamp ? new Date(row.timestamp).toLocaleString('zh-CN', { hour12: false }) : row.created || '时间未记录';
  const size = row => row.size ? row.size.replace('x', ' × ') : '尺寸未记录';
  function html() {
    const user = state.account;
    return `<section class="account-history"><div class="history-heading"><div><button class="text-btn" data-action="admin-account-history-back">${icon('chevron-left')}全部账户</button><h2>${esc(user.displayName || user.username)}的生成记录</h2><p class="small muted">@${esc(user.username)}${user.disabled ? ' · 账户已停用' : ''}${state.loaded ? ` · ${state.total} 条记录${state.deletedCount ? ' · '+state.deletedCount+' 张已删除' : ''}` : ''}</p></div><button class="btn" data-action="admin-account-history-refresh" ${state.loading ? 'disabled' : ''}>${icon('refresh')}刷新</button></div>
      ${state.error ? `<p class="error-inline" role="alert">${esc(state.error)}</p>` : ''}
      ${!state.loaded ? `<p class="admin-empty" role="status">${state.loading ? '正在读取生成记录…' : '记录尚未加载，请点击刷新重试。'}</p>` : state.rows.length ? `<div class="account-history-grid">${state.rows.map(row => `<button class="history-card" data-action="admin-account-history-view" data-key="${esc(row.key)}" aria-label="查看${esc(row.title)}"><div class="history-card-image" data-image-view>${row.deleted ? `<div class="history-deleted">${icon('image')}<span>原图已删除</span></div>` : `<img data-preview-image src="${esc(row.image)}" alt="${esc(row.title)}" loading="lazy">${imageFailureHTML(icon,true)}`}${row.mime === 'image/gif' ? '<span class="history-format">GIF</span>' : ''}</div><div class="history-card-info"><h3>${esc(row.title)}</h3><p>${esc(row.model || '模型未记录')}</p><div><span>${esc(size(row))}</span><span>${Number.isFinite(row.fileBytes) ? formatBytes(row.fileBytes) : '大小未记录'}</span></div><time>${esc(date(row))}</time></div></button>`).join('')}</div><div class="history-pagination"><span class="small muted">已显示 ${state.rows.length} / ${state.total} 条 · 按生成时间倒序</span>${state.cursor ? `<button class="btn" data-action="admin-account-history-more" ${state.loading ? 'disabled' : ''}>${state.loading ? '正在加载…' : '加载更多'}</button>` : ''}</div>` : '<div class="history-empty">'+icon('image')+'<h3>还没有图片生成记录</h3><p>这个账户生成的图片会显示在这里。</p></div>'}
      ${state.deletedCount ? '<p class="account-admin-note">已删除图片仅展示现有历史信息，原图无法查看。较早记录的部分参数可能未保存。</p>' : ''}</section>`;
  }
  async function load(more = false) {
    if (!state.account || state.loading || (more && !state.cursor)) return;
    const token = epoch, id = state.account.id;
    state.loading = true; state.error = ''; rerender();
    try {
      const data = await request('admin/accounts/' + id + '/history' + (more ? '?cursor=' + encodeURIComponent(state.cursor) : ''));
      if (token !== epoch) return;
      state.account = data.account; state.rows = more ? [...new Map([...state.rows, ...data.works].map(row => [row.key, row])).values()] : data.works;
      state.total = data.total; state.deletedCount = data.deletedCount; state.cursor = data.cursor; state.loaded = true;
    } catch (error) { if (token === epoch) state.error = error.message; }
    finally { if (token === epoch) { state.loading = false; rerender(); } }
  }
  async function open(user) { epoch++; selected = -1; state = { ...fresh(), account: { id: user.id, username: user.username, displayName: user.displayName, disabled: user.disabled } }; await load(); }
  function viewer(key) {
    selected = state.rows.findIndex(row => row.key === key); const row = state.rows[selected]; if (!row) return;
    openDialog('生成记录', `<div class="history-viewer-nav"><span>${esc(state.account.displayName || state.account.username)} · ${selected + 1} / ${state.rows.length}</span><div><button class="icon-btn" data-action="admin-account-history-prev" aria-label="上一张图片" ${selected <= 0 ? 'disabled' : ''}>${icon('chevron-left')}</button><button class="icon-btn" data-action="admin-account-history-next" aria-label="下一张图片" ${selected >= state.rows.length - 1 ? 'disabled' : ''}>${icon('chevron-right')}</button></div></div><div class="history-viewer-image" data-image-view>${row.deleted ? '<div class="history-deleted">'+icon('image')+'<span>原图已删除</span></div>' : `<img data-preview-image src="${esc(row.image)}" alt="${esc(row.title)}">${imageFailureHTML(icon)}`}</div><h3 class="history-viewer-title">${esc(row.title)}</h3><dl class="history-viewer-meta"><div><dt>图像模型</dt><dd>${esc(row.model || '未记录')}</dd></div><div><dt>生成时间</dt><dd>${esc(date(row))}</dd></div><div><dt>尺寸 / 比例</dt><dd>${esc(size(row))}${row.ratio ? ' · '+esc(row.ratio) : ''}</dd></div><div><dt>文件大小</dt><dd>${Number.isFinite(row.fileBytes) ? formatBytes(row.fileBytes) : '未记录'}</dd></div><div><dt>生成质量</dt><dd>${esc(row.quality || row.qualityCode || '未记录')}</dd></div><div><dt>思考强度</dt><dd>${esc(({low:'低',medium:'中',high:'高'})[row.complexity] || row.complexity || '模型默认 / 未记录')}</dd></div>${row.batchCount > 1 ? `<div><dt>同批生成</dt><dd>第 ${(row.batchIndex ?? 0) + 1} / ${row.batchCount} 张</dd></div>` : ''}${row.frameCount ? `<div><dt>GIF 动画</dt><dd>${row.frameCount} 帧${row.durationMs ? ' · '+(row.durationMs / 1000)+' 秒' : ''}</dd></div>` : ''}</dl><div class="history-prompt-heading"><h3>完整提示词</h3>${row.prompt ? '<button class="text-btn" data-action="admin-account-history-copy">'+icon('copy')+'复制</button>' : ''}</div><p class="history-prompt">${esc(row.prompt || '这条历史记录未保存提示词。')}</p>`, 'account-history-dialog');
  }
  async function handleAction(action, button) {
    if (action === 'admin-account-history-back') { reset(); closeDialog?.(); rerender(); }
    if (action === 'admin-account-history-refresh') await load();
    if (action === 'admin-account-history-more') await load(true);
    if (action === 'admin-account-history-view') viewer(button.dataset.key);
    if (action === 'admin-account-history-prev' && selected > 0) viewer(state.rows[selected - 1].key);
    if (action === 'admin-account-history-next' && selected < state.rows.length - 1) viewer(state.rows[selected + 1].key);
    if (action === 'admin-account-history-copy') { const prompt = state.rows[selected]?.prompt; if (!prompt) return; try { await navigator.clipboard.writeText(prompt); toast('提示词已复制'); } catch { toast('请选中提示词文字后复制。'); } }
  }
  function reset() { epoch++; selected = -1; state = fresh(); }
  return { html, open, handleAction, reset, active: () => Boolean(state.account) };
}
