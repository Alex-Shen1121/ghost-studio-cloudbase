# CloudBase 适配版部署说明

这个版本使用 CloudBase HTTP 云函数承载同源 Web 服务。`cloudbase/server.mjs` 把现有 Fetch 风格 API 转换为 Node HTTP 服务，同时直接提供 `public/` 静态文件。浏览器仍然访问相对路径 `/api/*`，不需要再配置跨域地址。

## 当前适配范围

- 数据库通过 `@cloudbase/node-sdk` 的 PostgreSQL RPC 访问 CloudBase PG。
- 图片通过 CloudBase PG Storage 私有桶 `ghost-studio` 读写。
- Agent 队列写入 CloudBase PG 的 `cloudbase_agent_queue`，再通过 HTTP 函数内部路由触发 Worker。
- Worker 使用租约抢占，失败任务延迟 30 秒重试，API 请求会扫描超过 10 分钟未完成的任务并重新投递。
- 队列只保存任务定位标识，不保存凭据、提示词或图片内容。

## 必需环境变量

`OPENAI_API_KEY`、`SESSION_SECRET`、`CLOUDBASE_ENV_ID` 和 `CLOUDBASE_APIKEY` 必须注入服务端。`CLOUDBASE_APIKEY` 使用 CloudBase 服务端 API Key，不要使用浏览器发布密钥，也不要把密钥写入仓库。

如果国内云函数无法直连 OpenAI，可配置 `OPENAI_API_BASE_URL` 指向 Vercel 代理的 `/api/openai-proxy/v1`，并在两端配置相同的 `OPENAI_PROXY_SECRET`。代理只转发 OpenAI 请求，不保存密钥。

## 本地验证

```bash
npm ci
npm test
PORT=8080 STORAGE_MAINTENANCE=1 node cloudbase/server.mjs
curl -fsS http://127.0.0.1:8080/healthz
```

## 免费环境部署方式

当前免费环境未开通 CloudRun，因此使用 HTTP 云函数。函数必须监听 `9000`，启动文件为 `scf_bootstrap`。部署后需要通过函数配置注入 `GHOST_CLOUDBASE_ENV_ID`、`GHOST_CLOUDBASE_APIKEY` 和 `GHOST_SESSION_SECRET`，这些变量不能提交到仓库。
