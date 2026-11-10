# Ghost Studio · AI 图片工作台

面向自己与少量朋友的图片创作网站。使用邀请码注册账号，然后以用户名和密码登录，支持手机、平板和桌面浏览器。

正式地址：[Ghost Studio](https://image.codingshen.top)

源码仓库：[Alex-Shen1121/ghost-studio](https://github.com/Alex-Shen1121/ghost-studio)（私有），默认分支为 `main`。

## 已实现

- 提示词工厂：上传一张原图，按任务目标、主体、风格、构图、场景、光照与约束生成分析和完整的分章节提示词；保留小标题、分点与文案表格，支持编辑、复制、一键带入工作台，再由用户手动生成。
- 默认使用 `gpt-6-luna` 和 `reasoning.effort: max` 反推，超级管理员可在「后台管理 → 提示词工厂」更换模型和强度；与生图共用服务端 API Key。
- 文字生图、最多 16 张参考图、整图编辑、画笔涂选局部编辑；支持批量选择、拖放、粘贴、逐张移除与设置首图。
- GPT Image 2.6 支持原生 GIF 动图生成，可设置 2–16 帧、每帧 20–2000 毫秒，默认自动选择尺寸；支持静态参考图引导动图。
- 从官方 OpenAI 账号动态读取所有 `gpt-image-*` 模型，保留固定版本，并列出 `chatgpt-image-latest` 别名。
- 静态图片按模型切换比例、分辨率与质量；较新模型提供 15 种预设比例及自定义宽高，手动输入每次生成 1–10 张。
- 超级管理员可在后台验证并保存 OpenAI API Key，新配置立即生效。
- 私人作品库、搜索、收藏、下载、复用描述、保留编辑前的版本；支持多选后批量收藏、取消收藏、打包下载或删除。
- 用户名与密码登录，注册必须提供有效邀请码；普通用户与超级管理员由服务端区分。
- 邀请码可批量生成、启停及删除，每个码仅可注册一个账户，绑定后不可换绑或改码；未绑定时可修改码值。邀请码停用、删除不影响已有账户。
- 作品保留生成模型、质量、思考强度、批次和真实文件大小；多图支持左右按钮与方向键切换，最近图片不再截断为三张。
- 作品可主动分享到登录成员可见的广场，展示提示词并支持撤回。
- 超级管理员在「账户管理」查看全部账户与各模型的累计生成张数，启停其他账户，并查看每个账户的生成历史、原图、完整提示词与参数；账户不能删除，统计独立于邀请码。
- 共享 API 预算由管理员校准余额；按模型、分辨率和生成质量估算费用与最多可生成张数。
- GPT Image 2.6 支持独立的思考强度选择（complexity），与生成质量分开。
- 桌面工作台按 1:1:3 分为提示词、参数设置、图片预览，固定一屏高度；提示词栏仅输入框可上下滚动，多张参考图横向浏览，参数栏独立滚动；导航移至顶部。平板与手机用标签切换提示词和参数，手机保留底部导航。
- 预览右侧展示当前批次的全部缩略图，支持垂直滚动与快速切换；单张结果不显示该栏。
- 右上角常驻任务中心；每账户最多 3 个并发生图任务，服务器跨实例校验，刷新、切换页面和退出后仍可查看已提交任务的结果。
- 任务中心只在页面可见且有活动任务时定时同步；空闲和隐藏页面停止查询，返回页面或手动打开任务中心时同步一次，网络故障逐步降低查询频率。
- 刷新先检查服务端会话，不再短暂显示登录页；网络故障展示重连。新增按实际日期记录的完整更新日志，移除使用帮助入口。
- 画面风格由用户直接写入提示词，不再提供独立风格选项，也不在后台追加风格描述。
- 自定义选择器会根据剩余空间向下或向上展开；常用画幅带形状与用途说明，其余比例收进「更多比例」。
- 分辨率按「1080P 档 / 2K 档 / 4K 档 · 实际像素」显示；自定义像素入口位于分辨率选项中。

## 使用方式

提示词工厂位于主导航。上传 PNG、JPEG 或 WebP 原图，按需补充用途、保留或避免事项，再点击「反推提示词」。原图与分析私有保存；刷新、退出再登录后可从任务中心查看。每账户可同时执行一个反推任务，独立于三个生图名额。最终提示词按主体、风格、镜头、场景文案、光照与约束优先级六章组合，不再生成压缩摘要。结果页展示完整提示词和生图参数建议，不再单独展示画面拆解及分析费用；原始分析仍随历史记录保存。旧记录会直接使用已保存的详细章节整理，无须重复付费分析。完整提示词可以编辑，生成建议按原图画幅和所选图像模型的能力适配。点击「带入提示词」跳转工作台，完整填入提示词与建议参数，保留换行；勾选后也可把原图带作参考。带入不会自动生成，用户可继续编辑，主动点击工作台的生成按钮后才会提交生图任务。

完整提示词在反推、工作台、保存与复用流程中最多支持 32000 字符，与官方 [生图](https://developers.openai.com/api/reference/resources/images/methods/generate) 和 [编辑](https://developers.openai.com/api/reference/resources/images/methods/edit) 接口一致；超长时明确拒绝，不截断内容。

反推使用 OpenAI Responses 后台模式，创建一次任务后保存响应编号，状态查询采用短请求；Astra / max 等长推理不再受单次函数 300 秒时限影响。刷新或退出再登录后，网站查询同一个任务，不重新创建付费分析。临时连接错误保留执行状态，可在任务中心或反推页停止任务；同步时如果发现任务超过一小时仍在执行，会请求取消。只有后台明确完成、失败或取消才结算状态。

后台响应使用 `store: true` 以支持关页后恢复，受 [OpenAI 数据保留规则](https://developers.openai.com/api/docs/guides/your-data) 约束；网站成功保存结果和用量后请求删除上游响应。网页关闭期间由 OpenAI 继续执行，结果在重新访问时同步至本站；长期未重新访问的响应可能随上游保留期限到期。旧版已超时且没有响应编号的任务不能自动恢复。参考 [OpenAI 后台模式](https://developers.openai.com/api/docs/guides/background)。

反推是视觉重建建议，不能恢复不可见的原始提示词或原始生成参数。分析采用官方 Responses API 的图像输入和严格结构化输出，思考强度不会混入生图参数；分析用量计入共享预算，但生成图片张数保持为零。模型目录和思考强度以已核对的 GPT-6 Luna、GPT-6 Sol、GPT-6.1 Sol、GPT-6.1 Terra、GPT-6 Astra 及其日期版本为范围，再与当前密钥的可用模型取交集。参考 [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna)、[结构化输出](https://developers.openai.com/api/docs/guides/structured-outputs)、[图像输入](https://developers.openai.com/api/docs/guides/images-vision)。

打开网站，选择「注册账户」，填写用户名、密码和邀请码；以后使用用户名与密码登录。进入后选择模型并填写描述。图片编辑可以从作品进入，也可以上传图片。参考图支持 PNG、JPEG、WebP，最多 16 张、每张原文件不超过 8 MB；多图共用请求容量，大图自动缩放、压缩。第 1 张是编辑主图，其他图用于参考；涂选只作用于第 1 张，点击缩略图可更换首图。

选择 GPT Image 2.6 后，可在模型下方切换「GIF 动图」，帧数和速度在参数中设置。GIF 以原始动图保存、预览、分享和下载，记录实际尺寸、帧数、总时长及文件大小；GIF 不使用涂选蒙版，上传参考图仍需静态图片。动图生成还取决于当前 API Key 的 GIF 预览权限；格式不被接受时会明确显示错误。GIF 费用以实际返回用量为准，静态图片价格估算不套用于动图。

提交任务后无需保持当前页面打开，可继续修改下一组提示词。图片生成任务通过 Vercel `waitUntil` 执行，函数上限为 300 秒；超时或部署中断会标记未完成，不自动重试付费请求。任务中心显示最近 50 项任务，过期状态在读取时核对；作品仍完整保留在作品库。批量下载采用 ZIP，单批原图总计最多 200 MB。

账户、会话、邀请码、任务、配置、用量和作品信息保存在 Neon PostgreSQL 的 15 张业务与支撑表；图片与反推原图保存在阿里云 OSS。当前升级完整保留已有账户、密码、登录态、作品和用量，旧的 `ghost_records` 封存为只读备份。详见[业务表与迁移说明](docs/database/业务表与迁移.md)。项目已移除 Vercel Blob 依赖，早期经用户确认放弃的 Blob 图片不在此次迁移范围内。

OSS 使用 `codingshen-image/ghost-studio/` 专用目录，上传的每张图片显式设为私有对象，不修改共用 Bucket 的其他文件和公开设置。浏览与下载通过网站校验权限；图片采用唯一 ID，结构化记录以数据库原子条件写入保护并发。

超过 512 KiB 的图片以 256 KiB 分块上传，连接临时失败时在同一次任务执行中续传未完成的部分，不重新调用模型。图片合并响应丢失时按完整内容摘要、大小和格式确认结果；失败会清理未完成的分块。保存仍受函数总时限约束，持续不可用不能无限等待。可在配置了 OSS 环境变量的服务端运行 `node scripts/verify-oss.mjs --large` 验证接近 GIF 体积的私有上传、读取和清理；该命令不调用模型。

密码使用随机盐和 scrypt 哈希，会话使用随机令牌与 HttpOnly Cookie。账户 ID、密码哈希、登录令牌和邀请码绑定均由数据库保存。作品属于账户，支持跨设备登录；此次分表保持已有账户与作品空间归属不变。其他普通账户无法访问未分享的作品；超级管理员可通过账户管理查看生成历史。已删除原图不恢复，仅展示系统已经保留的历史信息。

API Key 只在服务端读取。后台保存前验证模型访问，成功后使用 AES-GCM 加密写入私有存储；读取仅返回配置状态和脱敏尾号。

站点不向访客收费，也不分配个人额度；OpenAI 实际用量由配置 API Key 的账号承担。可用模型以账号返回的目录为准，调用仍取决于该账号的模型权限与余额。没有逐个付费实测所有模型。

## 项目结构

- `public/`：页面、样式、前端逻辑与示例素材。
- `api/index.js`：Vercel Function 入口。
- `server/api.mjs`：会话、模型目录、图像请求与作品接口。
- `server/accounts.mjs`：账号、密码哈希、会话、一次性邀请码绑定、账户启停与旧空间认领。
- `server/tasks.mjs` 与 `public/tasks.mjs`：后台任务、三个并发名额、近期任务记录与状态同步。
- `server/prompt-factory.mjs`：反推配置、原图校验、后台分析、私有结果与实际用量记录。
- `public/prompt-factory.js`、`public/factory-options.mjs`、`public/factory-admin.mjs`：提示词工厂界面、模型适配与管理员配置。
- `public/bulk-actions.mjs`：批量作品操作与 ZIP 下载；构建时复制带许可证的 fflate 浏览器模块。
- `public/changelog.mjs`：按日期记录公开更新内容。
- `server/account-stats.mjs`：按账户及模型累计统计、任务去重与删除后的历史保留。
- `server/square.mjs`：仅登录成员可见的分享广场。
- `server/budget.mjs` 与 `public/pricing.mjs`：余额校准、用量记录与图像费用估算。
- `server/invites.mjs`：管理员邀请码配置与并发修改保护。
- `server/provider.mjs`：API Key 验证、加密保存与运行时读取。
- `public/image-options.mjs`：前后端共用的尺寸规则。
- `public/media-options.mjs`：GIF 参数、参考图限制、上传容量与文件格式。
- `server/gif.mjs`：读取 GIF 实际尺寸、帧数和时长。
- `public/select-menu.mjs`：自定义选择器、键盘操作及菜单位置计算。
- `server/storage.mjs`：PostgreSQL 与 OSS 分流及迁移就绪保护。
- `server/oss.mjs`：OSS V4 签名、对象私有写入、专用目录隔离与图片流式读写。
- `server/schema.mjs`：15 张业务与支撑表、约束、索引和原子业务事务。
- `server/database.mjs`：业务读写接口、条件更新、数据库聚合与分页。
- `scripts/migrate-business-tables.mjs`：从旧记录表无损导入业务表、校验及封存。
- `scripts/initialize-database.mjs`：用户明确同意后的空库初始化，随机管理员密码只写入受限文件；非空数据库拒绝执行。
- `scripts/verify-oss.mjs`：在构建环境验证私有权限和图片读写，结束后清理临时图片。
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

布局预览地址为 `http://127.0.0.1:4174`。使用 `--locked` 参数在 4175 端口查看邀请码入口，使用 `--admin` 参数在 4176 端口查看后台布局，使用 `--batch` 参数在 4178 端口查看四张图片的批次布局。使用 `--gif` 参数在 4179 端口查看 GIF 参数与多图布局，使用 `--references` 在 4180 端口查看多参考图编辑。可叠加 `--tasks`、`--selection`、`--parameter-pane` 查看任务中心、多选和参数页；`--factory-filled`、`--factory-running` 可查看提示词工厂的结果态与进行中状态；`PREVIEW_PORT` 可指定端口。布局预览使用本地夹具，真实数据操作以正式网站为准。

正式版本使用 Vercel 项目 `ghost-studio`，所属团队 `alex-shency`，已连接上述 GitHub 私有仓库。生产分支为 `main`；后续推送到 `main` 会自动触发 Vercel 构建并更新正式网站，其他分支和拉取请求用于预览部署。

访问统计使用 [Vercel Web Analytics](https://vercel.com/docs/analytics/quickstart)。本站为原生 JavaScript 应用，构建时复制 `@vercel/analytics` 浏览器模块与许可证，由独立的 `public/analytics.mjs` 加载。首次访问及哈希页面切换映射为 `/create`、`/library`、`/factory` 等统计路径；仅上报预设路径，不添加提示词、图片或账户信息等自定义事件。连续相同页面不重复计数，本地预览不启用统计。需要在 Vercel 项目的 Analytics 中启用 Web Analytics，并在部署后查看数据；统计脚本被拦截时不影响创作功能。

在本地完成修改后运行 `npm test` 和 `npm run build`，再提交并推送。可在 Vercel 项目的部署列表查看构建状态与日志；正式地址为 `https://image.codingshen.top`，原 Vercel 默认地址继续可用。

服务端环境变量：

| 变量 | 用途 |
| --- | --- |
| `OPENAI_API_KEY` | 官方 OpenAI API Key，仅服务端使用 |
| `SESSION_SECRET` | 会话签名与后台 API Key 加密所用的服务端密钥 |
| `OSS_BUCKET` | `codingshen-image` |
| `OSS_REGION` | `oss-cn-shanghai` |
| `OSS_ENDPOINT` | `https://oss-cn-shanghai.aliyuncs.com` |
| `OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET` | 专用 RAM 身份，仅服务端 Secret |
| `DATABASE_URL` | Neon 数据库连接串，仅服务端使用，由免费集成配置 |
| `STORAGE_MAINTENANCE` | 迁移期间设为 `1` 暂停 API，完成后移除并重新部署 |

生产密钥只配置在生产环境；预览环境需要独立测试资源，缺少配置时拒绝访问数据。源码包不含真实值。当前管理员与空邀请码表已经初始化；邀请码由管理员在后台添加或批量生成，旧邀请码不再自动导入。每个邀请码只能绑定一个账户，已绑定码不可修改或复用。停用、删除邀请码不影响已注册账户。

后台尚未保存 API Key 时使用环境变量中的初始密钥；保存后优先使用后台配置。不要更改 `SESSION_SECRET`：它还用于旧空间凭据验证及 API Key 加密；更改后无法读取旧密钥配置，需要重新保存。

已登录 Vercel CLI 后，可从此目录重新部署：

```bash
npx vercel link --project ghost-studio --scope alex-shency
npx vercel deploy --prod --scope alex-shency
```

不要把 API Key 放入前端文件、公开仓库或浏览器存储。图像请求固定发送到 `https://api.openai.com/v1`。

## 超级管理员后台

使用独立的管理员账号登录。初始账号为 `admin`，随机初始密码通过单独的本地交付文件提供，不进入 Git 仓库。登录后可在「账户设置」修改用户名、昵称和密码。

- `#admin`：添加、批量生成、复制、启停或删除邀请码；未绑定时可改码，绑定后的备注仍可编辑。
- `#admin-accounts`：全部账户及按模型统计的累计张数，可启用或停用其他账户，不能删除。
- `#admin-api`：查看配置状态，提交新的 OpenAI API Key 并验证保存。
- `#budget`：查看公共费用测算与共享额度。
- `#admin-budget`：管理员专用的余额校准表单，留在后台设置中。
- `#square`：所有已登录成员可以浏览分享，作者或管理员可撤回分享。

后台变更直接保存到服务端存储，无需重新部署。普通访客看不到管理入口，服务端会拒绝其管理请求。超级管理员可在账户管理查看生成历史。停用账户立即阻止新的登录和已有会话的后续请求；重新启用后需重新登录，作品和累计张数保留。不能停用自己的账户。

图片统计属于账户，按实际模型分别汇总；以用量账本和完成任务去重，兼容早期作品元数据与旧浏览器空间。删除作品前保留最小历史信息，累计数量不减少。旧数据没有模型时显示「未记录模型」，不猜测。旧版已存在的多账户邀请码绑定保留，禁止该码再注册；历史无邀请码记录的账户继续使用，取消人工换绑入口。

使用说明见 `邀请码配置说明.md` 和 `分辨率与比例说明.md`。

## 余额与价格的边界

普通图像 API Key 不保证具备组织账单权限；官方 Costs API 返回历史费用，不返回剩余信用余额。网站不会把未知余额显示为 0 或无限额度。管理员需要从 OpenAI 账单页校准美元余额，之后按本站返回的实际 usage 估算扣减；其他应用的用量、退款、充值、订阅赠额及到期不会自动同步。

张数测算按图片输出费用计算上限，文本与参考图输入另外计费。价格核对日期为 2026-11-06，来源为 [OpenAI 图像生成文档](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs)、[价格页](https://developers.openai.com/api/docs/pricing) 和各模型页；未知型号显示价格待确认。

## 验证与素材

`验收记录.md` 记录上线验证范围；`功能调研.md` 记录产品取舍；`设计说明.md` 记录视觉与适配；`素材说明.md` 记录示例图片来源。两张公开示例图片明确标为示例，不会混入私人作品库。

## AI 提示词优化

创作页提示词右侧的「AI 优化」支持文字生图、图片编辑及 GIF：填写可选要求，点击开始后预览、编辑候选，再主动应用。应用仅更新文本，支持精确撤销；手动编辑后撤销失效。补充要求变更需重新优化；关闭、取消、失败和迟到响应不会覆盖原文。原文或模式改变后必须重新打开。

超级管理员通过 `#admin-optimizer` 配置优化模型和思考强度；默认 `gpt-6.1-sol / xhigh`，独立保存于 `settings/prompt-optimizer.json`，复用 API 设置的密钥。模型取已有目录与当前密钥可用型号的交集，配置保存使用版本与原子条件写入校验。提示词工厂默认值保持 `gpt-6-luna / max`。

接口：`POST /api/prompt-optimizer`（登录用户，prompt、requirements、mode、outputFormat）；`GET/PUT /api/admin/prompt-optimizer`（超级管理员，model、effort、revision）。原文和候选最多 32,000 字符，补充要求最多 2,000；不截断输入，拒绝不完整、空白、超限及异常输出。请求最长 240 秒，不自动重试；同一账户一次只允许一个在途优化。关闭和取消会中止浏览器等待并尽力中止上游连接，不能保证上游已经开始的计算不产生费用；暂未释放时会明确提示稍后重试。成功取得的用量记录计入共享预算，图像计数为零。

本地布局（模拟候选）使用 `node scripts/design-preview.mjs --admin --references --optimizer`。真实模型验收独立于常规测试，需要在服务端安全注入 `OPENAI_API_KEY` 后运行 `OPTIMIZER_SMOKE=1 node scripts/optimizer-smoke.mjs`；该脚本调用实际服务验证有/无补充及分章长文，配置和用量仅写入内存，不修改生产数据。

模型边界核对于 2026-11-07，依据 [OpenAI GPT-6.1 Sol 文档](https://developers.openai.com/api/docs/models/gpt-6.1-sol)及同目录其余模型页；后端使用保守字节上界预留完整输出空间，能力未知的型号不能使用。
