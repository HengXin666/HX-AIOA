# ev-store: 群消息存储服务 (#1649)

有 VPS 的部署把群消息 (`ev` 表) 存在这里, 不进 Cloudflare 的 DO SQLite; 服务端切点 `store.ev.*` 上的切面把读写转过来 (第 3 步 `hengxin666.ev-vps`), VPS 不通时落回 CF, 恢复后回灌。纯 CF 部署不用起它。

- 本体就是服务端的 `EventStore` (`server/src/store.ts`) 跑在 Node 内置 `node:sqlite` 上, 每个切点的答法与 Hub 的 `core:` 共用 `server/src/store-ev-core.ts` 的 `EV_CORE` 表; 每个 Hub 实例 (主 Hub 与子号 Hub) 一个库文件。
- 报文类型与路径在 `server/src/ev-vps/wire.ts`。
- `POST /v1/call` 体 `{ hub, calls: [{ point, in, min? }] }`: 按先后跑一串 `store.ev.*` 切点, 回 `{ results: [{ out, stat? } | { err }] }`; `min` 是 Hub 见过的最大号, 写之前新号抬到它之后; `stat` 是议题汇总要在 Hub 照做的操作。
- `POST /v1/fill` 体 `{ hub, rows }`: 回灌降级期落在 CF 的整行 (`server/src/store-fill.ts` 的列), 按原 seq 与 rev 插, 同 id 已有更新版的跳过, 幂等; 回 `{ filled, seq }`。
- `GET /healthz`: 不要令牌, 回 `{ ok }`。其余都要 `Authorization: Bearer $EV_STORE_TOKEN` (至少 32 字符)。

## 起法

```bash
docker build -f services/ev-store/Dockerfile -t hx-aioa-ev-store .
docker run -d --name ev-store --restart unless-stopped -e EV_STORE_TOKEN=... -v ev-store-data:/data -p 127.0.0.1:8787:8787 hx-aioa-ev-store
```

环境变量: `EV_STORE_TOKEN` (必填), `EV_STORE_DIR` (库目录, 镜像里是 `/data`), `EV_STORE_PORT` (默认 8787), `EV_STORE_HOST` (默认 0.0.0.0)。对外经 cloudflared 把一个子域名指到 `http://127.0.0.1:8787`。本机调试: `EV_STORE_TOKEN=... node --import tsx services/ev-store/src/main.ts`。

单测 `server/test/ev-store-service.test.ts` (随 `pnpm test` 跑): 同一串 `store.ev.*` 经 HTTP 与直调 `EventStore` 结果一致, 取号下界, 分库, 汇总副作用, 回灌, 令牌。
