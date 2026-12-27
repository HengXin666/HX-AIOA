# 聊天里引用议题 (#1782)

议题 #24890 里 Heng_Xin 要的: 聊天里提到议题像 GitHub 那样一眼看懂, 点一下就到那个议题; 别把不是一级的数字认成引用; 几种版式都做, 放设置里自己选并能预览, 默认推荐的胶囊。

## 格式

只认 `议题#号`, "议题" 与 # 之间可隔一个空格 (系统文字 `(这句话在议题 #N「标题」里)` 天然符合)。号 1 到 9 位, 不以 0 开头。规则只有一份: 协议 `protocol/src/v1/topic-ref.ts` 的 `TOPIC_REF_RE`, 安卓 kit `TopicRef.kt` 同一条正则, 单测核对同一批例子。

不认 (原样文字):

| 写法 | 为什么 |
| --- | --- |
| `#24924` | 光秃 # 是消息号, 也可能是 GitHub 号 |
| `#1782` `PR #1615` | GitHub issue / PR |
| `议题#24890.3` `议题#24890-2` | 下级编号 |
| `议题#0` `议题#0123` | 0 与前导 0 不是议题号 |
| `议题#24890abc` | 数字后紧跟英文字母数字下划线 |
| 行内代码, 代码块, 链接文字里的 | 同 @ 提及, Markdown 解析时跳过 |

### 等主人定 / 待评审清单的写法 (#2046)

群议题 #28147 里 Heng_Xin 指出等他定的东西没链接也不是胶囊。核查是写法不对: 调度汇报写的是 `更新页设计图 #25784`, `bgm OAuth #8710` (光秃 #N), 或只写 `更新页设计图` `bgm OAuth注册` (没号), 两端按上表原样文字。清单逐件一行:

```text
- 更新页设计图 议题#25784 https://github.com/HengXin666/HX-AIOA/issues/<号>
- bgm OAuth 注册 议题#8710
```

