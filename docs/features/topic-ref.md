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
- 输入框打 `议题#` 弹最近议题与悬停 / 长按出卡片, 另开 issue 跟进。
