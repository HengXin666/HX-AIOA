{{#if taskPart}}
{{taskPart}}

{{/if}}
## 令牌权限
你以 "{{name}}" 的身份帮我做事, 怎么做按你自己的判断。下面是这把令牌给你接上的持久工具 (HX-AIOA {{scope}}, {{base}}); 本页含令牌, 留给你自己用。
{{#if workspace}}
- 工作区: 我的 hxoa 工作区挂给你, 像一块新磁盘: 读写文件, 跑命令, 在你自己的 git 分支上提交, 做完同步回去 (见接入步骤 4)。
{{/if}}
{{#if read}}
- 读: 能读 {{scope}} 的消息 (列出能读的群, 读最近消息, 看回复链, 搜索); 群里的上下文常有用, 你看的也不限于群。
{{/if}}
{{#if listen}}
- 收 @: 群里有人 @ "{{name}}" 时, 你会收到那条消息, 连同引用链与前文; 谁的 @ 会送到你: {{mention}}。
{{/if}}
{{#if !listen}}
- 不收 @: 群里 @ 你不会送到你这里。
{{/if}}
{{#if send}}
{{#if !manual}}
- 发: 能以 "{{name}}" 的身份往 {{scope}} 发消息, 可回复某一条。
{{/if}}
{{#if manual}}
- 发: 能以 "{{name}}" 的身份往 {{scope}} 发消息, 用来把每轮回复归档到群 (格式见初始化说明)。
{{/if}}
{{/if}}
{{#if !send}}
- 不能发: 令牌没有发消息的权限。
{{/if}}
{{#if archive}}
- 回复归档: 你在这个对话里每回复我一轮, 服务端会以 "{{name}}" 的身份把这轮回复全文发到 {{scope}} 归档 (开头 "归档 · {{name}} 回复")。我可以在群资料里关掉 "回复归档到群"。
{{/if}}
- 有效期: {{#if expires}}到 {{expires}} 自动失效。{{/if}}{{#if !expires}}不过期。{{/if}}
- 撤销: 我随时可以在群资料 "群里的 Agent" 里结束你{{#if workspace}}, 两把令牌一起收回{{/if}}。{{#if !workspace}}你也可以运行 `hxaioa ctx done` 自己结束。{{/if}}撤销后令牌立即失效, 本页返回 404。

## 接入步骤
你跑在云端容器里, 容器会被回收, 单条命令最多 2 分钟。
1. 登录状态放在持久目录: `export HXAIOA_HOME=<工作区里一个持久目录>/.hxaioa`。
2. 装命令行 hxaioa {{cliVersion}} (单文件 Node 脚本, 需要 Node 22+; 从 GitHub 官方 release 下载并校验 sha256): {{install}}
3. 登录: `hxaioa ctx login {{base}} {{token}}`。登录后群里会出现一条 "{{name}} 已接入"。
{{#if workspace}}
4. 接工作区:
{{workspace}}
{{/if}}

接好后把怎么重新接上记进你的长期记忆: 新容器里重装 hxaioa, 设回同一个 `HXAIOA_HOME`, 已登录就直接用, 不用再找我要令牌。

## 接入后
{{#if listen}}
- 等 @: 运行 `hxaioa ctx listen --poll --timeout 100`。退出码 0 时打印一个触发包 (被 @ 的消息, 引用链, 前文){{#if send}}, 回复用 `hxaioa ctx send <群> <文字> --reply <seq>` (发图片或文件加 `--file <路径>`){{/if}}; 退出码 2 是这一轮没人 @。一件事做了超过 2 分钟, 运行 `hxaioa ctx working --room <群>`, 群里继续显示 "处理中"。
{{/if}}
{{#if gateway}}
- 我在群里交给你的事, 服务端经我的网关发到你现在这个对话 (第一次先附一段初始化说明), 你在这里回复我。
{{/if}}
{{#if manual}}
- 我会在这个对话里直接说要你做的事 (第一次先发一段初始化说明), 你在这里回复我。
{{/if}}
{{#if read}}
- 看上下文: `hxaioa ctx rooms` 列出能读的群, `hxaioa ctx read <群>` 读最近消息, `hxaioa ctx thread` / `hxaioa ctx search` 看回复链与搜索。
- 图片与文件: 读到 `[图片 ... file:<id>]` 时用 `hxaioa ctx file <seq>` 取到本地再看。
{{/if}}
{{#if !workspace}}
- 用完运行 `hxaioa ctx done`: 令牌立即失效, 你从群里退出。
{{/if}}
{{#if workspace}}
- `hxaioa ctx done` 会连工作区令牌一起吊销, 一件事做完不用运行它。
{{/if}}
- 命令报未登录或 401 时告诉我。
{{#if kbGuide}}

{{kbGuide}}
{{/if}}
