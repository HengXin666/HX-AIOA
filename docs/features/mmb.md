# 慢慢买比价看板 (hengxin666.mmb)

插件清单在 `plugins/hengxin666.mmb/`, 协议在 `protocol/src/v1/plugin-mmb.ts`, 服务端在 `server/src/mmb/`。采集器不在本仓库, 由主人部署在自己的服务器上。

## 数据

全部存在调用者账号自己的插件数据 (pdata) 里, 账号之间互不可见。

| 集合 | 行 | 谁写 | 内容 |
|---|---|---|---|
| `watch` | 每个监控项一行 | 客户端 | 名称, 搜索词, 分类, 价格区间, 必含 / 排除词, 目标价, 开关 |
| `snap` | 与 `watch` 同 id | 服务端 | 本次报价 (最多 5 条), 最低价, 上一次最低, 见过的最低, 走势 `hist` |
| `run` | 一行, id `now` | 服务端 | 本轮进度: 状态, 第 i / n 项, 当前项, 开始时间, 下一轮时间 |

客户端按 pdata 增量同步 (`pdata_sync`) 实时刷新; 工作台组件类型 `price_watch`。

## 采集器接口

鉴权: 主人建的接入 key, 带 `events:write`; 子号或别人的 key 返回 403。

- `GET /api/v1/mmb/jobs` → `{ jobs: [{ uid, id, watch }] }`: 所有启用了插件的账号里打开的监控项。
- `POST /api/v1/mmb/report` `{ uid, run?, item?: { id, state, offers, err? } }`: 回写进度与刚跑完的一项; 走势与最低价由服务端累积。跌破目标价, 或比上一次最低跌 3% 以上时, 给主人的插件群发提醒。
- `POST /api/v1/mmb/seed` `{ items: [{ id, watch }] }`: 给主人导入清单, 已有同 id 的跳过。
