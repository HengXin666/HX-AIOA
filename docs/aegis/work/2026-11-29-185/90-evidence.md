# #185 证据

- `agent-page.png`: 统一的 Agent 设置页 (1500 宽, 暗色, 接口打桩): 指令待更新说明, 基本, 运行 (触发方式, 上次运行, 接下来 3 次), 数据 (发言数, 回复率, 回复用时, 待处理, 近 14 天柱状图)。
- playwright 两种宽度 (1500, 1100) 各 12 项点击检查全部通过, 含: 头像菜单 Agent 设置, 资料卡 Agent 设置, 群资料 Agent 行 → 设置页。
- `npx tsc --noEmit -p client/web` 通过, `npm run build -w client/web` 通过。

## 补充: 触发推算 (cron 与间隔)
- 设置页的运行段改用协议里的 `triggerView` (与安卓 Trigger.kt 同一算法): 按 Agent 上报的时区推算下次触发与今天还剩几次, 列出今明两天的触发点, 过了预计时刻 + min(间隔, 30 分钟) 还没运行标 "未按时运行" 并写出应在何时; cron 与 every / 每 N 分钟 都支持。
- 群资料的 Agent 行加 "下次 HH:MM", 迟到时前面标红。
- `agent-page-cron.png`: cron "0 9,13,18,21 * * *" (Asia/Shanghai), 上次运行 1 天前, 显示未按时运行与应在时刻。
