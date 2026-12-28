# 自托管: docker compose (#1480)

同一份 `server/` 有两个部署目标: `cf` (默认, `wrangler deploy` 到 Cloudflare, 见 [cloudflare.md](cloudflare.md)) 与 `docker` (本文)。`docker` 用 Cloudflare 开源的 Workers 运行时 [workerd](https://github.com/cloudflare/workerd) 跑同一份代码, 适合放在自己的 VPS, NAS 或内网机器上, 不需要 CF 账号。

- 镜像: 根目录 `Dockerfile` 两阶段。Node 阶段照 `.github/workflows/deploy.yml` 构建 Web 与 `server/public` (含 `hxaioa.mjs`), 再用 `wrangler deploy --dry-run` 打出单文件 Worker; 运行阶段是官方 `cloudflare/workerd` 镜像。
- 编排: 根目录 `docker-compose.yaml`, 一个服务 `aioa`, 端口 8787, 具名数据卷 `aioa-data` 挂到 `/data`, 密钥从 `.env` 读。
- 配置: `server/wrangler.toml` 仍是唯一真源, `tools/gen-docker-config.mjs` 转出 `server/wrangler.docker.json` (去掉 workerd 不认的 `services` `version_metadata` `routes`, D1 按绑定名建库, 密钥声明成从环境变量读, `vars` 加 `DEPLOY_TARGET=docker`)。
- Durable Object, D1, R2 在 workerd 里都是本地模拟, 全部落在 `/data`。

## 起服务

需要 Docker 与 compose 插件, 在仓库根目录:

```bash
cp .env.example .env            # 填 AUTH_TOKEN, TOKEN_SECRET, SETUP_CODE (openssl rand -hex 32 生成)
docker compose up -d --build
curl -s http://127.0.0.1:8787/health          # {"ok":true,...}
```

- `.env` 每一行都要留着, 可以留空: workerd 启动时逐项读 `.env.example` 里列的变量, 缺一行就不启动; 留空等于没配, 对应功能关掉。各项的含义见 [env.md](env.md)。
- 起不来先看日志: `docker compose logs -f aioa`。容器以非 root (UID 65532) 运行; 镜像里的 `/data` 已归它所有, 具名卷首次创建时继承, 不用手动 chown。若改成绑定宿主目录, 要先 `sudo chown 65532:65532 <目录>`, 否则报 Permission denied。
- 浏览器打开 `http://127.0.0.1:8787` 就是 Web 端, 与 CF 上一样随服务端发布。

## 首次初始化

服务端第一次起来时还没有主人账号, 用 `.env` 里的 `SETUP_CODE` 建一次:

- 安卓 App: 服务器地址填本机地址, 登录页按提示输入初始化码创建主人。
- 或直接调接口:

```bash
curl -s -X POST http://127.0.0.1:8787/api/v1/setup -H 'content-type: application/json' \
  -d '{"code":"<SETUP_CODE>","name":"<登录名>","password":"<密码>"}'
```

之后 Web 用这个账号登录。主人在 Web 的 设置 → 管理 → 部署 能看到部署目标与每项能力开没开 (见下文能力表)。

## 反代与 TLS

容器只监听 HTTP 8787, TLS 交给前面的反代。客户端靠 WebSocket 收消息, 反代必须放行 Upgrade。

Caddy (自动申请证书, WebSocket 不用另配):

```
aioa.example.com {
	reverse_proxy 127.0.0.1:8787
}
```

nginx:

```nginx
server {
    listen 443 ssl http2;
    server_name aioa.example.com;
    ssl_certificate     /etc/ssl/aioa/fullchain.pem;
    ssl_certificate_key /etc/ssl/aioa/privkey.pem;
    client_max_body_size 100m;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }
}
```

只在内网用时, 把 compose 的端口改成 `"127.0.0.1:8787:8787"`, 避免没有 TLS 的端口直接暴露到公网。

## 升级, 备份

- 升级: `git pull && docker compose up -d --build`。数据在卷 `aioa-data`, 重建容器不丢 (`docker compose down -v` 才会删卷); Hub 的表结构由代码在启动时迁移, 与 CF 上一样。
- 备份: 先 `docker compose stop`, 再把卷打包: `docker run --rm -v <项目名>_aioa-data:/data -v "$PWD":/bak busybox tar czf /bak/aioa-$(date +%F).tgz -C /data .` (卷名看 `docker volume ls`), 然后 `docker compose start`。恢复就是停服务, 把包解回同一个卷。
- 改了 `server/wrangler.toml` (加绑定, 加变量, 改 cron) 或 `server/src/env.ts` 里的变量后, 运行 `node tools/gen-docker-config.mjs` 重新生成 `server/wrangler.docker.json`, 新增的密钥同时加进 `.env.example`; CI 用 `node tools/gen-docker-config.mjs --check` 核对两者没落下。

## 两种目标的能力差异

由切点 `deploy.caps` 给出 (`protocol/src/v1/deploy.ts` 的 `deployCapsCore`), 按 `DEPLOY_TARGET` 与绑定推出, 插件可以改; CF 专属功能读它决定开关, 代码里不写 `if (docker)`。主人在 Web 部署页看到的就是这张表的实时结果。

| 能力 | cf | docker (compose 默认) |
| --- | --- | --- |
| 邮件入站 | 开: CF 邮件路由投到本 Worker 的信进邮件群 | 关, 只在 CF: workerd 不跑 `email()` 入口 |
| 网盘 (HX-CF-Drive) | 配了 `DRIVE` 绑定, `CFD_ORIGIN`, `CFD_TOKEN` 才开 | 关, 只在 CF: Drive 经同账号 Service Binding 接入 |
| CF 额度面板与提醒 | 配了 `CF_API_TOKEN`, `CF_ACCOUNT_ID` 才开 | 关, 只在 CF: 自托管不占 CF 额度 |
| SQL 行读写计量 | 开: 按入口记 Hub 的 SQLite 行读写 | 开: 照样记, 自托管不计费, 只作参考 |
| 附件存储 | R2 桶 `FILES` | 开: 存在数据目录 (workerd 本地模拟) |
| 工作流库 | D1 库 `WORKFLOW_DB` | 开: 存在数据目录 |
| 代码评审库 | D1 库 `REVIEW_DB` (部署建不了时不绑, 插件不开新轮) | 开: 存在数据目录 |
| 邮件索引与插件数据库 | D1 库 `TEMP_MAIL_DB` | 开: 存在数据目录 |
| 部署版本 | 绑了版本元数据时, 换部署后稳定结果缓存作废重查一次 | 关: workerd 没有版本元数据, 缓存不分部署 |

邮件只在 CF 上能直接收。自托管要收信, 可以:

- 用 HX-Email 的 Webhook, 或任何能发 HTTP 的收信程序调 `POST /api/v1/mail` (要 `events:write` 令牌), 见 [mail.md](../features/mail.md)。
- 另开一个 CF 账号只放邮件路由与一个转发 Worker, 把信转成上面的 `POST /api/v1/mail` (还没做, 另开 issue 跟进)。

推送 (小米, WxPusher, Web Push), 翻译, GitHub 与 bgm 插件只依赖外部 HTTP, 两种目标一样, 按 `.env` 配。

## workerd 的实验开关

运行阶段以 `--experimental` 启动 (见 `Dockerfile` 的 `CMD`): 读 wrangler 格式的配置, 本地模拟 D1 与 R2 目前都算实验功能, 不加就起不来。不做多机集群, 一个容器一份数据; workerd 升级时如果某个开关改名, 以 [workerd 自托管文档](https://workerd.dev/docs/cloudflare-compat/) 为准调整 `Dockerfile`。

`cf` 目标不受这些影响: CF 上的部署, 额度与行为都不变。
