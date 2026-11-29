# #176 插件体系 v1 补齐

## 目标
兑现 #99 定稿里只有类型没有运行时的部分: 服务端插件有注册接口, 内核不点名具体插件; 每个扩展点都有真实宿主; 服务表与事件总线有调用方; 清单在运行时强制; 插件开发有统一的指南 (skill)。

## 范围
- 服务端插件 SDK: `defineServerPlugin` + `PluginHost` (路由门控 owner / account / none, 懒创建, 定时, webhook, 服务, 事件, pipeline, 推送通道, 生命周期, 清除); todo, github, gh, hxoa 迁过去, 接口与行为不变。
- 运行时约束: `net:` 出网, listens / emits 在分发时按白名单快照判, pipeline 只收 writes 声明的字段, requires 在启用时检查且不连带开关。
- 扩展点宿主: `message.beforeSend` / `push.route` / `core.push.transport` 接进流水线; settings (服务端存储与接口); commands (run 三选一); widgets (panel 落成插件空间); core.theme.base 与 core.chat.renderer 在 Web 与安卓都接上。
- 性能: 主人 id 缓存, 冲突检查结果缓存, 热路径 0 次 SQL。
- 插件开发 skill `.agents/skills/hx-aioa-plugin`, 文档同步。

## 不做
- L2b (Dynamic Workers) 运行时加载, 仍按定稿不进 v1。
- 插件界面进总览 (只进插件空间)。
- 待办提醒 (`core.todos` / `core.remind`) 的存储搬家, 留在内核, 后续再拆。

## 验收
- typecheck, server/cli 测试, `BASE=origin/main npm run check:plugins`, web build, 安卓 assembleDebug。
- 契约测试覆盖全部扩展点, 宿主运行时契约, 60 个插件的规模与性能测试。
- 两轮盲审: 设计方向 (work/blind-review-design) 与实现。
