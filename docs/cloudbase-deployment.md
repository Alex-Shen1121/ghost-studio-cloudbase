# CloudBase 适配版部署说明

这个版本使用 CloudBase Run 承载同源 Web 服务。`cloudbase/server.mjs` 把现有 Fetch 风格 API 转换为 Node HTTP 服务，同时直接提供 `public/` 静态文件。浏览器仍然访问相对路径 `/api/*`，不需要再配置跨域地址。

## 当前适配范围

- 数据库继续使用 `DATABASE_URL` 指向的 PostgreSQL。
- 图片继续使用现有 OSS 配置，避免把旧数据和存储协议混在第一次部署里。
- Agent 队列在 `CLOUDBASE_INLINE_QUEUE=1` 时使用进程内异步执行，适合个人低流量试运行。
- 生产环境需要把进程内队列替换成持久队列或 CloudBase 事件函数，避免实例重启时丢失尚未开始的任务。

## 必需环境变量

`OPENAI_API_KEY`、`SESSION_SECRET`、`DATABASE_URL`、`OSS_REGION`、`OSS_BUCKET`、`OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET` 和项目原有的 OSS 配置仍按原说明注入。不要把密钥写入仓库。

## 本地验证

```bash
npm ci
npm test
PORT=8080 STORAGE_MAINTENANCE=1 node cloudbase/server.mjs
curl -fsS http://127.0.0.1:8080/healthz
```

## CloudBase Run

首次部署前在 CloudBase 控制台开通云托管，然后使用当前仓库构建镜像并部署。部署时只注入服务端密钥，公开访问前先完成健康检查、登录流程和图片读写验证。
