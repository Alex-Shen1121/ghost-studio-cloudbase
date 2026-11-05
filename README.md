# 映间 · AI 图片工作台

面向自己与少量朋友的图片创作网站。输入共享邀请码即可使用，支持手机、平板和桌面浏览器。

正式地址：[映间](https://yingjian-image-studio.vercel.app)

源码仓库：[Alex-Shen1121/yingjian-image-studio](https://github.com/Alex-Shen1121/yingjian-image-studio)（私有），默认分支为 `main`。

## 已实现

- 文字生图、上传参考图、整图编辑、画笔涂选局部编辑。
- 从官方 OpenAI 账号动态读取所有 `gpt-image-*` 模型，保留固定版本，并列出 `chatgpt-image-latest` 别名。
- 按模型切换比例、分辨率与质量；较新模型提供 15 种预设比例及自定义宽高，一次生成 1、2 或 4 张。
- 超级管理员可在后台验证并保存 OpenAI API Key，新配置立即生效。
- 私人作品库、搜索、收藏、下载、复用描述、保留编辑前的版本。
- 可配置一个或多个共享邀请码；超级管理员可在后台批量生成、修改、启停及删除，无需注册或额度管理。
- 桌面工作台固定为一屏高度，右侧图片完整缩放，左侧参数独立滚动，生成按钮保持可见；手机保留底部导航和参数抽屉。
- 自定义选择器会根据剩余空间向下或向上展开；常用画幅带形状与用途说明，其余比例收进「更多比例」。
- 分辨率按「1080P 档 / 2K 档 / 4K 档 · 实际像素」显示；自定义像素入口位于分辨率选项中。

## 使用方式

打开网站，输入交付的邀请码，选择模型并填写描述。图片编辑可以从作品进入，也可以上传图片。上传支持 PNG、JPEG、WebP，原文件不超过 8 MB；超过请求大小的大图会自动缩小或压缩后上传。

图片和元数据保存在 Vercel 私有 Blob 存储。浏览器保存的是 HttpOnly 会话凭据，前端不持久保存 API Key。后台读取只返回配置状态和脱敏尾号；保存前验证模型访问，成功后使用 AES-GCM 加密写入私有存储。作品库属于当前浏览器空间；退出后重新输入邀请码可恢复同一空间。清除网站 Cookie、使用无痕窗口或换设备会进入另一空间，因此重要图片应及时下载。访问有效期为 30 天，保留空间凭据最多一年。

站点不向访客收费或分配额度；OpenAI 实际用量由配置 API Key 的账号承担。可用模型以账号返回的目录为准，调用仍取决于该账号的模型权限与余额。没有逐个付费实测所有模型。

## 项目结构

- `public/`：页面、样式、前端逻辑与示例素材。
- `api/index.js`：Vercel Function 入口。
- `server/api.mjs`：会话、模型目录、图像请求与作品接口。
- `server/invites.mjs`：管理员邀请码配置与并发修改保护。
- `server/provider.mjs`：API Key 验证、加密保存与运行时读取。
- `public/image-options.mjs`：前后端共用的尺寸规则。
- `public/select-menu.mjs`：自定义选择器、键盘操作及菜单位置计算。
- `server/storage.mjs`：私有 Blob 适配与条件写入。
- `tests/`：授权、空间隔离、参数、幂等和存储测试。
- `scripts/design-preview.mjs`：仅用于本地布局检查，不调用 OpenAI。

## 开发与部署

使用 Node.js 24：

```bash
npm ci
npm test
npm run build
node scripts/design-preview.mjs
```

布局预览地址为 `http://127.0.0.1:4174`。使用 `--locked` 参数在 4175 端口查看邀请码入口，使用 `--admin` 参数在 4176 端口查看后台布局。布局预览使用本地夹具，真实数据操作以正式网站为准。

正式版本使用 Vercel 项目 `yingjian-image-studio`，所属团队 `alex-shency`，已连接上述 GitHub 私有仓库。生产分支为 `main`；后续推送到 `main` 会自动触发 Vercel 构建并更新正式网站，其他分支和拉取请求用于预览部署。

在本地完成修改后运行 `npm test` 和 `npm run build`，再提交并推送。可在 Vercel 项目的部署列表查看构建状态与日志；正式地址继续使用 `https://yingjian-image-studio.vercel.app`。

服务端环境变量：

| 变量 | 用途 |
| --- | --- |
| `OPENAI_API_KEY` | 官方 OpenAI API Key，仅服务端使用 |
| `INVITE_CODE` | 首次初始化时导入的普通邀请码，以逗号或换行分隔 |
| `ADMIN_INVITE_CODE` | 超级管理员入口，仅服务端读取 |
| `SESSION_SECRET` | 会话签名与后台 API Key 加密所用的服务端密钥 |
| `BLOB_READ_WRITE_TOKEN` 或 `BLOB_STORE_ID` | 私有 Blob 存储连接，由平台配置 |

环境变量设置在生产与预览环境，源码包不含真实值。启用超级管理员后，首次访问会把原邀请码导入私有存储；之后以后台保存的列表为准。新增邀请码不影响已有会话；停用、删除或修改某个码会使对应会话在后续请求中失效，其他码不受影响。

后台尚未保存 API Key 时使用环境变量中的初始密钥；保存后优先使用后台配置。修改 `SESSION_SECRET` 会使已有会话失效，并使之前加密的 API Key 无法读取，需要重新保存 API Key。

已登录 Vercel CLI 后，可从此目录重新部署：

```bash
npx vercel link --project yingjian-image-studio --scope alex-shency
npx vercel deploy --prod --scope alex-shency
```

不要把 API Key 放入前端文件、公开仓库或浏览器存储。图像请求固定发送到 `https://api.openai.com/v1`。

## 超级管理员后台

先退出普通空间，再使用指定的管理员邀请码进入。邀请码包含用户指定的末尾句点；源码和文档不记录其完整值。

- `#admin`：手动添加、批量生成、复制、修改、启用、停用或删除邀请码。
- `#admin-api`：查看配置状态，提交新的 OpenAI API Key 并验证保存。

后台变更直接保存到私有存储，无需重新部署。普通访客看不到管理入口，服务端会拒绝其管理请求。管理员不具有浏览其他访客私人作品的入口。

使用说明见 `邀请码配置说明.md` 和 `分辨率与比例说明.md`。

## 验证与素材

`验收记录.md` 记录上线验证范围；`功能调研.md` 记录产品取舍；`设计说明.md` 记录视觉与适配；`素材说明.md` 记录示例图片来源。两张公开示例图片明确标为示例，不会混入私人作品库。