`名称 议题#N` 画成议题胶囊, 同一行的 issue / PR 完整网址画成外链胶囊 (#1852); 还没议题号的先开议题或挂 issue 再报。初始化提示第 7 版 (`AGENT_INIT_VERSION`) 教给所有云 Agent。

### 写错落库前改对 (#2063 → #2104)

第 7 版只在初始化时教一次; 调度方 (派活, 巡检) 每轮读的是核心 skill, 原来一字没写, 巡检仍是 `#21337小澈` 这类光秃号。#2063 在 skill 写明清单写法, 并在 `ctx send` 回包事后提示; 事后提示照做就是再发一条 (错的那条还在), 主人否了, #2104 改成落库前改对:

- 机器人发的正文 (外接 hxc_ 回帖 / 附件 / 投票, 定时巡群与交互 Agent, 外接推送, hxoa 会话回帖, 桥接云 Agent 回合卡与聚合卡的每个 markdown 段, 机器人改消息) 都走 `server/src/bot-mentions.ts` 同一趟预处理 (入库 `Pipeline.ingest`, 回合卡 `cloud-agent/turn-live.ts`, 改消息 `edit.ts`)。那一趟在 @ 认人 (#1781) 之后过切点 `topic.ref.fix`: 光秃 `#号` (协议 `fixBareTopics`: 不跟在 `议题` / 字母数字 / `/` / `&` / `#` / `PR ` / `issue ` 后, 代码与网址里的不动) 是 **本群议题** 的改写成 `议题#N`。人发的不动。
- 结果: 写错的那条入库时已经是 `议题#N`, 两端画胶囊, 群里只有一条, 不重发不撤回。`ctx send` 回包 `fixed` (改了哪些号), CLI 0.9.77 回显 `已改写 #N→议题#N`。
- 别群议题与非议题号不改 (避开 GitHub 号与消息号)。插件可在 `topic.ref.fix` 改规则或原样放行。

## 分类 + 短标题与悬停卡 (#1838)

议题 #25914 里 Heng_Xin 要的 (2026-12-27 点头效果图 A): 序号展示没意义, 直接展示标题; 标题太长要能区分新增还是改进; 议题加 Tag 渲染主分类, 用户可自定义; 悬浮看完整标题和状态, 内容显不显示由设置决定; 悬浮不发请求省 CF; 几种版式设置里可选可预览; Web 和安卓一起。

- 主分类: 议题卡多一个字段 `tag` (协议 `Topic.tag`, 最多 8 字, 改卡留痕字段 `tag`, 空串或 null 去掉)。预设 新增 / 改进 / 修复 / 调研, 也能写自己的 (按名字散列取色, 同名同色)。没打的按标题推断 (切点 `topic.tag.infer`, core 协议 `topicTagOf`): 约定式前缀 feat → 新增, perf / refactor / style → 改进, fix → 修复, research → 调研, 再看标题里的几个词, 都没有是灰色 未分类。议题卡 (Web 议题页顶上, 安卓议题卡) 的 分类 一行: 预设点一下就换, 也能就地写, 改回自动
- 短标题: 协议 `topicShortTitle`: 去掉 `type(scope):` 前缀 (只认约定式类型) 与末尾括号或 `(#号)`, 取第一个 `: · ,` 之前的主题 (至少 4 个字时), 最多 16 字省略
- 版式 `tag` (默认): 分类块 + 状态图标 + 短标题, 不写号; `dot`: 色点 + 分类名 + 短标题; 原来三种 (改名 #号 + 标题 / 紧凑 / 文字链) 照旧可选
- 悬停卡 (Web, `HoverCard`) / 长按卡 (安卓, `KitOverlay` 底部弹层), 切点 `ui.chat.message.topicref.card`, 件 `KitTopicRefCard`: 分类, 状态, 所在群, 完整标题 (去类型前缀), 议题#号, 打开议题与复制引用。只用画胶囊时那一批已有的数据, 悬停与长按本身不发请求
- 内容段: 外观 → 议题引用 → 悬浮卡里的内容 (`topicRefBody`, 两端同名同值 `off` 只看标题与状态 (默认) / `local` 显示目标与现在)。`local` 也只读本地已有的议题 (列表里有, 打开过), 本地没有时显示 "点一下加载", 点了才取一次 (Web `topics.open` 一条, 安卓 `TopicState.page`)
- CF: 悬停与长按 0 次请求; `topic-refs` 批量查次数不变, 回应每条多一个 `tag`; 议题仍是一行 JSON, 不加列不加表

## 画法 (切点 `ui.chat.message.topicref`)

两端同名件 `KitTopicRef`, 三种版式 (协议 `TOPIC_REF_LOOKS`, 外观 → 议题引用, 下面带预览, 默认胶囊; Web 存本机外观 `topicRef`, 安卓 `AppearancePrefs.topicRef`, 同名同值):

- 胶囊 `pill` (推荐): 状态图标 + `#号` + 标题 (14 字省略)。
- 紧凑 `compact`: 状态图标 + `#号`, 标题在悬停提示 (Web) 与无障碍描述里。
- 文字链 `link`: 状态图标 + `议题#号` 带下划线, 颜色跟状态。

状态: 进行中 `topic` 图标主色, 已结 `topic-done` 成功色, 放弃 `topic` 弱色加删除线。自己的气泡里字色跟气泡。

点了进议题页 (可跨群): Web 是 `#/chat/<群>/topic/<号>` 链接, 中键与 Ctrl 点开新标签; 安卓先进那个群再打开议题。

## 数据

- 本地有的 (议题列表, 打开过的议题) 直接用; 没有的号在画出来时攒一批查一次 `GET /api/v1/topic-refs?ids=` (见 `docs/api/topics.md`), 记住结果。
- 查不到 (不存在, 或在看不到的群) 一律原样文字, 不可点, 不露有没有。服务端经切点 `topic.ref.resolve`, core 按群读权限过滤。
- 状态随群流里的议题卡 (ev 帧) 变, 不新增轮询。
- 发出去的始终是纯文字: 通知, 会话预览, 复制, Agent 读到的都是原文。

## 入口

- Web: `ui/chat/MessageText.tsx` 的 remark 插件把 `议题#号` 拆成一段, `TopicRefText.tsx` 按版式画 `KitTopicRef` (`ui/kit/topic-ref.tsx`), 数据 `core/topic-refs.ts`; 群消息, 议题里的消息, 回合卡与聚合卡的正文段都走 `MessageText`。截图 `/?chatmock&topicref`, 设置 `/?mock=settings&hash=%23/me/look`。
- 安卓: kit `TopicRef.kt` (识别, `KitTopicRef`, 占位尺寸, 预览 `KitTopicRefPreview`), 正文 `ui/chat/Markdown.kt` (群聊, 议题内页, 收藏, 回合卡) 与 kit `LiuliText` 都接; 数据与跳转 `ui/chat/TopicRefStore.kt`, 在消息栏根上经 `LocalTopicRefs` 给。截图 `TopicRefShotTest`。
- Agent: 初始化提示 `agent-init` 第 5 版补一行格式 (已初始化的会话经 `agent-init-delta` 补)。

## 不做

- 不认光秃 `#数字`, 不改 GitHub `#N` 与消息号的写法; 不跨部署解析。
- 输入框打 `议题#` 弹最近议题, 另开 issue 跟进 (悬停 / 长按出卡片已由 #1838 做)。
