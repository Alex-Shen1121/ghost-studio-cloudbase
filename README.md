# 映间 · AI 图片工作台

面向自己与少量朋友的图片创作网站。使用邀请码注册账号，然后以用户名和密码登录，支持手机、平板和桌面浏览器。

正式地址：[映间](https://yingjian-image-studio.vercel.app)

源码仓库：[Alex-Shen1121/yingjian-image-studio](https://github.com/Alex-Shen1121/yingjian-image-studio)（私有），默认分支为 `main`。

## 已实现

- 文字生图、上传参考图、整图编辑、画笔涂选局部编辑。
- 从官方 OpenAI 账号动态读取所有 `gpt-image-*` 模型，保留固定版本，并列出 `chatgpt-image-latest` 别名。
- 按模型切换比例、分辨率与质量；较新模型提供 15 种预设比例及自定义宽高，手动输入每次生成 1–10 张。
- 超级管理员可在后台验证并保存 OpenAI API Key，新配置立即生效。
- 私人作品库、搜索、收藏、下载、复用描述、保留编辑前的版本。
- 用户名与密码登录，注册必须提供有效邀请码；普通用户与超级管理员由服务端区分。
- 邀请码可批量生成、修改、启停及删除，仅用于控制新注册；所有普通账户拥有完整创作功能。
- 作品保留生成模型、质量、思考强度、批次和真实文件大小；多图支持左右按钮与方向键切换，最近图片不再截断为三张。
- 作品可主动分享到登录成员可见的广场，展示提示词并支持撤回。
- 超级管理员按邀请码查看注册用户与累计生成张数；旧版未记录归属的账号可手动关联。
- 共享 API 预算由管理员校准余额；按模型、分辨率和生成质量估算费用与最多可生成张数。
- GPT Image 2.6 支持独立的思考强度选择（complexity），与生成质量分开。
- 桌面工作台固定为一屏高度，右侧图片完整缩放，左侧参数独立滚动，生成按钮保持可见；手机保留底部导航和参数抽屉。
- 自定义选择器会根据剩余空间向下或向上展开；常用画幅带形状与用途说明，其余比例收进「更多比例」。
- 分辨率按「1080P 档 / 2K 档 / 4K 档 · 实际像素」显示；自定义像素入口位于分辨率选项中。

## 使用方式

打开网站，选择「注册账户」，填写用户名、密码和邀请码；以后使用用户名与密码登录。进入后选择模型并填写描述。图片编辑可以从作品进入，也可以上传图片。上传支持 PNG、JPEG、WebP，原文件不超过 8 MB；超过请求大小的大图会自动缩小或压缩后上传。

图片和元数据保存在 Vercel 私有 Blob 存储。密码使用随机盐和 scrypt 哈希，会话使用随机令牌与 HttpOnly Cookie。作品属于账户，支持跨设备登录；升级时会验证旧版浏览器空间凭据，并将原有作品关联给首次认领的账户。未主动分享的图片仅本人可见。

API Key 只在服务端读取。后台保存前验证模型访问，成功后使用 AES-GCM 加密写入私有存储；读取仅返回配置状态和脱敏尾号。

站点不向访客收费，也不分配个人额度；OpenAI 实际用量由配置 API Key 的账号承担。可用模型以账号返回的目录为准，调用仍取决于该账号的模型权限与余额。没有逐个付费实测所有模型。

## 项目结构

- `public/`：页面、样式、前端逻辑与示例素材。
- `api/index.js`：Vercel Function 入口。
- `server/api.mjs`：会话、模型目录、图像请求与作品接口。
- `server/accounts.mjs`：账号、密码哈希、会话、尝试频率限制与旧空间认领。
- `server/square.mjs`：仅登录成员可见的分享广场。
- `server/budget.mjs` 与 `public/pricing.mjs`：余额校准、用量记录与图像费用估算。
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

布局预览地址为 `http://127.0.0.1:4174`。使用 `--locked` 参数在 4175 端口查看邀请码入口，使用 `--admin` 参数在 4176 端口查看后台布局，使用 `--batch` 参数在 4178 端口查看四张图片的批次布局。布局预览使用本地夹具，真实数据操作以正式网站为准。

正式版本使用 Vercel 项目 `yingjian-image-studio`，所属团队 `alex-shency`，已连接上述 GitHub 私有仓库。生产分支为 `main`；后续推送到 `main` 会自动触发 Vercel 构建并更新正式网站，其他分支和拉取请求用于预览部署。

在本地完成修改后运行 `npm test` 和 `npm run build`，再提交并推送。可在 Vercel 项目的部署列表查看构建状态与日志；正式地址继续使用 `https://yingjian-image-studio.vercel.app`。

服务端环境变量：

| 变量 | 用途 |
| --- | --- |
| `OPENAI_API_KEY` | 官方 OpenAI API Key，仅服务端使用 |
| `INVITE_CODE` | 首次初始化时导入的普通邀请码，以逗号或换行分隔 |
| `ADMIN_INITIAL_PASSWORD` | 首次初始化管理员的随机密码；账号建立后修改密码以账户记录为准 |
| `ADMIN_USERNAME` | 可选的初始管理员用户名，默认 `admin` |
| `ADMIN_INVITE_CODE` | 旧版本保留配置，不再作为登录入口或普通注册邀请码 |
| `SESSION_SECRET` | 会话签名与后台 API Key 加密所用的服务端密钥 |
| `BLOB_READ_WRITE_TOKEN` 或 `BLOB_STORE_ID` | 私有 Blob 存储连接，由平台配置 |

环境变量设置在生产与预览环境，源码包不含真实值。启用超级管理员后，首次访问会把原邀请码导入私有存储；之后以后台保存的列表为准。停用、删除或修改邀请码只影响后续注册，不影响已注册账户。

后台尚未保存 API Key 时使用环境变量中的初始密钥；保存后优先使用后台配置。不要更改 `SESSION_SECRET`：它还用于旧空间凭据验证及 API Key 加密；更改后无法读取旧密钥配置，需要重新保存。

已登录 Vercel CLI 后，可从此目录重新部署：

```bash
npx vercel link --project yingjian-image-studio --scope alex-shency
npx vercel deploy --prod --scope alex-shency
```

不要把 API Key 放入前端文件、公开仓库或浏览器存储。图像请求固定发送到 `https://api.openai.com/v1`。

## 超级管理员后台

使用独立的管理员账号登录。初始账号为 `admin`，随机初始密码通过单独的本地交付文件提供，不进入 Git 仓库。登录后可在「账户设置」修改用户名、昵称和密码。

- `#admin`：手动添加、批量生成、复制、修改、启用、停用或删除邀请码。
- `#admin-api`：查看配置状态，提交新的 OpenAI API Key 并验证保存。
- `#budget`：查看公共费用测算与共享额度。
- `#admin-budget`：管理员专用的余额校准表单，留在后台设置中。
- `#square`：所有已登录成员可以浏览分享，作者或管理员可撤回分享。

后台变更直接保存到私有存储，无需重新部署。普通访客看不到管理入口，服务端会拒绝其管理请求。管理员不具有浏览其他访客私人作品的入口。

使用说明见 `邀请码配置说明.md` 和 `分辨率与比例说明.md`。

## 余额与价格的边界

普通图像 API Key 不保证具备组织账单权限；官方 Costs API 返回历史费用，不返回剩余信用余额。网站不会把未知余额显示为 0 或无限额度。管理员需要从 OpenAI 账单页校准美元余额，之后按本站返回的实际 usage 估算扣减；其他应用的用量、退款、充值、订阅赠额及到期不会自动同步。

张数测算按图片输出费用计算上限，文本与参考图输入另外计费。价格核对日期为 2026-11-06，来源为 [OpenAI 图像生成文档](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs)、[价格页](https://developers.openai.com/api/docs/pricing) 和各模型页；未知型号显示价格待确认。

## 验证与素材

`验收记录.md` 记录上线验证范围；`功能调研.md` 记录产品取舍；`设计说明.md` 记录视觉与适配；`素材说明.md` 记录示例图片来源。两张公开示例图片明确标为示例，不会混入私人作品库。
