// 菜单始终与触发框留出间距，空间不足时翻转，并在菜单内部滚动。
export function placeMenu(rect, contentHeight, viewport) {
  const padding = 8, gap = 6;
  const topEdge = (viewport.top || 0) + padding;
  const leftEdge = (viewport.left || 0) + padding;
  const bottomEdge = (viewport.top || 0) + viewport.height - padding;
  const rightEdge = (viewport.left || 0) + viewport.width - padding;
  const desired = Math.min(contentHeight, 320);
  const below = Math.max(0, bottomEdge - rect.bottom - gap);
  const above = Math.max(0, rect.top - topEdge - gap);
  const direction = below >= desired ? 'bottom' : above >= desired ? 'top' : above > below ? 'top' : 'bottom';
  const maxHeight = Math.min(desired, direction === 'bottom' ? below : above);
  const width = Math.max(0, Math.min(rect.width, rightEdge - leftEdge));
  const left = Math.max(leftEdge, Math.min(rect.left, rightEdge - width));
  const top = direction === 'bottom' ? rect.bottom + gap : rect.top - gap - maxHeight;
  return { direction, maxHeight, width, left, top };
}

let active = null;
let listening = false;

export function closeSelectMenu(restoreFocus = false) {
  if (!active) return;
  const { trigger, panel } = active;
  active = null;
  trigger.setAttribute('aria-expanded', 'false');
  trigger.removeAttribute('aria-activedescendant');
  if (typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) panel.hidePopover();
  panel.remove();
  if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
}

function positionMenu() {
  if (!active) return;
  const { trigger, panel } = active;
  if (!trigger.isConnected) { closeSelectMenu(); return; }
  const view = window.visualViewport;
  const viewport = { width: view?.width || innerWidth, height: view?.height || innerHeight, top: view?.offsetTop || 0, left: view?.offsetLeft || 0 };
  const rect = trigger.getBoundingClientRect();
  if (rect.bottom <= viewport.top || rect.top >= viewport.top + viewport.height) { closeSelectMenu(); return; }
  const result = placeMenu(rect, panel.scrollHeight + 2, viewport);
  Object.assign(panel.style, { left: `${result.left}px`, top: `${result.top}px`, width: `${result.width}px`, maxHeight: `${result.maxHeight}px` });
  panel.dataset.side = result.direction;
}

function highlight(index) {
  if (!active) return;
  active.index = Math.max(0, Math.min(index, active.items.length - 1));
  active.items.forEach((item, i) => item.classList.toggle('is-active', i === active.index));
  const item = active.items[active.index];
  active.trigger.setAttribute('aria-activedescendant', item.id);
  const top = item.offsetTop, bottom = top + item.offsetHeight;
  if (top < active.panel.scrollTop) active.panel.scrollTop = top;
  else if (bottom > active.panel.scrollTop + active.panel.clientHeight) active.panel.scrollTop = bottom - active.panel.clientHeight;
}

function choose(index) {
  if (!active) return;
  const { select, trigger, options } = active;
  const triggerId = trigger.id;
  closeSelectMenu();
  select.value = options[index].value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  document.getElementById(triggerId)?.focus({ preventScroll: true });
}

function openMenu(select, trigger) {
  closeSelectMenu();
  if (select.disabled) return;
  const options = [...select.options].filter(option => !option.disabled && !option.hidden && !option.parentElement.disabled);
  if (!options.length) return;
  const panel = document.createElement('div');
  panel.id = `${select.id}-menu`;
  panel.className = 'choice-popover';
  panel.setAttribute('role', 'listbox');
  panel.setAttribute('aria-labelledby', trigger.getAttribute('aria-labelledby') || trigger.id);
  if (typeof panel.showPopover === 'function') panel.setAttribute('popover', 'manual');
  let previousGroup;
  const items = options.map((option, index) => {
    const group = option.parentElement.tagName === 'OPTGROUP' ? option.parentElement.label : '';
    if (group && group !== previousGroup) {
      const heading = document.createElement('div');
      heading.className = 'choice-group-label'; heading.textContent = group; heading.setAttribute('role', 'presentation'); panel.append(heading);
    }
    previousGroup = group;
    const item = document.createElement('div');
    item.id = `${select.id}-option-${index}`; item.className = 'choice-option';
    item.setAttribute('role', 'option'); item.setAttribute('aria-selected', String(option.selected));
    const copy = document.createElement('span'); copy.className = 'choice-option-copy';
    const title = document.createElement('span'); title.textContent = option.label; copy.append(title);
    if (option.dataset.description) { const note = document.createElement('small'); note.textContent = option.dataset.description; copy.append(note); }
    const tick = document.createElement('span'); tick.className = 'choice-check'; tick.textContent = option.selected ? '✓' : ''; tick.setAttribute('aria-hidden', 'true');
    item.append(copy, tick); item.addEventListener('pointerdown', event => event.preventDefault());
    item.addEventListener('pointermove', () => { if (active?.panel === panel) highlight(index); });
    item.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); if (active?.panel === panel) choose(index); });
    panel.append(item); return item;
  });
  (trigger.closest('dialog') || document.body).append(panel);
  active = { select, trigger, panel, options, items, index: Math.max(0, options.findIndex(option => option.selected)), typed: '', typedAt: 0 };
  trigger.setAttribute('aria-controls', panel.id); trigger.setAttribute('aria-expanded', 'true');
  panel.style.visibility = 'hidden';
  if (typeof panel.showPopover === 'function') panel.showPopover();
  panel.style.width = `${trigger.getBoundingClientRect().width}px`;
  positionMenu();
  panel.style.visibility = 'visible';
  highlight(active.index);
}

