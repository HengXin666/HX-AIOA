# #185 证据

- `agent-page.png`: 统一的 Agent 设置页 (1500 宽, 暗色, 接口打桩): 指令待更新说明, 基本, 运行 (触发方式, 上次运行, 接下来 3 次), 数据 (发言数, 回复率, 回复用时, 待处理, 近 14 天柱状图)。
- playwright 两种宽度 (1500, 1100) 各 12 项点击检查全部通过, 含: 头像菜单 Agent 设置, 资料卡 Agent 设置, 群资料 Agent 行 → 设置页。
- `npx tsc --noEmit -p client/web` 通过, `npm run build -w client/web` 通过。
