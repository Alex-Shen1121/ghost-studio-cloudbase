import { createAccountHistory } from './account-history.js';
export function createAccountAdmin({ request, esc, icon, toast, rerender, getUser, openDialog, closeDialog }) {
  const fresh = () => ({ accounts: [], loaded: false, loading: false, busyId: null, error: '' });
  let state = fresh();
  const history = createAccountHistory({request,esc,icon,toast,rerender,openDialog,closeDialog});
  const number = value => new Intl.NumberFormat('zh-CN').format(value);

  function html() {
    if (history.active()) return history.html();
    const active = state.accounts.filter(user => !user.disabled).length;
    const total = state.accounts.reduce((sum, user) => sum + user.imageCount, 0);
    return `<section class="admin-list account-admin" aria-label="账户管理"><div class="admin-list-heading"><div><h2>全部账户${state.loaded ? ` <span class="muted">${number(state.accounts.length)}</span>` : ''}</h2><p class="small muted">${state.loaded ? `${active} 个已启用 · 累计生成 ${number(total)} 张` : '查看账户状态与生成记录'}</p></div><button class="text-btn" data-action="admin-account-refresh" ${state.loading || state.busyId ? 'disabled' : ''}>${icon('refresh')}刷新</button></div>
      ${state.error ? `<p class="error-inline" role="alert">${esc(state.error)}</p>` : ''}
      ${!state.loaded ? `<p class="admin-empty" role="status">${state.loading ? '正在加载账户…' : '账户尚未加载'}</p>` : state.accounts.length ? `<div class="account-table-wrap"><table class="account-table"><caption class="sr-only">全部账户及按模型分类的累计生成张数</caption><thead><tr><th scope="col">账户</th><th scope="col" class="num">累计生成</th><th scope="col">按模型统计</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead><tbody>${state.accounts.map(user => `<tr data-disabled="${user.disabled}">
        <th scope="row" class="admin-account-identity"><strong>${esc(user.displayName)}</strong><span>@${esc(user.username)}</span><small>${user.role === 'admin' ? '超级管理员' : '普通账户'}</small></th>
        <td class="account-total num">${number(user.imageCount)} <small>张</small></td>
        <td class="account-model-cell">${user.modelCounts.length ? `<ul class="account-models">${user.modelCounts.map(row => `<li><span>${esc(row.model || '未记录模型')}</span><span class="num">${number(row.imageCount)} <small>张</small></span></li>`).join('')}</ul>` : '<span class="muted">尚未生成图片</span>'}</td>
        <td class="account-state"><span class="${user.disabled ? 'muted' : 'account-enabled'}">${user.disabled ? '已停用' : '已启用'}</span></td>
        <td class="account-action"><div><button class="text-btn" data-action="admin-account-history" data-id="${esc(user.id)}">查看记录</button>${user.id === getUser()?.id ? '<span class="muted">当前账户</span>' : `<button class="text-btn ${user.disabled ? '' : 'danger'}" data-action="admin-account-toggle" data-id="${esc(user.id)}" aria-label="${user.disabled ? '启用' : '停用'}账户 ${esc(user.username)}" ${state.busyId ? 'disabled' : ''}>${state.busyId === user.id ? '保存中…' : user.disabled ? '启用' : '停用'}</button>`}</div></td>
      </tr>`).join('')}</tbody></table></div>` : '<p class="admin-empty">暂无账户。</p>'}
      <p class="account-admin-note">按账户累计统计，包含已删除的图片。停用会终止登录权限，作品与生成记录保留；账户不能删除。</p></section>`;
  }

  async function refresh() {
    if (state.loading || state.busyId) return;
    state.loading = true; state.error = ''; rerender();
    try { const data = await request('admin/accounts'); state.accounts = data.accounts; state.loaded = true; }
    catch (error) { state.error = error.message; }
    finally { state.loading = false; rerender(); }
  }

  async function toggle(id) {
    if (state.busyId || state.loading) return;
    const user = state.accounts.find(row => row.id === id);
    if (!user || user.id === getUser()?.id) return;
    state.busyId = id; state.error = ''; rerender();
    try {
      const result = await request('admin/accounts/' + id, { method: 'PATCH', body: JSON.stringify({ enabled: user.disabled, expectedStatusRevision: user.statusRevision }) });
      Object.assign(user, result.account);
      toast(user.disabled ? '账户已停用，作品与生成记录已保留。' : '账户已启用，可以重新登录。');
    } catch (error) {
      state.error = error.message; toast(error.message);
      if (error.code === 'account_state_conflict') { state.busyId = null; await refresh(); }
    } finally { state.busyId = null; rerender(); }
  }

  return { html, refresh, handleAction: (action, button) => { if(action === 'admin-account-history'){ const user=state.accounts.find(row=>row.id===button.dataset.id); return user ? history.open(user) : undefined; } if(action.startsWith('admin-account-history-'))return history.handleAction(action,button); return action === 'admin-account-refresh' ? refresh() : action === 'admin-account-toggle' ? toggle(button.dataset.id) : undefined; },
    ensureLoaded: () => { if (!state.loaded && !state.loading && !state.error) return refresh(); }, reset: () => { state = fresh(); history.reset(); } };
}
