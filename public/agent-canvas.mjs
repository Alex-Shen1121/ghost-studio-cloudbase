import { imageRatio } from './agent-options.mjs';

// 坐标以画布中心为基准。各画面按真实宽高比装入不同大小的区域，保留标题空间。
export function positionShots(shots, width, height) {
  const count = shots.length, cx = width / 2, cy = height / 2 + 12;
  const slots = [];
  if (height < 310 && width > 375) {
    const unit = (width - 24) / count;
    shots.forEach((_, i) => slots.push([12 + (i + .5) * unit, cy, unit - 16, height - 55]));
  } else if (count === 1) {
    slots.push([cx, cy, width - 60, height - 80]);
  } else if (width < 620) {
    const w = (width - 44) / 2, h = (height - 108) / 2;
    shots.forEach((_, i) => slots.push([cx + (i % 2 ? 1 : -1) * (w + 16) / 2, cy + (i < 2 ? -1 : 1) * (h + 52) / 2, w, h]));
  } else if (count === 2) {
    const w = (width - 135) / 2;
    shots.forEach((_, i) => slots.push([cx + (i ? 1 : -1) * (w + 72) / 2, cy, w, height - 82]));
  } else {
    const scale = Math.min((width - 52) / (count === 4 ? 915 : 660), (height - 34) / 516);
    slots.push([cx - (count === 4 ? 302 : 154) * scale, cy, 290 * scale, 363 * scale]);
    const middle = cx + (count === 4 ? 22 : 163) * scale;
    slots.push([middle, cy - 132 * scale, 185 * scale, 204 * scale], [middle, cy + 123 * scale, 185 * scale, 204 * scale]);
    if (count === 4) slots.push([cx + 318 * scale, cy, 241 * scale, 302 * scale]);
  }
  return shots.map(({ ratio }, i) => {
    const [x, y, w, h] = slots[i], [a, b] = ratio.split(':').map(Number);
    const size = Math.max(18, Math.min(w, h * a / b));
    return { x, y, width: size, height: size * b / a };
  });
}

// 每个版本对应一个节点。只有未出图的计划项使用占位节点。
export function canvasNodes(shots, jobs = []) {
  return shots.flatMap((shot, index) => {
    const nodes = shot.versions.map((version, order) => ({
      shot, index, version, order, ratio: version.ratio || shot.ratio, key: version.id, parentId: version.parentId,
    }));
    const batch = shot.candidates, output = jobs.find(job => job.kind === 'image' && job.index === index)?.output;
    if (batch || !nodes.length) nodes.push({
      shot, index, batch, order: nodes.length, ratio: imageRatio(shot, null, output), key: batch?.id || 'plan-' + index,
      parentId: batch ? batch.items[0].parentId : index ? shots[0].current || 'plan-0' : null,
    });
    return nodes;
  });
}

