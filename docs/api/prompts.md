# 提示词接口 (#313)

发给 Agent 的提示词 (专属指令, 接入语, 触发语, 插件任务一节, 群通知, 给 Agent 的报错等) 都登记在注册表里, 主账号可以在 Web `#/me/prompts` 改写与 review。注册表与校验在 `protocol/src/v1/prompts.ts` `protocol/src/v1/prompt-defs.ts`, 默认正文在 `server/src/prompts/<id>.md` (改了跑 `npm run gen:prompts` 重新生成 `defaults.ts`), 覆盖与接口在 `server/src/prompts/`。

## 1. 鉴权与范围

- 只给主账号 (role owner, 或母号令牌); 子号, 管理员, 接入 key 一律 `403 forbidden`。
- 只覆盖 Worker 里生成的提示词。插件自带的 `prompt.md` 归插件, 随插件版本走, 这里改不了 (在 `plugin-task` 的 `{{body}}` 里原样代入)。
- 覆盖存在 Durable Object 的 KV 键 `prompt_overrides`, 每条 `{ text, at, by }`; 删掉即回到默认。

## 2. 变量

- 正文里只认 `{{变量}}` (字母开头, 字母数字下划线)。代入一遍, 代入的值不再扫描。
- 每条提示词声明自己的变量 (名字, 说明, 预览用的示例值); `required` 的变量删了功能就坏 (如登录命令里的密钥, 任务段的标题), 保存时必须留着。
- 保存时用 `checkPrompt` 校验: 不能为空, 最多 20000 字, 不能用没声明的变量, 必填变量都要在。不在运行时漏出 `{{x}}`。

## 3. 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/prompts` | 全部提示词 `{ prompts: PromptItem[] }` |
| PUT | `/api/v1/prompts/{id}` | 保存覆盖, 体 `{ "text": "..." }`; 与默认一字不差时等于恢复默认。返回 `{ item }` |
| DELETE | `/api/v1/prompts/{id}` | 恢复默认, 返回 `{ item }` |

`PromptItem`: `{ def, default, override?, effective, preview }`。`def` 是注册表条目 `{ id, title, group, reader, vars }`, `effective` 是生效正文 (覆盖或默认), `preview` 是生效正文代入示例值。

错误统一为 `{"error": "中文说明", "code": "..."}`:

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `bad_request` | 缺 `text`, 或校验不过 (如 `未知变量: {{oops}}; 可用: ...`, `缺少必填变量: {{key}}`) |
| 403 | `forbidden` | 不是主账号 |
| 404 | `not_found` | 没有这个提示词 |

## 4. 生效

- 改动立刻生效, 不用部署。每次保存或恢复默认都向主账号的 v1 连接广播 `{ "t": "prompts", "item": PromptItem }`。
- 专属指令的版本是正文的哈希: 覆盖改变了某个群 Agent 的专属指令, 版本就变, 已有的 `guide` 帧, 群里的 "专属指令已更新" 与 `hxaioa guide --ack` 让它重新拉取。接口写成功后服务端马上重算一遍全部 Agent。
- 接入语与触发语没有版本: 改了之后, 主人重新复制接入语发给 Agent 才用上。默认正文 (`.md`) 的改动仍要升核心 skill 大号 (`check:plugins`); 运行时覆盖不经这道门禁。
