# 映间 · AI 图片工作台

面向自己与少量朋友的图片创作网站。输入共享邀请码即可使用，支持手机、平板和桌面浏览器。

正式地址：https://yingjian-image-studio.vercel.app

## 已实现

- 文字生图、上传参考图、整图编辑、画笔涂选局部编辑。
- 从官方 OpenAI 账号动态读取所有 `gpt-image-*` 模型，保留固定版本，并列出 `chatgpt-image-latest` 别名。
- 按模型切换可用比例与质量；一次生成 1、2 或 4 张。
- 私人作品库、搜索、收藏、下载、复用描述、保留编辑前的版本。
- 可配置一个或多个共享邀请码，没有注册、账户管理、邀请码管理或站内额度管理。
- 桌面左右分栏；手机底部导航和参数抽屉。

## 使用方式

打开网站，输入交付的邀请码，选择模型并填写描述。图片编辑可以从作品进入，也可以上传图片。上传支持 PNG、JPEG、WebP，原文件不超过 8 MB；超过请求大小的大图会自动缩小或压缩后上传。

图片和元数据保存在 Vercel 私有 Blob 存储。浏览器保存的是 HttpOnly 会话凭据，前端不保存 API Key。作品库属于当前浏览器空间；退出后重新输入邀请码可恢复同一空间。清除网站 Cookie、使用无痕窗口或换设备会进入另一空间，因此重要图片应及时下载。访问有效期为 30 天，保留空间凭据最多一年。

站点不向访客收费或分配额度；OpenAI 实际用量由配置 API Key 的账号承担。可用模型以账号返回的目录为准，调用仍取决于该账号的模型权限与余额。没有逐个付费实测所有模型。

## 项目结构

- `public/`：页面、样式、前端逻辑与示例素材。
- `api/index.js`：Vercel Function 入口。
- `server/api.mjs`：邀请码、会话、模型目录、图像请求与作品接口。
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

布局预览地址为 `http://127.0.0.1:4174`。使用 `--locked` 参数在 4175 端口查看邀请码入口。

正式版本使用 Vercel 项目 `yingjian-image-studio`，所属团队 `alex-shency`。本次通过 Vercel 连接器上传源码并部署，尚未绑定 Git 仓库自动部署。

服务端环境变量：

| 变量 | 用途 |
| --- | --- |
| `OPENAI_API_KEY` | 官方 OpenAI API Key，仅服务端使用 |
| `INVITE_CODE` | 一个或多个共享邀请码，以逗号或换行分隔 |
| `SESSION_SECRET` | 会话签名密钥 |
| `BLOB_READ_WRITE_TOKEN` 或 `BLOB_STORE_ID` | 私有 Blob 存储连接，由平台配置 |

环境变量设置在生产与预览环境，源码包不含真实值。新增邀请码不影响已有会话；删除某个码并重新部署后，使用该码的会话在新版网站失效，其他码不受影响。使用另一个有效码仍可恢复原浏览器空间。更换 `SESSION_SECRET` 会使已有空间凭据失效。

已登录 Vercel CLI 后，可从此目录重新部署：

```bash
npx vercel link --project yingjian-image-studio --scope alex-shency
npx vercel deploy --prod --scope alex-shency
```

不要把 API Key 放入前端文件、公开仓库或浏览器存储。图像请求固定发送到 `https://api.openai.com/v1`。

## 配置多个邀请码

在 Vercel 项目设置的环境变量中编辑 `INVITE_CODE`，将所有需要保留的邀请码放在同一个值里，以逗号或换行分隔。每个码区分大小写，最多 128 个字符；首尾空格、空行和重复项会被忽略。逗号和换行用作分隔，不能作为邀请码内容。

保存到生产环境后，对最新部署执行重新部署才会生效。操作步骤见 `邀请码配置说明.md`。所有邀请码均可重复使用，权限一致，没有使用次数、积分或额度管理。

## 验证与素材

`验收记录.md` 记录上线验证范围；`功能调研.md` 记录产品取舍；`设计说明.md` 记录视觉与适配；`素材说明.md` 记录示例图片来源。两张公开示例图片明确标为示例，不会混入私人作品库。
