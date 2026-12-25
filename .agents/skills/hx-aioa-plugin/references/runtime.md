# 运行时: 白名单, 启停, 服务依赖, 事件总线

真源: `server/src/plugins/kernel.ts` (`PluginKernel`), `server/src/plugins/api-allow.ts` (放行, 启用, 停用, 改选, 贡献接口), `server/src/plugins/notify.ts` (`plugin_update` 推送), `server/src/plugins/sdk/host.ts`。接口全表见 `docs/api/plugins.md`。

## 三层状态

1. 白名单 (全局): 管理员放行, 每个插件只有一个版本, 放行时存清单与提示词快照; 放行前把新清单放进当前白名单整体跑 `checkPlugins`, 有冲突 409 `plugin_conflict`。带服务端代码但这次部署里没有的 409 `plugin_needs_deploy`。
2. 账号启用: 内存 `Map<账号, Set<插件>>`, Hub 唤醒时读一次库; 判断 0 次查库。
3. 数据: pdata 按 (账号, 插件) 隔离; 服务端插件的自有表也按账号分开 (#200 起所有插件按账号独享, 没有部署级数据)。

## 启用与停用

- `PUT /api/v1/plugins/{id}/enabled`: 要已放行且本账号能用; 所有插件 (含服务端与私有源插件) 每个账号自己启用; `requires` 里有服务在本账号上没有启用的提供者时 409 `plugin_needs_deps`, 消息里列出 `service:x@范围`。
- `DELETE /api/v1/plugins/{id}/enabled`: 有别的已启用插件依赖它提供的服务时 409 `plugin_needs_deps` 并列出依赖方, 带 `?force=1` 强制; `?purge=1` 同时清本账号的 pdata, 设置与服务端插件里本账号的数据。主人停用时一并拆掉 Agent 与工作台。
- 不连带开关: 缺依赖或断依赖都报给用户自己处理, 不自动启用或停用别的插件。
- 每次变化: 推 `plugin_update` 给相关账号的界面连接 (安卓后台连接不推), 调插件的 `changed`, 启用 / 停用再发内核事件, 主人的变化同步 `widgets` 空间。

## 服务表与依赖

- 清单 `provides` 登记服务提供者与版本; `requires` 是必需, `optional` 是可选。
- 放行时 (白名单层面): `requires` 必须有满足范围的提供者, 一个服务多个提供者要管理员指定默认; 市场 CI 还查 `requires` 不成环。
- 启用时 (账号层面): `unmet(uid, id)` 算 `requires` 里还没有已启用且版本满足的提供者的服务。只看这个账号自己启用的提供者。
- 停用时: `dependents(uid, id)` 算本账号已启用, 且 `requires` 会因此断掉的插件 (只看本账号)。卸载 Agent 插件 (`DELETE /plugins/{id}`) 也走这条检查。
- 服务端插件随部署打包的清单 (`def.manifest`) 里声明的 `listens` 立即生效, 不用等管理员把白名单快照换到新版本; 出网权限同理取二者并集。
- 用服务: 代码里 `core.l2a.service<T>(uid, "service:x")` 拿实现 (按 "账号改选 > 管理员默认 > 唯一启用者" 选提供者); 要判断某插件能不能用某服务, 用 `core.l2a.grants(uid, plugin, "service:x")` (该插件清单 `requires` 或 `optional` 声明了它, 且账号上有提供者)。

## 事件总线

- 只在 Hub 内存分发, 同步调用, 至多一次, 不落库; 要可靠就自己写 pdata。
- 插件事件: 清单 `emits` 声明, 名字必须以 `<插件 id>.` 开头; 代码用 `ctx.core().l2a.emit(ctx.id, uid, 事件, 数据)` 发, 没声明或发送方在该账号没启用返回 -1。
- 内核事件 (`CORE_EVENTS`): 插件只能 `listens`, 不能 emit。

| 事件 | 何时 | 账号 | payload |
|---|---|---|---|
| `core.message` | 消息入库后 | 主人 | `{ id, seq, kind, source, channel?, subject? }` |
| `core.plugin.enabled` | 某插件在该账号启用 | 启用者 | `{ plugin }` |
| `core.plugin.disabled` | 某插件在该账号停用, 或被撤销放行 | 停用者 | `{ plugin }` |
| `core.pdata.changed` | 某插件的 pdata 写入后 | 数据所属账号 | `{ plugin, coll, rev }` |
| `core.chat.deleted` | 主人删群后 | 主人 | `{ channel }`; 插件清自己在这个群的数据 |
| `core.chat.cleared` | 清空群聊记录后 | 主人 | `{ channel, before }`; seq 小于 before 的已删, 插件对账自己按群存的派生数据 (如邮件索引) |
| `core.share.changed` | 共享访问权变了 (接受, 改已接受的角色, 撤销, 退出, 资源删除, 删号) | 所有者与成员各一次, 只发给该插件 | `{ plugin, type, rid, owner, member, role }`, `role` 为 `null` 是授权没了 |

- 接收: 清单 `listens` 声明加代码 `listens` 实现。分发时按当前白名单快照的 `listens` 判, 换版本去掉声明或撤销放行后自然收不到; 只送给该账号启用了的监听插件。处理函数抛错只记日志。
- 处理函数跑在请求路径上, 必须快; 一个慢监听会拖慢所有账号。
- 只有 L2a 代码能监听; L0 / L1 / L3 插件收不到事件, 要通知 Agent 就写 pdata 或发群消息。

## 门控与归属

- 所有插件按账号独享 (#200, 如待办, GitHub 接入, GitHub 授权, hxoa, 云 Agent): 谁启用, 效果, 配置和数据就归谁; 主人和子号各存各的; 账号停用即它的接口 404, 定时不处理它; 没有任何账号启用时独占的 webhook 不入库。
- 消息流水线 (`push.route`, `message.beforeSend`, `core.push.transport`, `core.message`) 按主人的启用与改选执行, 因为消息归主人。
- `widgets` 落成的空间只跟主人的启用走。

## 共享 (#204)

数据仍按账号独享; 共享是内核记的按资源授权, 所有者在内核共享面板里邀请, 对方在 我的 > 共享 接受后才生效。接口, 限额与 `?owner=` 读写规则见 `docs/api/plugins.md` 的 "共享" 一节, 用户侧见 `docs/features/sharing.md`。

- 该用: 几个账号要一起维护同一个资源, 资源在插件里有清楚的边界 (一个看板, 一个分区, 一份清单), 所有者愿意按资源逐个授权。
- 不该用: 个人数据或偏好, 令牌与配置, "整个插件给某人", 只是想让别人看一眼 (拉进群就够), 广播通知。这些按账号独享或走群。
- 插件只做三件事: 清单声明 `shares`, 代码实现 `shares` 与 `shareOf`, 读写前查 `ctx.access`; 资源删了调 `ctx.dropResource`。
- 插件不能: 发邀请, 发通知 (邀请通知只由内核生成, 进被邀请人自己的通知群), 替用户授权, 自建成员表或另一套权限。入口只有命令 `run: { share }` 打开的内核共享面板。
- 粒度宁粗勿细: 待办按分区 (`area`) 共享, 不按单条; 一个资源的成员上限 20。

## 不支持的

- 插件自定义扩展点, `optional` 的条件激活 (`when`), 服务的 multiple 提供者, 事件 schema 版本, 每插件熔断与 CPU 计量。需要这些时先在 issue 里提, 不要在插件里绕。
