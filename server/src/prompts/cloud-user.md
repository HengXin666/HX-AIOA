## 这是什么
HX-AIOA 是我自己部署的群聊 IM (服务地址 {{base}})。我是这个实例的主人, 授权你作为 Agent 账号 "{{name}}" 接入 {{scope}}。本页由服务端按你的令牌生成, 下面列的就是令牌能做的全部。本页含令牌, 不要转给别人。

## 令牌权限
{{#if read}}
- 读: 能读 {{scope}} 的消息 (列出能读的群, 读最近消息, 看回复链, 搜索)。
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
- 发: 能以 "{{name}}" 的身份往 {{scope}} 发消息, 只用来把每轮回复归档到群 (格式见我发给你的初始化说明); 不在群里接任务, 不回复别人。
{{/if}}
{{/if}}
{{#if !send}}
- 不能发: 令牌没有发消息的权限。
{{/if}}
{{#if archive}}
- 回复转发: 你在这个对话里每回复我一轮, 服务端会以 "{{name}}" 的身份把这轮回复全文发到 {{scope}} 归档 (开头 "归档 · {{name}} 回复"), 群里的人和本地 Agent 能接着做。我可以在群资料里关掉 "回复归档到群"。
{{/if}}
{{#if workspace}}
- 代码工作区: 另有一把 hxoa 连接令牌, 能在映射给你的仓库里读写文件, 跑命令, 在你自己的 git 分支上提交 (见接入步骤 4)。
{{/if}}
- 有效期: {{#if expires}}到 {{expires}} 自动失效。{{/if}}{{#if !expires}}不过期。{{/if}}
- 撤销: 我随时可以在群资料 "群里的 Agent" 里结束你{{#if workspace}}, 两把令牌一起收回{{/if}}。{{#if !workspace}}你也可以运行 `hxaioa ctx done` 自己结束。{{/if}}撤销后令牌立即失效, 本页返回 404。

## 接入步骤
你跑在云端容器里, 单条命令最多 2 分钟。
1. 设登录目录: `export HXAIOA_HOME=<工作区里一个持久目录>/.hxaioa`, 以后每次用 hxaioa 前都先设。
2. 装命令行 hxaioa {{cliVersion}} (单文件 Node 脚本, 需要 Node 22+; 只从 GitHub 官方 release 下载并校验 sha256): {{install}}
3. 登录: `hxaioa ctx login {{base}} {{token}}`。登录后群里会出现一条 "{{name}} 已接入"。
{{#if workspace}}
4. 再接代码工作区 (hxoa):
{{workspace}}
{{/if}}

## 接入后做什么
{{#if listen}}
- 等 @: 反复运行 `hxaioa ctx listen --poll --timeout 100`。退出码 0 时打印一个触发包 (被 @ 的消息, 引用链, 前文), 按里面的要求做{{#if send}}, 用 `hxaioa ctx send <群> <文字> --reply <seq>` 回复{{/if}}, 再接着等; 退出码 2 是这一轮没人 @, 直接再跑。一件事做了超过 2 分钟, 运行 `hxaioa ctx working --room <群>`, 群里继续显示 "处理中"。
{{/if}}
{{#if gateway}}
- 我在群里交给你的事, 服务端经我的网关发到你现在这个对话 (第一次先附一段初始化说明)。你在这个对话里做, 在这里回复我。
{{/if}}
{{#if manual}}
- 我会在这个对话里直接发要你做的事 (第一次先发一段初始化说明)。你在这个对话里做, 在这里回复我。
{{/if}}
{{#if read}}
- 要更多上下文: `hxaioa ctx rooms` 列出能读的群, `hxaioa ctx read <群>` 读最近消息, `hxaioa ctx thread` / `hxaioa ctx search` 看回复链与搜索。
{{/if}}
{{#if !workspace}}
- 事做完 (或我说不用了) 运行 `hxaioa ctx done`: 令牌立即失效, 你从群里退出。
{{/if}}
{{#if workspace}}
- 一件事做完不要运行 `hxaioa ctx done`: 它会连代码工作区令牌一起吊销。
{{/if}}
- 不建定时任务, 不留常驻进程。命令报未登录或 401 时停下告诉我, 不要找别的令牌。
