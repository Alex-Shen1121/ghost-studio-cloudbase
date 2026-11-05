import test from 'node:test';
import assert from 'node:assert/strict';
import { placeMenu } from '../public/select-menu.mjs';

test('下方空间充足时菜单位于触发框下方且保留间隙', () => {
  const anchor = { left: 200, top: 100, bottom: 140, width: 240 };
  const menu = placeMenu(anchor, 260, { width: 1440, height: 900 });
  assert.equal(menu.direction, 'bottom'); assert.equal(menu.top, 146); assert.equal(menu.maxHeight, 260); assert.equal(menu.width, 240);
});

test('靠近窗口底部时向上展开，不覆盖触发框', () => {
  const anchor = { left: 200, top: 620, bottom: 660, width: 240 };
  const menu = placeMenu(anchor, 280, { width: 1280, height: 720 });
  assert.equal(menu.direction, 'top'); assert.equal(menu.top + menu.maxHeight, 614); assert.ok(menu.top >= 8);
});

test('小视口压缩菜单高度，滚动容器和横向边界保持在可见区域', () => {
  for (const top of [8, 130, 230]) {
    const anchor = { left: 250, top, bottom: top + 40, width: 260 };
    const menu = placeMenu(anchor, 900, { width: 390, height: 320 });
    assert.ok(menu.top >= 8 && menu.top + menu.maxHeight <= 312);
    assert.ok(menu.left >= 8 && menu.left + menu.width <= 382);
    assert.ok(menu.top >= anchor.bottom + 6 || menu.top + menu.maxHeight <= anchor.top - 6);
  }
  const moved = placeMenu({ left: 30, top: 300, bottom: 340, width: 300 }, 240, { top: 120, left: 0, width: 390, height: 260 });
  assert.equal(moved.direction, 'top'); assert.ok(moved.top >= 128);
});
