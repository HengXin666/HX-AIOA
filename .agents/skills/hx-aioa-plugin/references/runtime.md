# 运行时: 白名单, 启停, 服务依赖, 事件总线

真源: `server/src/plugins/kernel.ts` (`PluginKernel`), `server/src/plugins/api-allow.ts` (放行, 启用, 停用, 改选, 贡献接口), `server/src/plugins/notify.ts` (`plugin_update` 推送), `server/src/plugins/sdk/host.ts`。接口全表见 `docs/api/plugins.md`。

## 三层状态

1. 白名单 (全局): 管理员放行, 每个插件只有一个版本, 放行时存清单与提示词快照; 放行前把新清单放进当前白名单整体跑 `checkPlugins`, 有冲突 409 `plugin_conflict`。带服务端代码但这次部署里没有的 409 `plugin_needs_deploy`。
2. 账号启用: 内存 `Map<账号, Set<插件>>`, Hub 唤醒时读一次库; 判断 0 次查库。
3. 数据: pdata 按 (账号, 插件) 隔离; 部署级 (`scope: "owner"`) 插件的自有表属于整个部署。

## 启用与停用

- `PUT /api/v1/plugins/{id}/enabled`: 要已放行且本账号能用; `owner` 插件子号启用 400; 私有源插件子号 403; `requires` 里有服务在本账号上没有启用的提供者时 409 `plugin_needs_deps`, 消息里列出 `service:x@范围`。
- `DELETE /api/v1/plugins/{id}/enabled`: 有别的已启用插件依赖它提供的服务时 409 `plugin_needs_deps` 并列出依赖方, 带 `?force=1` 强制; `?purge=1` 同时清本账号的 pdata, 设置与 (主人时) 部署级数据。主人停用时一并拆掉 Agent 与工作台。
- 不连带开关: 缺依赖或断依赖都报给用户自己处理, 不自动启用或停用别的插件。
- 每次变化: 推 `plugin_update` 给相关账号的界面连接 (安卓后台连接不推), 调插件的 `changed`, 启用 / 停用再发内核事件, 主人的变化同步 `widgets` 空间。

## 服务表与依赖

- 清单 `provides` 登记服务提供者与版本; `requires` 是必需, `optional` 是可选。
- 放行时 (白名单层面): `requires` 必须有满足范围的提供者, 一个服务多个提供者要管理员指定默认; 市场 CI 还查 `requires` 不成环。
- 启用时 (账号层面): `unmet(uid, id)` 算 `requires` 里还没有已启用且版本满足的提供者的服务。提供者是 `owner` 插件时看主人的启用, 所以部署级提供者对子号也算。
- 停用时: `dependents(uid, id)` 算本账号已启用, 且 `requires` 会因此断掉的插件; 主人停用部署级提供者时所有账号一起算 (结果带上账号), 子号开关部署级插件不影响任何人, 返回空。卸载 Agent 插件 (`DELETE /plugins/{id}`) 也走这条检查。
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

- 接收: 清单 `listens` 声明加代码 `listens` 实现。分发时按当前白名单快照的 `listens` 判, 换版本去掉声明或撤销放行后自然收不到; 只送给该账号启用了的监听插件。处理函数抛错只记日志。
- 处理函数跑在请求路径上, 必须快; 一个慢监听会拖慢所有账号。
- 只有 L2a 代码能监听; L0 / L1 / L3 插件收不到事件, 要通知 Agent 就写 pdata 或发群消息。

## 门控与归属

- `owner` 插件 (部署级, 如 GitHub 接入, GitHub 授权, hxoa 接入): 一切跟主人的启用走; 停用即接口 404, 定时不跑, 独占的 webhook 不入库。
- `account` 插件 (个人, 如待办): 谁启用, 效果和数据就归谁; 主人和子号各存各的。
- 消息流水线 (`push.route`, `message.beforeSend`, `core.push.transport`, `core.message`) 按主人的启用与改选执行, 因为消息归主人。
- `widgets` 落成的空间只跟主人的启用走。

## 不支持的

- 插件自定义扩展点, `optional` 的条件激活 (`when`), 服务的 multiple 提供者, 事件 schema 版本, 每插件熔断与 CPU 计量。需要这些时先在 issue 里提, 不要在插件里绕。
