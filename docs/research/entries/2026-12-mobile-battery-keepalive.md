# 移动端电量与后台连接保活: 深睡闹钟配额, 豁免状态, 网络抖动重连, 补拉合帧

来源
- [Optimize for Doze and App Standby](https://developer.android.com/training/monitoring-device-state/doze-standby) Android 开发者文档, 2026-10-22 更新 (Doze 限制, allow-while-idle 闹钟每应用 9 分钟一次, 豁免名单, 下称 AD)
- [Minimize the effect of regular updates](https://developer.android.com/develop/connectivity/minimize-effect-regular-updates) Android 开发者文档, 2026-12-24 更新 (射频唤醒与拖尾耗电, 节流, 批量, 下称 AR)
- [千万长连消息系统](https://www.bilibili.com/opus/919363528131870775) 哔哩哔哩技术, 2024-04-12 (同名视频 [BV1ny411Y7Zp](https://www.bilibili.com/video/BV1ny411Y7Zp); 消息聚合批量下发, 聚合后再压缩, 下称 BL)

视频没有转写, 只读了 B 站技术专栏原文; 文中 "聚合后 QPS 下降约 60%" 是 B 站自己的场景, 不作 AIOA 定量依据。

AIOA 已有的 (读 `origin/main` 2026-12-30, 不重复): 安卓 `:link` 进程单一心跳来源, 关掉 OkHttp ping, 只发文本 `ping` 由服务端自动回 `pong` 不唤醒 DO (`Constants.LINK_PING_INTERVAL_SEC = 0`, `LINK_KEEPALIVE_MS = 80_000`, 按 CF 边缘约 100 秒回收设计, #149); 看门狗 `setAndAllowWhileIdle` 闹钟 5 分钟 (`WATCHDOG_INTERVAL_MS`), 省电档表 `LinkPower` (CHARGING / NORMAL / IDLE / SAVER, 后台退避上限 2 分钟 / 5 分钟); 指数退避加 0-50% 抖动 (`LinkPolicy.Backoff`, #1166); 网络回调立即重连; 唤醒锁收到 `pong` 即放; 补拉提醒上限 (`REPLAY_NOTIFY_MAX = 20`, 6 小时以上不响) 与 ack 只给会响的事件 (`needsAck`, #23111); 服务端兜底推送 1.5 秒等 ack, 窗口内多条合并一次推 (`server/src/pipeline.ts`); 测量步骤与前后对比在 `docs/client/android/battery.md` (#8)。本批只写这些之外的缺口。

## 一句话

深睡里 5 分钟的看门狗实际做不到, 不在豁免名单时深睡唤醒是白醒, 网络来回切会把退避清零, 补拉一条一帧可以合批。

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| O20 | Doze 里 `setAndAllowWhileIdle()` 与 `setExactAndAllowWhileIdle()` 每个应用最多每 9 分钟触发一次。AIOA 的 IDLE 档 (熄屏且系统深睡) 看门狗间隔仍是 `WATCHDOG_INTERVAL_MS` 5 分钟, 系统会把它推到 9 分钟以后; `battery.md` 第 4 节 "深睡看门狗保持 5 分钟, 最大延迟就是这一档" 在深睡里不成立。做法: 文档把深睡最大延迟改写为 "不少于 9 分钟"; `LinkPower` IDLE 行的看门狗直接按 9 分钟排, 免得每次排 5 分钟再被系统改期; 真机用 `adb shell dumpsys deviceidle force-idle` 加 `dumpsys alarm` 量实际触发间隔, 填进 `battery.md` 对比表。适用边界: 文档没写豁免名单内的应用配额是否不同, 以实测为准; 亮屏与轻度 Doze 不受这条影响。 | AD "Adapt your app to Doze" 的 Note | 待落 → #8 |
| O21 | Doze 会暂停网络并忽略唤醒锁, 只有在电池优化豁免名单里的应用能在 Doze 中用网络和持有部分唤醒锁; 前台服务不等于豁免。AIOA 清单里申请了 `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, 但档位输入 `PowerState` 没有 "是否已豁免" 这一项, 代码里也没有调用 `isIgnoringBatteryOptimizations()`; 没被豁免时, 深睡里闹钟醒来去探测或重连必然失败, 白白付一次唤醒。做法: `PowerState` 加 `exempt`; 未豁免且 dozing 时看门狗只记一笔不探测, 等维护窗口, 亮屏或网络回调再连; 设置 → 后台保活页显示当前豁免状态与去设置的入口。适用边界: Google Play 政策对能用 FCM 的即时通讯应用不接受直接申请豁免; AIOA 不经 Play 分发且没有系统推送通道 (`FallbackChannel` 里 `mipush` 永不就绪), 申请本身成立, 但上架 Play 前要重审。 | AD "Doze restrictions", "Support for other use cases", "Acceptable use cases for exemption" | 待落 → #8 |
| O22 | 射频每次开启和保持都有额外耗电, 用户或网络触发的请求要节流, 别短时间内重复做同一件事。AIOA: `LinkSocket` 的 `onAvailable` 每次都 `reconnectNow()`, 而它先 `backoff.reset()` 再取消旧连接重建; 在地铁, 电梯这类 Wi-Fi 与蜂窝来回切的地方, 每次切换都建一次连接 (每次 = 一次 DO 请求 + welcome + 补拉), 退避也被清零, 起不到作用。做法: 网络触发的重连去抖 2-3 秒, 只在默认 `Network` 真的换了才重建; 上一次网络触发的连接没成功就不重置退避; 换网后若旧连接 `idleMs` 很小且仍 open, 先发一次 `ping` 探测而不是直接取消。适用边界: 真的换了网络 (旧路径已死) 仍要立刻重建, 去抖只压连续抖动; 代理路径变化 (`restart()`) 不受影响。 | AR "Throttle user requests", 开头一段 (射频开启与保持耗电) | 待落 → #8 |
| D43 | 下行消息多时按规则聚合成批再推, 降低分发与接入层调用次数; 聚合后单条变大, 再压缩。AR 也建议把请求排队一起处理, 只付一次开射频的代价。AIOA: 重连后补拉在 `server/src/hub.ts` 里是 `for (const ev of evs) sendFrame(server, { t: "ev", ev })`, 最多 `HISTORY_MAX_LIMIT` 条一条一帧; 深睡醒来补拉时客户端要逐帧解析和落库, 唤醒锁拖得更久。做法: 协议加批量帧 (例如 `{ t: "evs", evs: [...] }`, 每批固定上限), 只对声明支持的客户端发, 旧客户端照旧逐条; 安卓端一批一个事务落库后再放唤醒锁; 压缩先核 CF Workers WebSocket 是否支持 permessage-deflate 再定, 不支持就不做。适用边界: 只改补拉与突发多条的场景, 实时单条照旧立即推; 下行帧不计 DO 请求 (第 6 批 O12), 这条省的是手机端唤醒与处理时长, 不是 CF 额度。 | BL "消息聚合", "压缩算法"; AR "Batch network requests" | 待落 → #8, #528 |

## 用法

- 做省电实测与改档位 (#8) 前读 O20, O21, O22; 改补拉协议 (#8, 安卓接入协议 #528) 前读 D43 与第 6 批 O12。
- 动看门狗间隔前先用 `dumpsys alarm` 量, 不凭推算改常量。
