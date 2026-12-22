# CloudBase 适配版部署说明

这个版本使用 CloudBase Run 承载同源 Web 服务。`cloudbase/server.mjs` 把现有 Fetch 风格 API 转换为 Node HTTP 服务，同时直接提供 `public/` 静态文件。浏览器仍然访问相对路径 `/api/*`，不需要再配置跨域地址。

## 当前适配范围

- 数据库通过 `@cloudbase/node-sdk` 的 PostgreSQL RPC 访问 CloudBase PG。
- 图片通过 CloudBase PG Storage 私有桶 `ghost-studio` 读写。
- Agent 队列在 `CLOUDBASE_INLINE_QUEUE=1` 时使用进程内异步执行，适合个人低流量试运行。
- 生产环境需要把进程内队列替换成持久队列或 CloudBase 事件函数，避免实例重启时丢失尚未开始的任务。

## 必需环境变量

`OPENAI_API_KEY`、`SESSION_SECRET`、`CLOUDBASE_ENV_ID` 和 `CLOUDBASE_APIKEY` 必须注入服务端。`CLOUDBASE_APIKEY` 使用 CloudBase 服务端 API Key，不要使用浏览器发布密钥，也不要把密钥写入仓库。

## 本地验证

```bash
npm ci
npm test
PORT=8080 STORAGE_MAINTENANCE=1 node cloudbase/server.mjs
curl -fsS http://127.0.0.1:8080/healthz
```

## CloudBase Run

首次部署前在 CloudBase 控制台开通云托管，然后使用当前仓库构建镜像并部署。部署时只注入服务端密钥，公开访问前先完成健康检查、登录流程和图片读写验证。

## 免费环境部署方式

当前免费环境未开通 CloudRun，因此使用 HTTP 云函数。函数必须监听 `9000`，启动文件为 `scf_bootstrap`。部署后需要通过函数配置注入 `GHOST_CLOUDBASE_ENV_ID`、`GHOST_CLOUDBASE_APIKEY` 和 `GHOST_SESSION_SECRET`，这些变量不能提交到仓库。
