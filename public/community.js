import { imageFailureHTML } from './image-feedback.mjs';
import { animationSummary } from './media-options.mjs';
import { outputEstimate, formatBytes, PRICING_DATE, PRICING_SOURCE } from './pricing.mjs';
import { DEFAULT_IMAGE_MODEL, sizePresets } from './image-options.mjs';

export function createCommunity({ request, esc, icon, toast, openDialog, closeDialog, rerender, getUser, getModels, getWorks, onAccount, onReuse }) {
  let state = { posts: [], cursor: null, loaded: false, loading: false, error: '', budget: null, budgetLoading: false, model: '', ratio: '3:2', complexity: 'high' };
  const money = (value, precision) => '$' + Number(value).toFixed(precision ?? (value < .1 ? 5 : 2));
  const time = value => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '尚未校准';
  function budgetSummary() {
    const b = state.budget;
    if(state.budgetError) return '图片额度 · 暂无法读取';
    if (!b?.configured) return '图片额度 · 待校准余额';
    if (b.expired) return '图片额度 · 余额已到期';
    return `图片额度 · 约 ${money(b.remainingUsd)}`;
  }
  function estimateHint(model, size, quality, format = 'jpeg') {
    if (format === 'gif') return 'GIF 费用以实际生成用量为准。';
    const estimate = outputEstimate(model, size, quality);
    if (!estimate) return '此型号暂没有可靠的价格估算';
    const b = state.budget;
    const remaining = b?.configured && !b.expired && !b.unpriced ? ` · 约最多 ${Math.floor(b.remainingUsd / estimate.usd)} 张` : '';
    return `图片输出约 ${money(estimate.usd, 5)}/张${remaining}`;
  }
  async function refreshBudget() {
    if (state.budgetLoading) return;
    state.budgetLoading = true; state.budgetError = '';
    try { state.budget = await request(getUser().role === 'admin' ? 'admin/budget' : 'budget'); }
    catch (error) { state.budgetError = error.message; }
    finally { state.budgetLoading = false; rerender('budget'); }
  }
  async function loadSquare(more = false) {
    if (state.loading) return;
    state.loading = true; state.error = ''; rerender();
    try {
      const data = await request('square' + (more && state.cursor ? '?cursor=' + encodeURIComponent(state.cursor) : ''));
      state.posts = more ? [...state.posts, ...data.posts] : data.posts;
      state.cursor = data.cursor; state.loaded = true;
    } catch (error) { state.error = error.message; }
    finally { state.loading = false; rerender(); }
  }
  function squareHTML() {
    return `<div class="square-intro"><p>把喜欢的画面和创作方法，分享给这里的朋友。</p><button class="text-btn" data-action="square-refresh">${icon('refresh')}刷新广场</button></div>${state.error ? `<p class="error-inline" role="alert">${esc(state.error)}</p>` : ''}
      ${!state.loaded ? `<div class="empty-state"><h2>${state.loading ? '正在读取分享…' : '分享广场'}</h2><p>每张图片都带着创作者的提示词。</p><button class="btn" data-action="square-refresh">加载分享</button></div>` : !state.posts.length ? `<div class="empty-state"><h2>第一幅分享，等你来发布。</h2><p>在「我的作品」打开一张喜欢的图片，选择「分享到广场」。</p><a class="btn primary" href="#library">选择我的作品 ${icon('arrow')}</a></div>` : `<div class="square-grid">${state.posts.map(p => `<article class="square-card"><button class="square-image" data-image-view data-action="square-detail" data-id="${p.id}"><img data-preview-image src="${esc(p.image)}" alt="${esc(p.title)}" loading="lazy">${imageFailureHTML(icon,true)}</button><div class="square-copy"><div class="square-byline"><span>${esc(p.author)}</span><span>${formatBytes(p.fileBytes)}</span></div><h2>${esc(p.title)}</h2><p class="square-prompt">${esc(p.prompt)}</p><div class="square-meta">${p.mime==='image/gif'?esc(animationSummary(p))+' · ':''}${esc(p.ratio)} · ${esc(p.quality)} · ${esc(p.model)}</div><div class="square-actions"><button class="text-btn" data-action="square-reuse" data-id="${p.id}">${icon('copy')}用这个提示词</button>${p.canUnshare ? `<button class="text-btn muted" data-action="square-unshare" data-id="${p.id}">撤回分享</button>` : `<button class="text-btn" data-action="square-detail" data-id="${p.id}">查看详情</button>`}</div></div></article>`).join('')}</div>${state.cursor ? `<button class="btn square-more" data-action="square-more" ${state.loading ? 'disabled' : ''}>${state.loading ? '正在加载…' : '查看更多'}</button>` : ''}`}`;
  }
  function accountHTML() {
    const u = getUser();
    return `<section class="account-panel"><div class="account-identity"><span class="account-avatar">${esc(u.displayName.slice(0, 1))}</span><div><h2>${esc(u.displayName)}</h2><p>${u.role === 'admin' ? '超级管理员' : '普通账户'} · 作品随账号保存</p></div></div>${u.mustChangePassword ? '<p class="account-notice">这是初始化密码，请在下方设置自己的密码。</p>' : ''}<form id="account-form"><div class="form-field"><label for="account-name">用户名</label><input id="account-name" name="username" value="${esc(u.username)}" pattern="[A-Za-z0-9_]{3,32}" required autocomplete="username"><p class="hint">3–32 位字母、数字或下划线</p></div><div class="form-field"><label for="account-display">昵称</label><input id="account-display" name="displayName" value="${esc(u.displayName)}" maxlength="32" required><p class="hint">分享图片时展示这个名字</p></div><div class="form-field"><label for="account-current">当前密码</label><input id="account-current" type="password" name="currentPassword" autocomplete="current-password" required maxlength="128"></div><div class="form-field"><label for="account-new">新密码</label><input id="account-new" type="password" name="newPassword" autocomplete="new-password" minlength="10" maxlength="128" ${u.mustChangePassword ? 'required' : ''}><p class="hint">至少 10 个字符；留空则保留当前密码</p></div><p class="error-inline" role="alert" data-form-error></p><button class="btn primary" type="submit">保存账户设置</button></form><p class="small muted account-foot">保存后，其他设备需要重新登录。</p></section>`;
  }
  function budgetHTML() {
    const b = state.budget, models = getModels();
    const model = models.find(m => m.id === state.model) || models.find(m => m.id === DEFAULT_IMAGE_MODEL) || models[0];
    if (model) { state.model = model.id; if (!model.ratios.includes(state.ratio)) state.ratio = model.ratios[0]; }
    const qualities = model?.qualities || [], labels = { low: '快速', medium: '标准', high: '精细', xhigh: '极精细', max: '最高' };
    const presets = model ? sizePresets(model, state.ratio) : [];
    const reliable = b?.configured && !b.expired && !b.unpriced;
    return `<section class="balance-overview"><div><p class="setting-label">本站共享 API 预算估算</p><strong class="balance-value">${state.budgetError ? '暂无法读取余额' : !b ? '正在读取…' : !b.configured ? '余额未配置' : b.expired ? '额度已到期' : money(b.remainingUsd)}</strong><p class="muted">${state.budgetError ? esc(state.budgetError) : b?.configured ? `上次校准 ${time(b.asOf)} · 此后本站记录费用 ${money(b.spentUsd)}` : '请管理员从 OpenAI 账单页填入当前可用的美元余额。'}</p>${b?.unpriced ? `<p class="error-inline">有 ${b.unpriced} 次请求未返回完整计费用量，余额可能偏高，请重新校准。</p>` : ''}</div><button class="btn" data-action="budget-refresh">${icon('refresh')}刷新</button></section>
      <section class="budget-estimator"><div class="section-heading"><h2>这些额度，大约能画多少张？</h2><p>比较静态图片的分辨率与生成质量；GIF 按实际用量计费。</p></div><div class="estimate-controls"><div><label for="estimate-model" class="setting-label">图像模型</label><select id="estimate-model" class="select-control" data-estimate="model">${models.map(m => `<option value="${esc(m.id)}" ${m.id === state.model ? 'selected' : ''}>${esc(m.id)}</option>`).join('')}</select></div><div><label for="estimate-ratio" class="setting-label">画面比例</label><select id="estimate-ratio" class="select-control" data-estimate="ratio">${(model?.ratios || []).map(r => `<option ${r === state.ratio ? 'selected' : ''}>${r}</option>`).join('')}</select></div>${model?.complexities?.length ? `<div><label for="estimate-complexity" class="setting-label">思考强度</label><select id="estimate-complexity" class="select-control" data-estimate="complexity">${model.complexities.map(c => `<option value="${c}" ${c === state.complexity ? 'selected' : ''}>${({ low: '低', medium: '中', high: '高' })[c]}</option>`).join('')}</select></div>` : ''}</div>
      <p class="estimate-scroll-hint">左右滑动表格，查看其他生成质量。</p><div class="estimate-table-wrap"><table class="estimate-table"><caption>每格显示单张图片输出费用${reliable ? '与预计最多张数' : '；余额校准后会显示预计张数'}</caption><thead><tr><th>分辨率</th>${qualities.map(q => `<th>${labels[q]}</th>`).join('')}</tr></thead><tbody>${presets.map(p => `<tr><th>${model.customSize ? p.label : '固定尺寸'}<small>${p.size.replace('x', ' × ')}</small></th>${qualities.map(q => { const e = outputEstimate(model.id, p.size, q); return `<td>${e ? `<strong>${money(e.usd, 5)}</strong><small>${reliable ? '最多约 ' + Math.floor(b.remainingUsd / e.usd) + ' 张' : '余额待校准'}</small>` : '价格待确认'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div><p class="estimate-note">按官方图片输出计费估算，提示词与参考图输入会额外计费，实际可生成张数会更少。思考强度不单独收费；生成质量和分辨率影响输出费用。本站无法统计其他应用的消耗或自动识别充值、到期，请及时校准。</p><p class="small muted">价格核对：${PRICING_DATE} · <a href="${PRICING_SOURCE}" target="_blank" rel="noreferrer">OpenAI 官方计费说明</a></p></section>
      `;
  }
  function budgetAdminHTML() {
    if (getUser().role !== 'admin') return '';
    const b=state.budget;
    return `<section class="budget-admin"><div class="section-heading"><h2>管理员 · 校准余额</h2><p>从 <a href="https://platform.openai.com/settings/organization/billing/overview" target="_blank" rel="noreferrer">OpenAI 账单页</a>读取当前可用 API 余额，在此更新。</p></div><p class="budget-current small muted">${b?.configured?`上次校准 ${money(b.balanceUsd)} · ${time(b.asOf)}，当前本站估算余额 ${money(b.remainingUsd)}`:'尚未校准余额'}</p>${state.budgetError?`<p class="error-inline" role="alert">${esc(state.budgetError)}</p><button class="text-btn" data-action="budget-refresh">重新读取</button>`:''}<form id="budget-form"><div class="estimate-controls"><div class="form-field"><label for="balance-usd">当前余额 · 美元</label><input id="balance-usd" type="number" name="balanceUsd" min="0" max="10000000" step="0.01" required placeholder="例如 25.00"></div><div class="form-field"><label for="balance-expiry">到期时间 · 可选</label><input id="balance-expiry" type="datetime-local" name="expiresAt"></div></div><p class="error-inline" role="alert" data-form-error></p><button class="btn primary" type="submit" ${!b?'disabled':''}>保存并重新计量</button></form></section>`;
  }
  function confirmShare(work) {
    if (!work?.live) return;
    openDialog('分享到广场', `<p class="dialog-copy">所有已登录成员都能看到这张图片、提示词和你的昵称。之后可以随时撤回分享。</p><div class="viewer-image" data-image-view><img class="share-preview" data-preview-image src="${esc(work.image)}" alt="${esc(work.title)}">${imageFailureHTML(icon)}</div><p class="share-prompt">${esc(work.prompt)}</p><div class="dialog-actions"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="square-confirm-share" data-id="${work.id}">确认分享</button></div>`);
  }
  async function action(name, button) {
    const p = state.posts.find(p => p.id === button.dataset.id);
    if (name === 'square-refresh') return loadSquare();
    if (name === 'square-more') return loadSquare(true);
    if (name === 'budget-refresh') return refreshBudget();
    if (name === 'square-share') return confirmShare(getWorks().find(w => w.id === button.dataset.id));
    if (name === 'square-reuse' && p) { closeDialog(); onReuse(p); return; }
    if (name === 'square-copy' && p) { await navigator.clipboard.writeText(p.prompt); toast('提示词已复制'); return; }
    if (name === 'square-detail' && p) {
      openDialog(esc(p.title), `<div class="viewer-image" data-image-view><img data-preview-image src="${esc(p.image)}" alt="${esc(p.title)}">${imageFailureHTML(icon)}</div><p class="dialog-copy">${esc(p.prompt)}</p><p class="small muted">${p.mime==='image/gif'?esc(animationSummary(p))+' · ':''}${esc(p.author)} · ${esc(p.model)} · ${esc(p.size)} · ${formatBytes(p.fileBytes)}${p.complexity ? ' · 思考强度 ' + ({ low: '低', medium: '中', high: '高' })[p.complexity] : ''}</p><div class="dialog-actions"><button class="btn" data-action="square-copy" data-id="${p.id}">复制提示词</button><button class="btn primary" data-action="square-reuse" data-id="${p.id}">用这个提示词创作</button>${p.canUnshare ? `<button class="text-btn" data-action="square-unshare" data-id="${p.id}">撤回分享</button>` : ''}</div>`, 'dialog-image'); return;
    }
    button.disabled = true;
    try {
      if (name === 'square-confirm-share') {
        await request(`works/${button.dataset.id}/share`, { method: 'POST', body: '{}' });
        const work = getWorks().find(w => w.id === button.dataset.id); if (work) work.shared = true;
        state.loaded = false; closeDialog(); toast('已分享到广场'); rerender();
      }
      if (name === 'square-unshare') {
        await request('square/' + button.dataset.id, { method: 'DELETE' });
        const work = getWorks().find(w => w.id === button.dataset.id); if (work) work.shared = false;
        state.posts = state.posts.filter(row => row.id !== button.dataset.id); closeDialog(); toast('已撤回分享'); rerender();
      }
      if (name === 'budget-probe') { await request('admin/billing-probe', { method: 'POST', body: '{}' }); await refreshBudget(); toast('账单查询已完成'); }
    } catch (error) { toast(error.message); } finally { if (button.isConnected) button.disabled = false; }
  }
  async function submit(form) {
    const button = form.querySelector('button[type=submit]'), errorNode = form.querySelector('[data-form-error]');
    button.disabled = true; errorNode.textContent = '';
    const data = Object.fromEntries(new FormData(form));
    try {
      if (form.id === 'account-form') { const result = await request('account', { method: 'PUT', body: JSON.stringify(data) }); form.reset(); onAccount(result); toast('账户已更新'); }
      if (form.id === 'budget-form') { state.budget = await request('admin/budget', { method: 'PUT', body: JSON.stringify({ balanceUsd: Number(data.balanceUsd), expiresAt: data.expiresAt ? new Date(data.expiresAt).toISOString() : null, revision: state.budget?.revision || null }) }); toast('余额已校准'); rerender(); }
    } catch (error) { errorNode.textContent = error.message; } finally { button.disabled = false; }
  }
  return { squareHTML, accountHTML, budgetHTML, budgetAdminHTML, action, submit, budgetSummary, estimateHint, refreshBudget, ensureSquare: () => { if (!state.loaded && !state.loading && !state.error) loadSquare(); }, change: el => { if (el.dataset.estimate) { state[el.dataset.estimate] = el.value; rerender(); } }, reset: () => { state = { posts: [], loaded: false, loading: false, budget: null, budgetLoading: false, model: '', ratio: '3:2', complexity: 'high', error: '' }; } };
}