// 同一底图的子版本在右侧分行，父图居中对齐自己的子树。主图和衍生图也遵循实际引用关系。
export function positionVersions(nodes, width, height) {
  const tree = nodes.map(node => ({ ...node, children: [] }));
  const byId = new Map(tree.map(node => [node.key, node]));
  const roots = [];
  for (const node of tree) {
    const parent = byId.get(node.parentId);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  let rows = 0, columns = 0;
  function place(node, column) {
    node.column = column;
    columns = Math.max(columns, column + 1);
    const first = rows;
    if (node.children.length) node.children.forEach(child => place(child, column + 1));
    else rows++;
    node.row = (first + rows - 1) / 2;
  }
  if (roots.length === nodes.length) {
    // 首次生成保留的多张图都是起点，平铺展示，不在它们之间虚构修改关系。
    columns = Math.min(roots.length, Math.max(2, Math.ceil(Math.sqrt(roots.length * width / Math.max(1, height)))));
    rows = Math.ceil(roots.length / columns);
    roots.forEach((node, i) => { node.column = i % columns; node.row = Math.floor(i / columns); });
  } else roots.forEach(root => place(root, 0));

  const room = Math.max(1, width - (width < 620 ? 26 : 56));
  let gapX = Math.min(roots.length === nodes.length ? 28 : 144, room / columns * (width < 620 ? .24 : .36));
  const gapY = Math.min(62, height / rows * (width < 620 ? .44 : .32));
  const maxW = (room - gapX * (columns - 1)) / columns, maxH = Math.max(1, height / rows - gapY);
  const widths = Array(columns).fill(0);
  let rowHeight = 0;
  for (const node of tree) {
    const [a, b] = node.ratio.split(':').map(Number);
    node.width = Math.min(maxW, maxH * a / b);
    node.height = node.width * b / a;
    widths[node.column] = Math.max(widths[node.column], node.width);
    rowHeight = Math.max(rowHeight, node.height);
  }
  const used = widths.reduce((sum, w) => sum + w, 0);
  if (roots.length !== nodes.length) gapX = Math.min(180, (room - used) / (columns - 1));
  let left = (width - used - gapX * (columns - 1)) / 2;
  const centers = widths.map(w => { left += w + gapX; return left - gapX - w / 2; });
  return tree.map(node => ({
    x: centers[node.column], y: height / 2 + gapY / 10 + (node.row - (rows - 1) / 2) * (rowHeight + gapY),
    width: node.width, height: node.height,
  }));
}

function wire(source, dest, lane, note) {
  const dx = dest.x - source.x, dy = dest.y - source.y;
  const vertical = Math.abs(dx) < (source.width + dest.width) / 2 && Math.abs(dy) > (source.height + dest.height) / 2;
  const x = vertical ? 0 : Math.sign(dx), y = vertical ? Math.sign(dy) : 0;
  const sx = source.x + x * source.width / 2, sy = source.y + y * source.height / 2;
  const tx = dest.x - x * (dest.width / 2 + 6), ty = dest.y - y * (dest.height / 2 + 6);
  const mx = (sx + tx) / 2, my = (sy + ty) / 2;
  let path = vertical ? `M ${sx} ${sy} C ${sx} ${my} ${tx} ${my} ${tx} ${ty}` : `M ${sx} ${sy} C ${mx} ${sy} ${mx} ${ty} ${tx} ${ty}`;
  if (note) {
    const gap = (tx - sx) * x;
    const inline = gap > 72;
    // 多个分支在靠近父图时共用很小的空间，先拐向子图所在行再放置摘要。
    const bend = inline && sy !== ty ? gap * .32 * x : 0;
    if (bend) path = `M ${sx} ${sy} C ${sx + bend / 2} ${sy} ${sx + bend / 2} ${ty} ${sx + bend} ${ty} H ${tx}`;
    note.classList.toggle('compact', !inline);
    note.classList.toggle('short', dest.height < 54);
    Object.assign(note.style, { left: (inline ? mx + bend / 2 : dest.x) + 'px',
      top: (inline ? ty : dest.y + dest.height / 2 + 6) + 'px',
      maxWidth: (inline ? gap - Math.abs(bend) - 16 : dest.width) + 'px' });
  }
  if (lane != null) {
    const gap = (tx - sx) * .15;
    path = `M ${sx} ${sy} C ${sx + gap} ${sy} ${sx + gap} ${lane} ${sx + gap * 1.5} ${lane} H ${tx - gap * 1.5} C ${tx - gap} ${lane} ${tx - gap} ${ty} ${tx} ${ty}`;
  }
  return `<g class="${dest.chosen ? 'active' : ''}"><path d="${path}"/><circle cx="${sx}" cy="${sy}" r="3"/>
    <path d="M ${tx - 5*x + 4*y} ${ty - 5*y + 4*x} L ${tx} ${ty} L ${tx - 5*x - 4*y} ${ty - 5*y - 4*x}"/></g>`;
}

export function createCanvas({ onChange } = {}) {
  let space, world, observer, drag, nodes, positions, pan = { x: 0, y: 0 }, zoom = 1, fitted = 1;
  const offsets = new Map();
  const changed = () => onChange?.(snapshot());
  function snapshot() {
    return {
      pan: { x: Number.isFinite(pan.x) ? pan.x : 0, y: Number.isFinite(pan.y) ? pan.y : 0 },
      zoom: Number.isFinite(zoom) ? Math.max(.25, Math.min(8, zoom)) : 1,
      fitted: Number.isFinite(fitted) ? Math.max(.25, Math.min(8, fitted)) : 1,
      offsets: [...offsets].filter(([key, value]) => typeof key === 'string' && Number.isFinite(value?.x) && Number.isFinite(value?.y))
        .map(([key, value]) => [key, { x: value.x, y: value.y }]),
    };
  }
  function restore(value) {
    offsets.clear();
    if (!value || typeof value !== 'object') return;
    if (Number.isFinite(value.pan?.x) && Number.isFinite(value.pan?.y)) pan = { x: value.pan.x, y: value.pan.y };
    if (Number.isFinite(value.zoom)) zoom = Math.max(.25, Math.min(8, value.zoom));
    if (Number.isFinite(value.fitted)) fitted = Math.max(.25, Math.min(8, value.fitted));
    if (Array.isArray(value.offsets)) {
      for (const [key, offset] of value.offsets) {
        if (typeof key === 'string' && Number.isFinite(offset?.x) && Number.isFinite(offset?.y)) offsets.set(key, { x: offset.x, y: offset.y });
      }
    }
    if (world) draw();
  }
  function draw() {
    if (!world) return;
    const items = positions.map((item, index) => {
      const offset = offsets.get(nodes[index].key);
      const x = item.x + (offset?.x || 0), y = item.y + (offset?.y || 0);
      const node = world.children[index + 1];
      Object.assign(node.style, { left: x + 'px', top: y + 'px', width: item.width + 'px', height: item.height + 'px' });
      node.classList.toggle('smallnode', item.width < 144);
      node.classList.toggle('tiny', item.width < 68 || item.height < 38);
      return { ...item, x, y, chosen: node.classList.contains('chosen') };
    });
    const byId = new Map(items.map((item, i) => [nodes[i].key, item]));
    const links = [];
    const expanded = nodes.some(node => node.order || node.version?.parentId);
    if (expanded || (space.clientWidth >= 620 && space.clientHeight >= 310)) {
      nodes.forEach(({ parentId }, i) => {
        const source = byId.get(parentId);
        if (!source) return;
        const lane = !expanded && i === 3 && !offsets.size ? (items[1].y + items[2].y) / 2 - 12 : null;
        links.push(wire(source, items[i], lane, nodes[i].note));
      });
    }
    world.firstElementChild.innerHTML = links.join('');
    transform();
  }
  function transform() {
    if (!world) return;
    world.style.transform = `translate(${pan.x}px,${pan.y}px) scale(${zoom})`;
    const label = space.getRootNode().querySelector('.zoomset button[data-act="fit"]');
    if (label) label.textContent = percent();
  }
  const percent = () => Math.round(zoom * 100) + '%';
  function scale(delta, clientX, clientY) {
    const rect = space.getBoundingClientRect();
    const x = clientX == null ? 0 : clientX - rect.left - rect.width / 2;
    const y = clientY == null ? 0 : clientY - rect.top - rect.height / 2;
    const next = Math.max(Math.min(.25, fitted), Math.min(8, zoom + delta));
    pan = { x: x - (x - pan.x) * next / zoom, y: y - (y - pan.y) * next / zoom };
    zoom = next;
    transform();
    changed();
  }
  function fit() {
    offsets.clear();
    pan = { x: 0, y: 0 };
    zoom = fitted;
    draw();
    changed();
  }
  function detach() {
    observer?.disconnect();
    drag = space = world = null;
  }
  function attach(element, entries) {
    detach();
    space = element;
    const notes = new Map([...element.querySelectorAll('.edge-note')].map(note => [note.dataset.v, note]));
    nodes = entries.map(node => ({ ...node, note: notes.get(node.key) }));
    world = space.firstElementChild;
    const resize = () => {
      if (space !== element) return;
      const place = nodes.some(node => node.order || node.version?.parentId) ? positionVersions : positionShots;
      const w = space.clientWidth, h = space.clientHeight;
      positions = place(nodes, w, h);
      // 密集分支按更大的画布排版，缩放时标题、连线文字和图片保持相同比例。
      const edge = Math.min(...positions.map(item => Math.max(item.width, item.height)));
      const factor = w && h && nodes.length > 4 && edge < 82 ? 104 / edge : 1;
      if (factor > 1) {
        positions = place(nodes, w * factor, h * factor).map(item => ({
          ...item, x: item.x - w * (factor - 1) / 2, y: item.y - h * (factor - 1) / 2,
        }));
      }
      if (zoom === fitted) zoom = 1 / factor;
      fitted = 1 / factor;
      draw();
    };
    resize();
    observer = new element.ownerDocument.defaultView.ResizeObserver(resize);
    observer.observe(space);
    let moved = false;
    const touches = new Map();
    space.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('[data-open],.edge-note')) return;
      if (event.pointerType === 'touch') {
        touches.set(event.pointerId, event);
        if (touches.size > 1) {
          drag = null;
          moved = true;
          space.setPointerCapture(event.pointerId);
          return;
        }
      }
      if (!event.isPrimary) return;
      const node = event.target.closest('.node'), key = node?.dataset.key;
      const origin = key ? offsets.get(key) || { x: 0, y: 0 } : pan;
      drag = { x: event.clientX, y: event.clientY, key, origin, id: event.pointerId };
      moved = false;
      (node || space).setPointerCapture(event.pointerId);
    });
    space.addEventListener('pointermove', event => {
      const previous = touches.get(event.pointerId);
      if (previous) {
        touches.set(event.pointerId, event);
        if (touches.size === 2) {
          const other = [...touches.values()].find(point => point !== event);
          const distance = point => Math.hypot(point.clientX - other.clientX, point.clientY - other.clientY);
          pan.x += (event.clientX - previous.clientX) / 2;
          pan.y += (event.clientY - previous.clientY) / 2;
          scale(zoom * (distance(event) / Math.max(1, distance(previous)) - 1),
            (event.clientX + other.clientX) / 2, (event.clientY + other.clientY) / 2);
          return;
        }
      }
      if (!drag || drag.id !== event.pointerId) return;
      const x = event.clientX - drag.x, y = event.clientY - drag.y;
      if (!moved && Math.hypot(x, y) < 4) return;
      moved = true;
      space.classList.add('drag');
      if (!drag.key) {
        pan = { x: drag.origin.x + x, y: drag.origin.y + y };
        transform();
      } else {
        offsets.set(drag.key, { x: drag.origin.x + x / zoom, y: drag.origin.y + y / zoom });
        draw();
      }
    });
    space.addEventListener('lostpointercapture', event => {
      touches.delete(event.pointerId);
      if (drag?.key || moved) changed();
      drag = null;
      element.classList.remove('drag');
    });
    space.addEventListener('click', event => {
      if (moved && event.detail) { event.stopPropagation(); moved = false; }
    }, true);
    space.addEventListener('wheel', event => {
      event.preventDefault();
      scale(zoom * (Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * .002) - 1), event.clientX, event.clientY);
    }, { passive: false });
  }
  const isDragging = () => Boolean(drag || (space && space.classList.contains('drag')));
  return { attach, detach, scale, fit, percent, snapshot, restore, isDragging };
}
