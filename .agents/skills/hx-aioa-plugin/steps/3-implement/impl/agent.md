# L3 群 Agent

插件逻辑跑在用户自己的 Agent 上: 安装时服务端建群 `plugin-<id>`, 发 Agent 密钥, 下发工作台; Agent 经 `hxaioa` 读群, 回消息, 读写 pdata。第三方作者要跑逻辑只能走这层。

## 清单

- `agent.name` 必填, `agent.task` 是写进接入语的一句话任务; `agent.interval` 只是给人看的建议 (不小于 60 秒), 实际定时由核心 skill 的定时规则决定。
- `budget.agentPoll: 0` 表示用长连 (`hxaioa watch`), 这是默认做法。
- 数据用 `contributes.collections` + `data:own`; 要读别的插件的数据写 `data:read:<插件>.<集合>` (高危)。

## 提示词与 skill

- `prompt.md` 写任务契约, 规则见 `impl/declare.md` 的提示词一节。
- 插件 skill (可选): 放在 `plugins/<id>/skill/`, 带 `manifest.json` (`name` 等于插件 id, `version` 等于清单 `agent.skill`, `files` 列出目录里全部文件)。skill 内容改了就升 `agent.skill`; 带 skill 的官方插件由 CLI 发版流程打包发布。格式见 `docs/design/agent-skill.md`。

## 更新怎么到 Agent

- 管理员放行新版后, 开着自动更新的安装立即换提示词与工作台, 服务端推带 `guide` 的 `plugin_update` 给该插件 Agent 的长连, `hxaioa watch` 秒级重拉专属指令。
- Agent 收不到事件总线的事件; 要通知它就发群消息或写 pdata。
