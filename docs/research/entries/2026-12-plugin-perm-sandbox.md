# 插件权限与沙箱隔离: 可选权限与单项撤销, 故障熔断, 资源隔离, 版本回滚

来源
- [chrome.permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions) Chrome 扩展文档 (`optional_permissions`, 在用户手势里 `permissions.request()`, `permissions.remove()`, `onAdded` / `onRemoved` 事件, 下称 CP)
- [Extension Marketplace](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace) VS Code 文档 (Install Another Version 选历史版本, 按工作区禁用, Extension Bisect 二分定位问题扩展, VSIX 安装默认关自动更新, 下称 VS)
- [Dynamic Workers](https://developers.cloudflare.com/dynamic-workers/) 与 [Custom resource limits](https://developers.cloudflare.com/dynamic-workers/usage/limits/), [Pricing](https://developers.cloudflare.com/dynamic-workers/pricing/) Cloudflare 文档 (运行时起隔离的 Worker, 自定 bindings 与出网, 每次调用 `cpuMs` / `subRequests` 上限, 超限立即抛异常; 只在 Workers 付费计划可用, 下称 DW)

本批没有视频来源。

AIOA 已有的 (读 `origin/main` 2026-12-30, 不重复): 清单 v2 声明权限 `data:own`, `data:read:<插件>.<集合>` (读别人公开集合需用户授权), `push:send`, `net:<域名>`, `ui.webview`, `core.replace`, 后三项高危单独确认 (`docs/design/plugin-arch.md` 第 6 节); 管理员放行 / 撤销, 撤销前查白名单冲突 (`server/src/plugins/api-allow.ts`), 内核可撤销注册, 卸载 = 按插件撤销全部; 始终信任自动放行 + 提权检测 `trustEscalations` (新权限, 新出网主机, 新服务端代码, tenancy 变化等算提权, #202); 白名单请求预算 `PLUGIN_DAILY_BUDGET = 50_000` (#1189); 安装期间被撤销会撤回已写部分并 409。`plugin-arch.md` 自己列的 "仍未做": 通用安装锁与事务, `optional` 条件激活, 每插件熔断与 CPU 计量, pdata 每日写入配额。本批只写这些之外或这些里能落地的具体做法。

## 一句话

权限要能用到时再要, 单项能收回且插件收得到通知; 插件出错要计数并能自动停; 隔离先在主 Hub 内做软限, 真沙箱要付费计划; 白名单要留上一版能一键退回。

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| P14 | 可选权限: 清单把非核心权限放 `optional_permissions`, 安装时不要, 用到时在用户的一次点击里 `permissions.request()` 申请; 用户或插件可单项 `permissions.remove()`; 插件监听 `onAdded` / `onRemoved` 做启停与清理; 升级时新增的是可选权限就不必让用户重新同意整包。AIOA: 现在权限在管理员放行时整包生效, 账号只能整插件启用或停用, 没有单项收回, 插件也没有 "某权限被收回" 的事件。做法: 清单 v2 加 `optional` 权限列表 (正好补 `plugin-arch.md` 的 "`optional` 条件激活"); 内核在插件发起时弹统一的申请卡 (只在用户操作触发, 不在后台弹), 授权按账号落一行可撤; 撤销发内核事件 `core.perm.removed`; `trustEscalations` 把 "新增可选权限" 记为不提权, 用到时再问。适用边界: `ui.webview` `core.replace` 这类高危仍走管理员单独确认, 不能下放成用户点一下; 服务端无人值守的插件 (cron) 没有用户手势, 只能用必需权限。 | CP "Step 2: Declare optional permissions", "Step 3: Request optional permissions", `permissions.remove`, `onRemoved` | 待落 → #1171 |
| O23 | 插件出错要计数并能自动停, 不只打日志。AIOA: `server/src/plugins/kernel.ts` 的 `dispatch` 对每个监听者 `try { l.fn(...) } catch { console.error }`, 错了继续下一个, 不计数也不停; `Listener` 类型是同步 `void`, 实现若写成 async, 它的 reject 不会被这一层接住。做法: 内核按插件记 "最近 N 分钟出错次数与耗时" (内存计数, 不落库不加请求), 超阈值把该插件的监听与服务标记为暂停, 推一条 `plugin_update` 让管理员看到 "已因连续出错暂停", 手动恢复或下次部署后清零; dispatch 对返回 Promise 的监听者挂 `.catch` 计入同一计数。这就是 `plugin-arch.md` 里 "每插件熔断" 的最小版, 先不做 CPU 计量。适用边界: 计数只在 Hub 存活期间有效 (DO 休眠后清零), 够防一次部署后的突发故障, 不当长期健康度; 阈值先按观察定, 不凭推算。 | DW "Custom resource limits" (超限立即抛异常的做法) ; VS "Extension Bisect" (先定位是哪个扩展出的问题) | 待落 → #1171 |
| D44 | 资源隔离分两档: 真沙箱用 Dynamic Workers, 每个插件一个隔离 Worker, 由宿主决定它拿到哪些 bindings, 能否出网, 每次调用 `cpuMs` 与 `subRequests` 上限 (超限立即抛异常), 可配 DO Facets 给它独立 SQLite; 但它只在 Workers 付费计划可用, 每天每个不同的 Worker ID + 代码算一个计费单位, 请求与 CPU 计入 Workers 账单。AIOA 现在服务端插件代码跑在主 Hub DO 里, 和内核同一个隔离体, 一个插件的死循环或大内存会拖住整个 Hub。做法: 免费计划下先做软隔离: 插件只拿内核给的 `ctx` 能力 (不拿 env 原始 binding), 出网统一经 `net:<域名>` 白名单代理, 单次事件处理记耗时并计入 O23 的熔断; 把 "迁 Dynamic Workers" 写成 #1405 的一个选项并附成本, 等真有第三方服务端插件再评估。适用边界: CF 额度是第一优先 (≤ 日额度 10%), 每次插件调用多一跳 Worker 请求就要算进预算; 只有清单 `"server": true` 的插件涉及这条, 纯客户端插件不受影响。 | DW 概览 "Features", "Custom resource limits", "Pricing" | 待落 → #1171, #1405 |
| D45 | 版本回滚: 用户能选装历史版本 (VS Code 的 Install Another Version), 手动装的版本默认关自动更新以免被立刻顶回; 有问题时按工作区禁用或用二分法找出是哪个扩展。AIOA: 白名单一行 `AllowRow = { meta, manifest, prompt, readme? }` 只存当前版本清单, 放行新版就覆盖, 没有 "退回上一版"; 始终信任开着时新版自动放行, 出问题只能整插件撤销。做法: 放行新版时把旧的 `AllowRow` 存一份到 "上一版" (只留 1 份, 不涨存储); 管理员页给 "退回上一版", 退回即对该插件关掉始终信任并在信任日志 (`PluginTrustLog`) 记一行原因, 免得下一轮自动放行又顶回去; 退回走与放行相同的 `allow-apply` 检查 (冲突, 预算)。适用边界: 退回只换清单与服务端注册, 插件 pdata 的集合若新版做过迁移, 旧版读新数据可能不兼容, 有集合迁移的版本要在清单标明 "不可回退"; 服务端插件代码随部署打包的 (shipped) 退不了代码, 只能退清单声明。 | VS "Install Another Version", "Disable an extension", VSIX 安装关自动更新的 Note, "Extension Bisect" | 待落 → #1171 |

## 用法

- 改权限模型与申请界面前读 P14; 动内核 dispatch 或做熔断前读 O23; 讨论服务端插件迁出主 Hub 前读 D44 与第 6 批 CF 额度条目; 改放行与信任流程前读 D45。
