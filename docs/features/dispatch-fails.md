# 派活没接成 (#1294)

主人原话 (群议题 #17350): "活没接成的时候落一个原因分类——策略拒接、工作区没开、没额度、超时没回应，四类分开记；人员池和总览页面上按分类给计数和名单，带最后一次原话的链接；拒接过的人直接标出来，后面别再找他。"

## 四类怎么分

回合落定出错 (`server/src/ctx/receipt.ts` 的 `turnSettled`, 五条落定路径都走它) 时经切点 `dispatch.fail.classify` 分类, core 是协议 `protocol/src/v1/dispatch-fail.ts` 的 `dispatchFailOf`:

| 类 | 怎么认 | 原话 |
| --- | --- | --- |
| 策略拒接 `policy_refused` | 完成回合的回复是明确拒接的短回复 (`refusalOf`, #1266), 回合改记失败 | 它的回复, 链到回合卡 |
| 工作区没开 `no_workspace` | 短回复提工作区 / workspace 且带否定或 "要先" 的口气 (`declineOf`), 回合同样改记失败 | 它的回复, 链到回合卡 |
| 没额度 `no_quota` | 失败原因像额度用完 (`quotaErrorLike`: 402, usage limit, 额度) | 网关给的原因, 链到派活那条 @ |
| 超时没回应 `timeout` | 原因是 @ 后没开工 / 开工后没动静 / 31 分钟没回调三句之一 | 同上 |

网络不通, 发送失败, 令牌失效等不计。拒接类 (前两类) 是 "已拒接 · 不再派": 选人闸门 `agentGate` 直接 409, `?pick=1` 的 `pickTier` 不收, 与令牌是否过期无关; 没额度与超时仍按 #1158 / #1266 原来的规则 (最近一回合) 处理。

## 存哪, 花多少

- 表 `ctx_fail (uid, gateway, agent, kind, body)`, 主键前三列加类别: 一个颁发人名下一个 Agent 一类一行, `body` 是 `DispatchFailRow` (次数, 最后一次的时间, 原话, 群, seq, 议题, 账号 id)。
- 一次出错的落定写 1 行 (upsert, 次数在同一条语句里加一); 读按 `uid` 走主键前缀, 行数 = 出过事的人 x 类数。
- 不另起定时器; 页面打开, 回到前台, 点刷新各读一次。

## 在哪看

- 总览: "派活没接成" 一块 (`client/web/src/ui/cloudagent/DispatchFails.tsx` 的 `DispatchFailsBlock`), 四个筛选标签带次数, 一人一类一行, 点行跳到原话那条消息 (议题里的进议题)。
- 云 Agent 页 (人员池): 顶栏 "派活没接成" 打开同一份名单; 账号列表里拒接过的账号名后标 "拒接", 次行写 "已拒接 · 不再派 · <类>"。
- `hxaioa ctx pool` (0.9.42 起): 次行四类次数, 末尾 "拒接过 (不再派)" 一段写原话; 数据来自 `GET /api/v1/ctx/agents?pick=1` 的 `fails` 与行上的 `refused`。
- 接口: `GET /api/v1/dispatch/fails` → `DispatchFails { rows, counts, now }`, 主人看自己派出的, 只给看得到的群。

## 切点

- `dispatch.fail.classify` (服务端): 入参 `{ grant, room, seq, reason, decline?, said }`, 结果 `{ kind?, said }`; 给空 `kind` 不记。
- `ui.overview.dispatch-fails` / `ui.cloudagent.dispatch-fails` (Web): 两处名单的外层 `data-point`, 插件按 id 包住或换掉。

## 不做

- 撤销 "已拒接" 的入口 (接入方式改对后重新可派), 另开 issue。
- 安卓端, 另开跟进。

- 可比 (#1736): `counts` 改成近 3 天看得到的群里四类次数, 与调度统计同一份转发行; 每人一行的 `count` 仍是累计; 见 [quant-compare.md](quant-compare.md)。