function keydown(event, select, trigger) {
  if (select.disabled || event.isComposing) return;
  const opened = active?.select === select;
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    if (!opened) openMenu(select, trigger);
    if (!active) return;
    if (event.key === 'Home') highlight(0);
    else if (event.key === 'End') highlight(active.items.length - 1);
    else if (opened) highlight(active.index + (event.key === 'ArrowDown' ? 1 : -1));
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault(); if (opened) choose(active.index); else openMenu(select, trigger);
  } else if (event.key === 'Escape' && opened) {
    event.preventDefault(); event.stopPropagation(); closeSelectMenu(true);
  } else if (event.key === 'Tab') closeSelectMenu();
  else if (opened && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    active.typed = (Date.now() - active.typedAt < 700 ? active.typed : '') + event.key.toLocaleLowerCase(); active.typedAt = Date.now();
    const index = active.options.findIndex(option => option.label.toLocaleLowerCase().startsWith(active.typed));
    if (index >= 0) highlight(index);
  }
}

export function enhanceSelects(root = document) {
  if (active && !active.select.isConnected) closeSelectMenu();
  if (!listening) {
    listening = true;
    document.addEventListener('pointerdown', event => { if (active && !active.panel.contains(event.target) && !active.trigger.contains(event.target)) closeSelectMenu(); }, true);
    document.addEventListener('scroll', event => { if (active && !active.panel.contains(event.target)) closeSelectMenu(); }, true);
    document.addEventListener('close', () => closeSelectMenu(), true);
    window.addEventListener('resize', positionMenu);
    window.visualViewport?.addEventListener('resize', positionMenu);
    window.visualViewport?.addEventListener('scroll', positionMenu);
  }
  for (const select of root.querySelectorAll('select.select-control:not([data-enhanced])')) {
    select.dataset.enhanced = 'true'; select.classList.add('select-source'); select.hidden = true; select.tabIndex = -1; select.setAttribute('aria-hidden', 'true');
    const trigger = document.createElement('button'); trigger.type = 'button'; trigger.id = `${select.id}-trigger`; trigger.className = 'select-control choice-trigger';
    trigger.setAttribute('role', 'combobox'); trigger.setAttribute('aria-haspopup', 'listbox'); trigger.setAttribute('aria-expanded', 'false'); trigger.disabled = select.disabled;
    const label = document.querySelector(`label[for="${select.id}"]`);
    if (label) { label.id ||= `${select.id}-label`; label.htmlFor = trigger.id; trigger.setAttribute('aria-labelledby', label.id); }
    else trigger.setAttribute('aria-label', select.getAttribute('aria-label') || '选择选项');
    const value = document.createElement('span'); value.className = 'choice-value'; value.textContent = select.selectedOptions[0]?.label || '请选择';
    trigger.title = value.textContent;
    const arrow = document.createElement('span'); arrow.className = 'choice-arrow'; arrow.setAttribute('aria-hidden', 'true');
    trigger.append(value, arrow); select.after(trigger);
    trigger.addEventListener('click', () => { if (active?.select === select) closeSelectMenu(); else openMenu(select, trigger); });
    trigger.addEventListener('keydown', event => keydown(event, select, trigger));
    select.addEventListener('change', () => { value.textContent = select.selectedOptions[0]?.label || '请选择'; trigger.title = value.textContent; });
  }
}
