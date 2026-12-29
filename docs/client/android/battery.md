# 安卓后台耗电: 测量方法与改动记录 (#8)

目标: 同等使用条件下连续两天后台耗电 ≤2%, 推送延迟仍 ≤3 秒, 连接日志无异常断线。

先测量再改。每项改动都要有前后对比数据, 填进文末的表格。

## 1. 代码层面的改动 (本轮)

| 耗电点 | 改之前 | 改之后 |
| --- | --- | --- |
| 心跳 | OkHttp 协议 ping 每 60 秒 + 看门狗文本 ping 每 5 分钟, 两套心跳并存 | `:link` 关掉 OkHttp ping, 只由看门狗闹钟发文本 `ping` (服务端 `setWebSocketAutoResponse` 自动回 `pong`, 不唤醒 DO); 最近有流量就不发探测 |
| 看门狗间隔 | 固定 5 分钟闹钟 | 曾按 NAT 自适应 4-14 分钟; #149 起改回固定 5 分钟 (`WATCHDOG_INTERVAL_MS`), 见下方 "CF 边缘 100 秒回收" |
| 醒着时保活 (#149) | 无, 两次闹钟之间连接空着 | `:link` 空闲 80 秒发一次文本 `ping` (`LINK_KEEPALIVE_MS`), Handler 计时, 深睡时停走, 不新增唤醒; 空闲已超过 100 秒的不发也不重连, 交给看门狗 |
| 补拉提醒 (#149) | 重连补拉 (seq <= welcome.head) 的事件只入库不提醒 | 不是首次同步, 不是 resync, 6 小时内的照常提醒, 每次重连最多 20 条 |
| 唤醒锁 | 每次闹钟固定持有 10 秒 | 收到 `pong` 或判定有流量立即释放 (通常几百毫秒); 只有离线需要重连时才持有到超时 |
| 额外触发 | 无 | 亮屏 (`ACTION_SCREEN_ON`, 较久没流量才探测) 与网络变化 (`NetworkCallback`) 时检查, 这些时刻 CPU 本来就醒着 |
| 代理内核 mihomo | 只要配了订阅就常驻 | "消息长连接也走代理" 开着时常驻 (长连接需要它); 关着时按需启动 (检查更新失败重试, 下载安装包, 打开设置页), 空闲 5 分钟且没有活动连接就停掉 |
| 节点测速 | 每小时测全部节点 | 不再定时: 内核启动时测一次, 长连接断开时 (10 秒防抖) 测, 内核持续运行超过 6 小时后的下一次按需使用时再测; 只测当前节点, 不通才逐个换 (#258) |
| 更新检查与订阅刷新 | 更新每 6 小时一个 Handler 定时器, 订阅每小时检查是否过期 | 合并为一次 "维护": 不设闹钟, 搭看门狗闹钟, 亮屏, 网络变化这些已有的唤醒, 距上次超过 6 小时才跑; 订阅超过 24 小时才下载, 内核没在跑时只下文件不拉起内核 |
| 日志 | 每写一行都读全文件判断是否裁剪 | 按文件大小判断, 平时只追加 |
| 计数 | 无 | `LinkStats`: 建连, 断线, 闹钟唤醒, 亮屏检查, 网络变化, 心跳探测, 有流量免探测, 探测判死, 维护, 内核启动 / 停止, 节点测速; 搭唤醒落盘, 在 设置 → 调试模式 第一行查看 |

| presence 空推 (2026-11-25) | 服务端把 "谁在监听 / 输入" 帧推给所有客户端连接, 含 `:link`; 一个每 20 秒拉取的 Agent 约每 40 秒续期一次, 后台连接全天被唤醒, `:link` 收到后直接丢弃 | 设备 id 以 `android-link-` 开头的连接不推 presence, 连上时也不补发 (服务端改动, 旧版 App 同样生效) |
| 界面连接 | 切到后台立即断开, 每次打开 App 重新建连并显示 "连接中" | 切走后保留 90 秒 (`UI_LINGER_MS`), 短时间切回不重连; 保留期间收到的消息只入库, 不算已读 |
| 前后台共用一条连接 (#1301) | 界面进程自己再建一条连接, 打开 App 先显示离线, 同一台手机两条连接, 建连次数翻倍 | 界面绑定 `:link` 的 `LinkService` (Messenger), 走它那一条连接: 绑上立刻拿到在线状态与最近粘性帧, 回到前台对连接探活一次; 收到的消息由 `:link` 入库确认, 界面不再重复 ack; 界面走了 `:link` 替它停指标订阅, 终端只发 `term_detach` 保留会话, 回来 `term_attach` 接回; 绑不上才退回自连。打开 2 秒内不显示离线条, 电池未加白名单时离线条给 "后台设置" 入口 |
| 空闲回收后测速 | 每次断开 (含空闲 100 秒被边缘回收) 都触发一次节点测速, 深睡时每次闹钟唤醒多一次经代理的请求 | 空闲回收不测速, 只有真断线才测 (任何档位); `LinkStats` 记 "空闲回收免测速" |
| 省电模式 (`link.power.policy`) | 不看系统省电, 深睡, 充电, 一律同一套保活 | 设置 → 系统权限 → 后台保活 → 省电模式 (自动 默认 / 总是 / 关); `:link` 按手机状态分四档 (下表), 系统省电模式, 深睡, 插拔电源变化时重算, 只在看门狗间隔变了才重排闹钟; `LinkStats` 记 "省电档位切换", `dumpsys activity service com.hengxin.aioa/.link.LinkService` 第一段打印当前档位 |
| 调试模式 | 只有计数摘要与日志 | 设置 → 调试模式: 今天后台 / 界面连接的尝试与连上次数 (后台连接再分 App 是否打开), 近 24 小时整机亮屏 / 熄屏每小时掉电 (`BatteryLog`, 搭已有唤醒采样), 后台收帧与其中用不到的帧计数; 开 "详细记录" 后每帧记一行 |

省电档位 (`link/LinkPower.kt`, 纯函数, 单测 `LinkPowerTest`): 充电优先; 模式 关 一律正常; 模式 总是 或系统省电模式开着是省电; 熄屏且系统进入深睡 (`isDeviceIdleMode`) 是深睡; 其余正常。

| 档位 | 看门狗 | 醒着时 80 秒保活 | 空闲回收后 | 真断线测速 | 维护 | 后台退避上限 |
| --- | --- | --- | --- | --- | --- | --- |
| 充电 / 正常 | 5 分钟 | 发 | 立即重建 | 测 | 搭任何唤醒 | 120 秒 |
| 深睡 | 5 分钟 (有兜底通道时 10 分钟) | 不发 | 等看门狗 / 亮屏 / 网络回调 | 测 | 只在亮屏时 | 300 秒 |
| 省电 | 10 分钟 (有兜底通道时 15 分钟) | 不发 | 等看门狗 / 亮屏 / 网络回调 | 不测 | 只在亮屏时 | 300 秒 |

- 界面绑着 `:link` 时那条连接是界面在用的, 任何档位都照发醒着的保活。
- 看门狗间隔就是连接断着时推送的最大延迟, 所以 "有兜底通道" 只认落到这台手机 AIOA 的通道 (切点 `link.power.fallback`, core 是 `LinkPower.fallbackReady` 查 `FallbackChannel` 表, 入参是服务端确认送得到本机的通道集, `LinkPowerSense` 的 `fallback`): 小米推送按协议算 (regId 由本机上报, 系统通道送进本 App), 但项目没有小米推送 SDK, 也不打算接, 安卓 App 永远不会有它; WxPusher 不算 (进微信, 不唤醒 `:link`, 服务端也不知道微信在哪台设备); Web Push 不算 (安卓 App 没有订阅)。所以安卓 App 里没有任何兜底通道落地: 入参恒为空集, `fallbackReady` 恒为否, 深睡看门狗保持 5 分钟, 只有省电档 (用户选 总是 或开了系统省电) 拉到 10 分钟; `dumpsys` 第一段的 `兜底=` 显示当前通道集 (今天总是 无)。切点 `link.power.fallback` 只是以后真有能落到这台手机的通道时唯一的计入处, 今天没有这样的通道, 也没有接入计划。
- 手机正常用着 (亮屏或熄屏没进深睡, 没开系统省电) 时自动档与改之前完全一样。

相关常量都在 `client/android/app/src/main/java/com/hengxin/aioa/Constants.kt` (`EDGE_IDLE_MS`, `LINK_KEEPALIVE_MS`, `WATCHDOG_INTERVAL_MS`, `WATCHDOG_WAKE_MS`, `RECONNECT_*`, `PROXY_IDLE_STOP_MS`, `PROXY_OPTIMIZE_MAX_AGE_MS`, `UPDATE_INTERVAL_MS`, 省电档的 `WATCHDOG_IDLE_FALLBACK_MS` `WATCHDOG_SAVER_MS` `WATCHDOG_SAVER_FALLBACK_MS` `RECONNECT_SAVE_MAX_MS`), 决策逻辑在 `link/LinkPolicy.kt` 与 `link/LinkPower.kt`。

CF 边缘 100 秒回收 (#149): CF 对 WebSocket 约 100 秒双向无数据就关掉 TCP (不带关闭帧, 客户端读到 EOFException)。原先 4-14 分钟的自适应心跳按 NAT 估, 远超 100 秒, debug 群 36.6 小时记到 196 次后台 EOF, 每次闹钟唤醒都读到。深睡时闹钟最短间隔是分钟级 (系统配额加厂商对齐), 100 秒内的心跳做不到, 所以深睡时每次闹钟重连一次并补拉提醒, 最大延迟约等于闹钟间隔; 醒着时靠 80 秒保活不断。空闲超过 100 秒后读到的关闭记为 "空闲回收" (`LinkStats` 单独计数), 不进失败转发。

## 2. 测量步骤

以下命令在电脑上执行, 手机用 USB 连接并打开 USB 调试。包名 `com.hengxin.aioa`。

### 2.1 准备

```bash
# 充满电后拔掉 USB 供电影响: 先清空统计, 再断开 USB 用 Wi-Fi 调试, 或者测完再插回来导出
adb shell dumpsys batterystats --reset
adb shell dumpsys batterystats --enable full-wake-history

# 记下当前 App 内计数 (设置 → 调试模式 第一行), 作为起点
```

测量期间手机正常使用但不打开 HX-AIOA, 保持网络环境一致 (同一个 Wi-Fi 或同一张卡), 每次至少 24 小时, 目标两天。

用服务端定时发消息模拟真实推送, 并记录每条的送达延迟:

```bash
node tools/bench.mjs   # 用法见脚本头部, 结果里的 p50 / p95 / max 填进表格
```

### 2.2 导出与拆分

```bash
# 只看本应用 (uid) 的耗电拆分: CPU 时间, 唤醒锁, 闹钟, 网络, 移动网络活跃时间
adb shell dumpsys batterystats --charged com.hengxin.aioa > aioa-stats.txt

# 唤醒闹钟次数, 按 Intent 拆分 (看门狗是 com.hengxin.aioa.WATCHDOG)
adb shell dumpsys alarm | grep -A3 "com.hengxin.aioa"

# 唤醒锁明细 (aioa:watchdog, aioa:maintenance 两个标签)
grep -E "Wake lock|aioa:" aioa-stats.txt

# 进程内存 (:link 进程应该很小)
adb shell dumpsys meminfo com.hengxin.aioa:link | head -30
adb shell ps -A -o PID,RSS,NAME | grep -E "aioa|mihomo"

# 代理内核子进程是否在跑 (按需模式下大多数时间应该不在)
adb shell "ps -A | grep libmihomo"
```

`aioa-stats.txt` 里重点看:

- `Estimated power use` 中本应用 uid 那一行 (mAh)。
- `Wake lock aioa:watchdog` / `aioa:maintenance`: 次数与总时长。
- `Wakeup alarm *walarm*:com.hengxin.aioa.WATCHDOG`: 闹钟唤醒次数。
- `Mobile network` / `Wi-Fi network`: 收发字节与包数; `Mobile radio active`: 射频活跃时间。
- `Foreground service` 时长与 `Total cpu time` (`u=` 用户态, `s=` 内核态)。

### 2.3 Battery Historian (可视化时间线)

```bash
adb bugreport bugreport.zip

# 用 Docker 跑 Battery Historian, 浏览器打开 http://localhost:9999 上传 bugreport.zip
docker run -p 9999:9999 gcr.io/android-battery-historian/stable:3.1 --port 9999
```

在 App Selection 里选 `com.hengxin.aioa`, 对照时间线看: 每次唤醒是闹钟 (`WATCHDOG`) 还是网络包, 唤醒锁持有多久, 射频活跃段是否与心跳对齐, `libmihomo.so` 子进程的 CPU 占用出现在哪些时段。

### 2.4 归类

| 类别 | 从哪里看 |
| --- | --- |
| 长连接 | 心跳探测次数 (App 计数), `aioa:watchdog` 唤醒锁, `WATCHDOG` 闹钟次数, 网络包数 |
| 代理内核 | `libmihomo.so` 进程 CPU 时间, App 计数里的内核启动 / 停止与节点测速次数 |
| 定时任务 | `aioa:maintenance` 唤醒锁次数与时长, App 计数里的维护次数 |

## 3. 前后对比表

每次测量填一行, 改动前的基线也要测。

| 日期 | 版本 | 网络 | 时长 (h) | 系统耗电占比 | 本应用 mAh | 闹钟唤醒 | watchdog 唤醒锁 (次 / 总时长) | maintenance 唤醒锁 | 射频活跃 (min) | CPU 时间 (s) | 内核运行时长 | 心跳间隔学到 (min) | 推送延迟 p50 / p95 / max (ms) | 异常断线 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | 改动前基线 | | | 约 5% | | | | | | | | 5 (固定) | | | |
| | 本轮改动 | | | | | | | | | | | | | | |
| | 省电模式 (自动) | | | | | | | | | | | | | | 待主人 24 小时实测 |

App 内计数 (设置 → 调试模式第一行) 在测量开始与结束各记一次, 两次之差填进下表, 用来和 batterystats 互相印证。

| 版本 | 建连 | 断线 | 闹钟唤醒 | 亮屏检查 | 网络变化 | 心跳探测 | 有流量免探测 | 探测判死 | 维护 | 内核启动 | 内核停止 | 节点测速 | 空闲回收 | 省电档位切换 | 空闲回收免测速 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | | | | | | | | | |

## 4. 还没做的

- 深睡时的秒级推送: 受 CF 100 秒回收与闹钟配额所限, 长连接做不到; 项目没有小米推送 SDK (也不接), 安卓 App 没有能落到本机的系统推送通道, 所以深睡看门狗保持 5 分钟, 最大延迟就是这一档。以后真有落到这台手机的通道, 只在切点 `link.power.fallback` 计入。

## 调试模式的监听 (#111)

"我 → 调试模式" 里每项单独开关, 默认都关:

- 记录收帧: 后台连接每收到一帧记一行 (`link_log.txt`)。
- 记录请求: 每个 HTTP 请求记方法, 路径, 状态, 耗时 (`http_log.txt`, OkHttp 拦截器, 关着时只多一次文件存在判断)。
- 失败转发到群: 失败的请求 (4xx / 5xx / 网络异常) 和长连接断线 / 失败事件攒进 `debug_outbox`, 只由后台 `:link` 进程搭看门狗闹钟合成一条消息发到指定群 (默认 `debug`), 发送时先把待发文件改名成快照, 发失败留着下次再发。转发自己的请求不记; 外部地址 (如 Telegram, 路径里带令牌) 只记主机名。

电量与连接计数 (`BatteryLog`, `LinkStats`) 不论开关都在记, 只搭已有唤醒, 页面上 "近 24 小时耗电" 按亮屏 / 熄屏分开算每小时掉电, 用来量化长连接的耗电。
