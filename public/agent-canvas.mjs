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

export function createCanvas() {
  let space, world, observer, drag, positions, offsets = [], pan = { x: 0, y: 0 }, zoom = 1;
  function draw() {
    if (!world) return;
    const items = positions.map((item, index) => {
      const x = item.x + (offsets[index]?.x || 0), y = item.y + (offsets[index]?.y || 0);
      const node = world.children[index + 1];
      Object.assign(node.style, { left: x + 'px', top: y + 'px', width: item.width + 'px', height: item.height + 'px' });
      node.classList.toggle('smallnode', item.width < 144);
      return { ...item, x, y };
    });
    const links = [];
    if (space.clientWidth >= 620 && space.clientHeight >= 310) {
      const main = items[0];
      for (const [i, dest] of items.entries()) {
        if (!i) continue;
        const direction = dest.x > main.x ? 1 : -1;
        const from = main.x + direction * main.width / 2, to = dest.x - direction * dest.width / 2;
        const mid = (from + to) / 2;
        let path = `M ${from} ${main.y} C ${mid} ${main.y} ${mid} ${dest.y} ${to} ${dest.y}`;
        if (i === 3) {
          const lane = (items[1].y + items[2].y) / 2 - 12, gap = (to - from) * .15;
          path = `M ${from} ${main.y} C ${from + gap} ${main.y} ${from + gap} ${lane} ${from + gap * 1.5} ${lane} H ${to - gap * 1.5} C ${to - gap} ${lane} ${to - gap} ${dest.y} ${to} ${dest.y}`;
        }
        links.push(`<path d="${path}"/><circle cx="${from}" cy="${main.y}" r="3.4"/><circle cx="${to}" cy="${dest.y}" r="3.4"/>`);
      }
    }
    world.firstElementChild.innerHTML = links.join('');
    world.style.transform = `translate(${pan.x}px,${pan.y}px) scale(${zoom})`;
  }
  function scale(delta) {
    zoom = Math.max(.4, Math.min(2.5, Math.round((zoom + delta) * 10) / 10));
    const label = space?.getRootNode().querySelector('.zoomset button[data-act="fit"]');
    if (label) label.textContent = Math.round(zoom * 100) + '%';
    draw();
  }
  function fit() {
    offsets = [];
    pan = { x: 0, y: 0 };
    scale(1 - zoom);
  }
  function detach() {
    observer?.disconnect();
    drag = space = world = null;
  }
  function attach(element, shots) {
    detach();
    space = element;
    world = space.firstElementChild;
    const resize = () => {
      if (!space) return;
      positions = positionShots(shots, space.clientWidth, space.clientHeight);
      draw();
    };
    resize();
    observer = new element.ownerDocument.defaultView.ResizeObserver(resize);
    observer.observe(space);
    let moved = false;
    space.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || event.target.closest('[data-open]')) return;
      const node = event.target.closest('.node'), index = node && Number(node.dataset.i);
      const origin = node ? offsets[index] || { x: 0, y: 0 } : pan;
      drag = { x: event.clientX, y: event.clientY, index, origin, id: event.pointerId };
      moved = false;
      (node || space).setPointerCapture(event.pointerId);
    });
    space.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      const x = event.clientX - drag.x, y = event.clientY - drag.y;
      if (!moved && Math.hypot(x, y) < 4) return;
      moved = true;
      space.classList.add('drag');
      if (drag.index === null) pan = { x: drag.origin.x + x, y: drag.origin.y + y };
      else offsets[drag.index] = { x: drag.origin.x + x / zoom, y: drag.origin.y + y / zoom };
      draw();
    });
    space.addEventListener('lostpointercapture', () => { drag = null; element.classList.remove('drag'); });
    space.addEventListener('click', event => {
      if (moved && event.detail) { event.stopPropagation(); moved = false; }
    }, true);
    space.addEventListener('wheel', event => {
      event.preventDefault();
      scale(event.deltaY < 0 ? .1 : -.1);
    }, { passive: false });
  }
  return { attach, detach, scale, fit, percent: () => Math.round(zoom * 100) + '%' };
}
