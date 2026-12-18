import { createOptimizerAdmin, createAgentAdmin } from './optimizer-admin.mjs';
import { createFactoryAdmin } from './factory-admin.mjs';
import { createAccountAdmin } from './account-admin.js';

export function createInviteAdmin({ request, esc, icon, toast, openDialog, closeDialog, rerender, onProviderChanged, budgetHTML, getUser = () => null }) {
  const fresh=()=>({loaded:false,loading:false,busy:false,error:'',revision:'',invites:[],created:[],tab:'invites',provider:null,providerLoading:false,providerBusy:false,providerError:'',draft:{count:5,label:'',codes:''}});
  let state=fresh();
  const factory=createFactoryAdmin({request,esc,icon,toast,rerender});
  const agent=createAgentAdmin({request,esc,icon,toast,rerender});
  const optimizer=createOptimizerAdmin({request,esc,icon,toast,rerender});
  const accounts=createAccountAdmin({request,esc,icon,toast,rerender,getUser,openDialog,closeDialog});
  function tabs(){return `<div class="admin-intro"><span class="admin-role">超级管理员</span><p>配置访问方式和图片服务，保存后直接生效。</p></div><nav class="admin-tabs" aria-label="后台设置"><button data-action="invite-tab-invites" aria-pressed="${state.tab==='invites'}">邀请码</button><button data-action="invite-tab-accounts" aria-pressed="${state.tab==='accounts'}">账户管理</button><button data-action="invite-tab-budget" aria-pressed="${state.tab==='budget'}">额度设置</button><button data-action="invite-tab-provider" aria-pressed="${state.tab==='provider'}">API 设置</button><button data-action="invite-tab-factory" aria-pressed="${state.tab==='factory'}">提示词工厂</button><button data-action="invite-tab-optimizer" aria-pressed="${state.tab==='optimizer'}">提示词优化</button><button data-action="invite-tab-agent" aria-pressed="${state.tab==='agent'}">Agent 创作</button></nav>`;}

  function providerHTML(){
    const value=state.provider;
    return `${tabs()}<section class="api-settings" aria-label="API 设置"><h2>OpenAI API Key</h2><p>配置图片服务使用的密钥，所有注册账户共享此服务。</p><div class="api-current"><div><strong>${value?.configured?'已配置密钥':state.providerLoading?'正在读取配置…':'尚未配置'}</strong><p>${value?.configured?esc(value.maskedKey):'保存有效密钥后即可生成图片'}${value?.modelCount!==null&&value?.modelCount!==undefined?' · '+value.modelCount+' 个图像模型':''}</p></div><button class="text-btn" data-action="invite-provider-refresh" ${state.providerLoading||state.providerBusy?'disabled':''}>${icon('refresh')}刷新</button></div><form id="api-key-form"><div class="form-field"><label for="admin-api-key">新的 API Key</label><input id="admin-api-key" name="key" type="password" required maxlength="4096" placeholder="粘贴完整的 OpenAI API Key" autocomplete="new-password" spellcheck="false"><p class="hint">仅支持 OpenAI 官方 API。密钥在服务端加密保存，不回显完整内容。</p></div><p class="error-inline" role="alert">${esc(state.providerError)}</p><button class="btn primary" type="submit" ${state.providerBusy||!value?'disabled':''}>${state.providerBusy?'正在验证…':'验证并保存'}</button></form></section>`;
  }
  function html() {
    if(state.tab==='optimizer')return tabs()+optimizer.html();
    if(state.tab==='agent')return tabs()+agent.html();
    if(state.tab==='factory')return tabs()+factory.html();
    if(state.tab==='accounts')return tabs()+accounts.html();
    if(state.tab==='provider')return providerHTML();
    if(state.tab==='budget')return tabs()+budgetHTML();
    const available = state.invites.filter(invite => invite.enabled && !invite.boundAccounts?.length).length;
    const disabled = state.busy || !state.loaded ? 'disabled' : '';
    return `${tabs()}
      <div class="admin-tools">
        <form id="invite-batch-form" class="admin-tool"><h2>批量生成</h2><p class="muted">每个邀请码仅供一个账户注册。</p>
          <div class="admin-form-row"><div class="form-field"><label for="invite-count">生成数量</label><input id="invite-count" name="count" type="number" min="1" max="50" value="${state.draft.count}" required><p class="hint">每次 1–50 个</p></div><div class="form-field"><label for="invite-batch-label">备注</label><input id="invite-batch-label" name="label" maxlength="80" placeholder="例如：朋友" value="${esc(state.draft.label)}"></div></div>
          <button class="btn primary" type="submit" ${disabled}>${icon('plus')}${state.busy ? '正在保存…' : '生成邀请码'}</button></form>
        <form id="invite-add-form" class="admin-tool"><h2>自定义邀请码</h2><p class="muted">填写自己想用的码，也可以一次添加多个。</p>
          <div class="form-field"><label for="invite-codes">邀请码</label><textarea id="invite-codes" name="codes" rows="2" maxlength="6500" required placeholder="每行一个邀请码" spellcheck="false" autocomplete="off">${esc(state.draft.codes)}</textarea></div>
          <button class="btn" type="submit" ${disabled}>${icon('plus')}添加邀请码</button></form>
      </div>
      <section class="admin-list" aria-label="邀请码列表"><div class="admin-list-heading"><div><h2>全部邀请码 <span class="muted">${state.invites.length}</span></h2><p class="small muted">${available} 个可注册 · ${state.invites.filter(invite=>invite.boundAccounts?.length).length} 个已使用</p></div><button class="text-btn" data-action="invite-refresh" ${state.loading || state.busy ? 'disabled' : ''}>${icon('refresh')}刷新</button></div>
        ${state.error ? `<p class="error-inline" role="alert">${esc(state.error)}</p>` : ''}
        ${!state.loaded ? `<p class="admin-empty" role="status">${state.loading ? '正在加载邀请码…' : '邀请码尚未加载'}</p>` : state.invites.length ? `<div class="invite-columns" aria-hidden="true"><span>邀请码</span><span>备注</span><span>状态</span><span>操作</span></div><ul class="invite-records">${state.invites.map(invite => `<li class="invite-record"><div class="invite-value">${esc(invite.code)}</div><span class="invite-label muted">${esc(invite.label || '未填写备注')}</span><span class="invite-status ${invite.enabled ? 'enabled' : ''}">${invite.boundAccounts?.length ? '已使用' : invite.enabled ? '可注册' : '已停用'}</span><div class="invite-actions"><button class="text-btn" data-action="invite-copy" data-id="${invite.id}" aria-label="复制${esc(invite.code)}">复制</button><button class="text-btn" data-action="invite-edit" data-id="${invite.id}" ${state.busy ? 'disabled' : ''}>编辑</button><button class="text-btn ${invite.enabled ? 'danger' : ''}" data-action="invite-toggle" data-id="${invite.id}" ${state.busy ? 'disabled' : ''}>${invite.enabled ? '停用' : '启用'}</button><button class="text-btn muted" data-action="invite-delete" data-id="${invite.id}" ${state.busy?'disabled':''}>删除</button></div>${bindingDetails(invite)}</li>`).join('')}</ul>` : '<p class="admin-empty">还没有普通邀请码。从上方生成一组，或添加自己喜欢的码。</p>'}
      </section><p class="account-admin-note">绑定后不能更换邀请码。邀请码停用或删除，不影响已注册账户使用。</p>`;
  }

  function bindingDetails(invite){const users=invite.boundAccounts||[];return users.length?`<div class="invite-binding"><span class="muted">${users.length>1?'历史绑定':'绑定账户'}</span><span>${users.map(user=>`${esc(user.displayName)}（@${esc(user.username)}）`).join('、')}</span>${users.length>1?'<p class="small muted">保留旧版已有账户，此邀请码不能再注册新账户。</p>':''}</div>`:'';}

  async function refresh() {
    if (state.loading || state.busy) return;
    state.loading = true; state.error = ''; rerender();
    try { const data = await request('admin/invites'); Object.assign(state, data, { loaded: true }); }
    catch (error) { state.error = error.message; }
    finally { state.loading = false; rerender(); }
  }

  async function save(data, id, method) {
    if (state.busy) return;
    state.busy = true; rerender();
    try {
      const result = await request('admin/invites' + (id ? '/' + id : ''), { method: method || (id ? 'PATCH' : 'POST'), body: JSON.stringify({ ...data, revision: state.revision }) });
      Object.assign(state, result, { loaded: true, error: '' });
      state.draft.codes='';
      state.created = result.invites.filter(invite => result.createdIds?.includes(invite.id));
      closeDialog();
      if (state.created.length) {
        openDialog(`已添加 ${state.created.length} 个邀请码`, `<p class="dialog-copy">这些邀请码已生效，每个码可注册一个账户。</p><div class="form-field generated-invites"><label for="generated-invites">本次添加的邀请码</label><textarea id="generated-invites" rows="${Math.min(8, state.created.length + 1)}" readonly>${esc(state.created.map(invite => invite.code).join('\n'))}</textarea></div><div class="dialog-actions"><button class="btn" data-action="close-modal">完成</button><button class="btn primary" data-action="invite-copy-created">${icon('copy')}复制全部</button></div>`);
      } else toast('已保存，设置立即生效。');
    } catch (error) {
      toast(error.message); state.error = error.message;
      if (error.code === 'invite_conflict') { state.busy = false; await refresh(); }
    } finally { state.busy = false; rerender(); }
  }

  async function copy(value) {
    try { await navigator.clipboard.writeText(value); toast('邀请码已复制'); }
    catch { openDialog('复制邀请码', `<div class="form-field"><label for="copy-invites">选中后复制</label><textarea id="copy-invites" readonly rows="4">${esc(value)}</textarea></div>`); }
  }

  function handleAction(action, button) {
    if(action==='optimizer-admin-refresh'){optimizer.refresh();return;}
    if(action==='agent-admin-refresh'){agent.refresh();return;}
    if(action==='invite-tab-optimizer'){location.hash='admin-optimizer';return;}
    if(action==='invite-tab-agent'){location.hash='admin-agent';return;}
    if(action==='factory-admin-refresh'){factory.refresh();return;}
    if(action==='invite-tab-factory'){location.hash='admin-factory';return;}
    if(action.startsWith('admin-account-'))return accounts.handleAction(action,button);
    if(action==='invite-tab-accounts'){location.hash='admin-accounts';return;}
    if(action==='invite-tab-invites'){location.hash='admin';return;}
    if(action==='invite-tab-budget'){location.hash='admin-budget';return;}
    if(action==='invite-tab-provider'){location.hash='admin-api';return;}
    if(action==='invite-provider-refresh'){refreshProvider();return;}
    const record = state.invites.find(invite => invite.id === button.dataset.id);
    if (action === 'invite-refresh') refresh();
    if(action==='invite-delete'&&record)openDialog('删除这个邀请码？',`<p class="dialog-copy">删除后无法再用这个码注册，已注册账户不受影响。</p><div class="dialog-actions"><button class="btn" data-action="close-modal">取消</button><button class="btn ink" data-action="invite-confirm-delete" data-id="${record.id}">删除邀请码</button></div>`);
    if(action==='invite-confirm-delete'&&record)save({},record.id,'DELETE');
    if (action === 'invite-copy' && record) copy(record.code);
    if (action === 'invite-copy-created') copy(state.created.map(invite => invite.code).join('\n'));
    if (action === 'invite-toggle' && record) save({ enabled: !record.enabled }, record.id);
    if (action === 'invite-edit' && record) openDialog('编辑邀请码', `<form id="invite-edit-form" data-id="${record.id}" class="dialog-form"><div class="form-field"><label for="edit-invite-code">邀请码</label><input id="edit-invite-code" name="code" value="${esc(record.code)}" maxlength="128" required spellcheck="false" autocomplete="off" ${record.boundAccounts?.length?'readonly':''}><p class="hint">${record.boundAccounts?.length?'已绑定账户，邀请码不能修改；备注仍可编辑。':'仅未绑定的邀请码可以修改。'}</p></div><div class="form-field"><label for="edit-invite-label">备注</label><input id="edit-invite-label" name="label" value="${esc(record.label)}" maxlength="80"></div><div class="dialog-actions"><button class="btn" type="button" data-action="close-modal">取消</button><button class="btn primary" type="submit">保存</button></div></form>`);
  }

  function handleSubmit(form) {
    const values = Object.fromEntries(new FormData(form));
    if(form.id==='optimizer-settings-form'){optimizer.submit();return;}
    if(form.id==='agent-settings-form'){agent.submit();return;}
    if(form.id==='factory-settings-form'){factory.submit();return;}
    if(form.id==='api-key-form'){saveApiKey(form);return;}
    if (form.id === 'invite-batch-form') save({ count: Number(values.count), label: values.label });
    if (form.id === 'invite-add-form') save({ codes: values.codes });
    if (form.id === 'invite-edit-form') save(values, form.dataset.id);
  }
  async function refreshProvider(){
    if(state.providerLoading||state.providerBusy)return;
    state.providerLoading=true;state.providerError='';rerender();
    try{state.provider=await request('admin/provider');}catch(error){state.providerError=error.message;}
    finally{state.providerLoading=false;rerender();}
  }
  async function saveApiKey(form){
    if(state.providerBusy)return;
    const key=new FormData(form).get('key');
    state.providerBusy=true;state.providerError='';const button=form.querySelector('button[type=submit]');button.disabled=true;button.textContent='正在验证…';
    try{state.provider=await request('admin/provider',{method:'PUT',body:JSON.stringify({key,revision:state.provider?.revision??null})});form.reset();await onProviderChanged?.();toast('密钥已验证并保存，图片服务已更新。');}
    catch(error){state.providerError=error.message;toast(error.message);if(error.code==='provider_conflict'){state.providerBusy=false;await refreshProvider();}}
    finally{state.providerBusy=false;rerender();}
  }
  function handleInput(input){const form=input.closest('form');if(form?.id==='agent-settings-form'){agent.input(input);return;}if(form?.id==='optimizer-settings-form'){optimizer.input(input);return;}if(form?.id==='factory-settings-form'){factory.input(input);return;}if(form?.id==='invite-add-form')state.draft.codes=input.value;if(form?.id==='invite-batch-form')state.draft[input.name]=input.name==='count'?Number(input.value):input.value;}
  return { html, handleAction, handleSubmit, handleInput, refresh, selectTab: tab=>{state.tab=tab;}, ensureLoaded: () => {
    if(state.tab==='optimizer')return optimizer.ensureLoaded();
    if(state.tab==='agent')return agent.ensureLoaded();
    if(state.tab==='factory')return factory.ensureLoaded();
    if(state.tab==='accounts')return accounts.ensureLoaded();
    if(state.tab==='budget')return;
    if(state.tab==='provider'){if(!state.provider&&!state.providerLoading&&!state.providerError)refreshProvider();}
    else if (!state.loaded && !state.loading && !state.error) refresh();
  }, reset: () => { state=fresh(); accounts.reset(); factory.reset(); optimizer.reset(); agent.reset(); } };
}
