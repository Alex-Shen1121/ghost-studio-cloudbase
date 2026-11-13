# 代码与界面分析

## 源码基线

现有项目为原生 JavaScript ES Modules、HTML 与 CSS。`public/index.html` 挂载 `public/app.js`，哈希路由控制工作台、编辑、作品库等页面。没有新增前端依赖。

- `public/app.js`：`composer` 提示词与参考图、`settingsPanel` 参数、`generateArea` 提交、`preview` 图片、`resetWorkspace` 重置、`generate` 提交和 `finishTasks` 完成回调。
- `public/tasks.mjs`：任务中心、可见性轮询、后台状态；本次继续复用，不改服务器任务。
- `public/style.css`：已有基础设计令牌和组件样式。
- `public/layout.css`：三栏与移动布局；本次增加顶栏重置入口、空预览与键盘焦点。
- `tests/workspace-view.test.mjs`：JSDOM 中运行实际 app 源码与模拟接口，覆盖状态和交互。
- `scripts/export-workspace-prototype.mjs`：将当前前端模块、CSS、字体、示例图内联成离线 HTML。低保真版本复用相同交互，追加灰度与图片占位样式。

## 原因与修改

旧实现只在旧预览上追加加载遮罩，`current()` 和作品刷新又会回退到第一张作品，因此看起来两轮生成重叠。

现在用 `selectedId === null` 表达主动清空后的预览。`loadWorks()` 刷新作品列表时尊重该状态。新任务通过 `latestSubmission.id` 跟踪，并在通过输入校验、记录编辑蒙版后清空预览。`finishTasks()` 继续核对任务编号、选中项与参考图版本，只有最新且未被用户重置的任务可以自动展示。

启动恢复中的任务只在 `loadWorkspace()` 中恢复，不在每次 UI 刷新时重新认领任务，因此清空后旧任务不会再次占用预览。主动从任务中心查看结果会结束当前预览跟随。

重置复用 `clearReferences()` 释放临时 Blob URL，清除优化器候选与撤销记录，沿用 `setModel()` 适配参数；切回文字生图并聚焦提示词。提交中与参考图读取中禁用重置，已提交任务不取消。

## 布局规格

- ≥960px：提示词、参数、预览按 1:1:3 布局；固定视口高度，参数栏和文本框分别滚动。
- 701–959px：编辑区与预览两栏；提示词与参数通过标签切换。
- ≤700px：纵向布局，标签切换编辑区，预览在下方，保留底部导航。
- 重置在工作台顶栏，各宽度可见；窄屏隐藏顶栏额度摘要，额度仍可从导航访问。
- 新按钮桌面高度 36px、手机高度 44px；空状态最小高度 220px，内边距 24px，元素间距 12px。

## 验证入口

```sh
npm ci
npm test
node scripts/design-preview.mjs --batch
node scripts/export-workspace-prototype.mjs ../deliverables
```

使用 Node.js 24。常规预览服务只提供布局数据，完整生成交互使用导出的离线 HTML（模拟接口）。
