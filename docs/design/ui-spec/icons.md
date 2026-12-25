# 功能图标 (一个功能一个图标, 两端同形)

> #846。主人原话 (2026-12-20): "另外一些相应的 SVG 图标你要做好啊。目前我发现很多图标都重复了。"

## 规则

1. 一个功能一个图标, 一个图标只代表一个功能。同一屏 (导航, 页头按钮, 菜单, 列表行, 卡片) 里两个不同功能不许共用图标。
2. 两端同名同形: Web 用 `lucide-react` 同名组件, 安卓用 kit `Icon("<名字>")` (HX-UI-KT 仓的 `LucideIcons.kt`, #1107; `tools/gen_icons.py` 在那边的检出里生成)。
3. 唯一真源是协议 `protocol/src/v1/ui-kit.ts` 的 `FN_ICON` (功能 → 图标名)。新功能先查这张表; 要新图标先登记在这里, 再写两端。
4. Lucide 里没有合适且不撞的, 自绘: 24 格, 2px 描边 (安卓 kit 统一 1.5), 圆头圆角, 无填充, 与 Lucide 同规格; 路径登记在协议 `CUSTOM_GLYPHS`, Web 在 `client/web/src/ui/kit/agent-icon.ts` 用 `createLucideIcon` 生成组件, 安卓由 `tools/gen_icons.py` 的 `CUSTOM` 写进 `LucideIcons.kt`。
5. 通用动作 (加, 关, 复制, 删除, 刷新, 展开, 箭头, 更多) 不进表, 它们在哪儿都是一个意思。
6. 守卫 `tools/check-kit.ts` (`pnpm run check:kit`): `FN_ICON` 的值不重复; 每个值安卓 `LucideIcons.kt` 都有, Web 要么 `lucide-react` 有要么是自绘; 自绘两端路径一致; 议题的文件 (Web `ui/chat/topic/`, 安卓 `Topic*.kt` `GroupTopics.kt`) 里不许出现群的 `messages-square`。

## 定下来的映射 (`FN_ICON`)

| 功能 | 图标 | 出现在 |
| --- | --- | --- |
| 群 | `messages-square` | 群头像没设时的兜底 (`PLACE_GLYPH.group`), 项目设置 "群" 段, 插件菜单 "打开群", Agent 详情 "所在群" |
| 私聊 | `message-circle` | 发送者卡片 "私聊", 单聊行 |
| 消息 (一级导航) | `message-square` | Web 侧栏 消息, 安卓 消息 页签 |
| 议题 | `topic` (自绘: 方气泡里一个 #) | 群聊页头 "议题" 按钮, 右栏议题页签空态, 议题卡, 议题列表行, 议题内页 "议题卡" 段, 安卓群聊里的议题入口 |
| 开议题 | `topic-new` (气泡让出右下角 + 加号) | 消息菜单 "拉出议题", 开成议题打开时的 "发送并开议题" 键 |
| 放进议题 | `topic-put` (气泡让出右下角 + 收进箭头) | 消息菜单 "放进议题…" |
| 结议题 | `topic-done` (气泡让出右下角 + 对勾) | 议题内页 "结议题" |
| Git 项目 (群关联的仓库) | `book-marked` | 群资料 "Git 项目", 群头与议题关联里的仓库 (由展示仓库的分支采用) |
| Agent / 接入 Agent | `agent` (自绘, #569) | 群成员 Agent 行, 输入卡 + 里 "接入 Agent", 群资料 "接入 Agent" |
| 多选 | `square-check` | 消息菜单 "多选" |
| 待办 | `list-checks` | 群页 待办 页签, 待办空态, 需要我 |
| 回复 | `message-square-reply` | 消息菜单与悬停条 "回复" |
| 撤回 | `undo-2` | 消息菜单 "撤回" |
| 转发 | `forward` | 消息菜单 "转发" |
| 收藏 | `star` | 消息菜单 "收藏" |
| 精选 | `sparkles` | 消息菜单 "精选" |
| 总览 (一级导航) | `layout-dashboard` | Web 侧栏 总览, 安卓 总览 页签与资源站 "日常总览" |
| 插件空间 | `layout-grid` | Web 侧栏插件空间, 安卓空间页签与 "工作台与组件" |
| 服务器看板 | `chart-column` | Web 总览 → 服务器, 安卓 服务器 看板与资源站 "服务器看板" |
| 资源 (一级导航) | `server` | Web 侧栏 资源, 安卓 资源 页签 |
| GitHub | `github` (自绘, 沿用安卓的 GitHub 标志) | Web 资源 → GitHub, 我 → GitHub 绑定, 插件图标 `github`; 安卓 资源站 GitHub |
| 工作区 / 本机仓库目录 | `folder-git-2` | 群资料工作区段, 项目映射, Agent GUI 项目目录 |
| 分支 | `git-branch` | 分支行, 分支切换 |
| Fork | `git-fork` | 仓库来源是 fork |

## 议题图标为什么是气泡加 #

第一版画的是三行由长到短, 小尺寸像 "排序 / 筛选"。改成方气泡里一个 #: 气泡说明是聊天里的东西, # 说明是一个话题; 与群 (两个气泡), 消息 (空气泡), 私聊 (圆气泡), 回复 (气泡加回弯箭头), Agent GUI 对话 (气泡加三行) 都不同形。变体把气泡右下角断开放角标, 底形不变。

## 盘点: 改之前的一图多义 (2026-12-20, main 37dda381)

扫 Web `client/web/src` 的 `lucide-react` 导入 (268 个图标) 与安卓全部图标名 (130 个), 去掉通用动作, 按 "同一屏或同一类位置" 挑出来的:

| 图标 | Web 代表 | 安卓代表 | 问题 | 处理 |
| --- | --- | --- | --- | --- |
| `messages-square` | 群 (头像兜底, 项目设置 "群"); 议题 (页头按钮, 右栏, 议题卡, 空态, 拉出议题, 发送并开议题); Agent GUI "对话" 页签 | 群 (头像兜底); 议题 (列表, 入口, 空态, 拉出议题) | 群聊页头 "议题" 与群头像同形; "拉出议题" 与 "议题" 同形 | 议题一族自绘 4 个; Agent GUI 对话页签改 `message-square-text` (同 Agent GUI 设置 "对话") |
| `list-plus` / `corner-down-right` | 放进议题… | 放进议题…; 网盘 "移动到" | 两端不同形, 安卓与 "移动到" 撞 | `topic-put` |
| `check` | 结议题; 通用确认 | 结议题; 通用确认 | 结议题像 "确定" | `topic-done` |
| `list-checks` | 待办 | 待办; 消息菜单 "多选" | 安卓群页 多选 与 待办 页签同形; 两端多选不同形 | 安卓多选改 `square-check` |
| `corner-up-left` vs `undo-2` | 回复 vs 撤回 | 回复 vs 撤回 | 同一个消息菜单里两个向左回弯的箭头, 小尺寸分不清 | 回复改 `message-square-reply` |
| `server` | 资源; 总览 → 服务器 | 资源; 服务器 看板 | 同一个侧栏两处 | 服务器看板改 `chart-column` |
| `gauge` / `layout-dashboard` | 总览 = `layout-dashboard` | 总览 = `gauge`; 插件空间, "工作台与组件" = `layout-dashboard` | 两端总览不同形 | 安卓总览改 `layout-dashboard`, 安卓空间改 `layout-grid` (同 Web) |
| `message-circle` / `message-square` | 消息 = `message-square`; 私聊 = `message-circle`; 插件菜单 "打开群" = `message-circle` | 消息 = `message-circle` = 私聊; 打开群, 所在群 = `message-circle` | 安卓 消息 与 私聊 同形; 群被画成私聊 | 安卓消息改 `message-square`; 打开群 / 所在群改 `messages-square` |
| `folder-git-2` / `git-branch` / `github` | GitHub = `folder-git-2` (= 工作区); 我 → GitHub = `git-branch` (= 分支) | GitHub = GitHub 标志; fork = `git-branch` (= 分支) | Web GitHub 与工作区同形, GitHub 绑定与分支同形; 安卓 fork 与分支同形 | GitHub 两端用同一个自绘标志; 安卓 fork 改 `git-fork` |

## 顺手收掉的 (不进 `FN_ICON`, 一处一换)

- Web 总览 GitHub 卡仓库行: `folder-git-2` → `book-marked` (fork 仍 `git-fork`), 与工作区分开。
- Web 总览 GitHub 趋势与动态的 "评论": `message-square` → `message-square-more`, 与 消息 导航分开。
- Web Agent GUI "本地诊断" (命令面板, 设置页签): `activity` → `stethoscope`, 与侧栏 "Agent" 分开。
- 安卓消息左滑引用的提示: `corner-up-left` → `message-square-reply`, 与消息菜单 "回复" 同形 (同一个动作)。

## 还没收的 (这次不改, 记着)

- `corner-up-left`: 安卓收藏页 "定位", 待办 "撤销上次完成", 引用行的小箭头仍是它 (不是消息菜单, 不与回复同屏)。
- `activity`: Web 侧栏 "Agent", 主机 "活动", 总览脉搏空态仍共用 (都是 "在动的东西", 不在同一屏)。
- `star`: 消息 "收藏" 与项目 "星标" 同形, 意思相近, 保留。

## 并行分支该用的图标

- 议题里接入 Agent (topic-agent): 入口用 `agent` (Web `AgentIcon`, 安卓 `"agent"`), 议题本身用 `topic` (Web `TopicIcon`, 安卓 `"topic"`), 不要用 `messages-square` 或 `bot`。
- 展示群关联的仓库 (repo-from-ws): 群头, 群资料 "Git 项目" 与议题关联里的仓库用 `book-marked` (Web `BookMarked`, 安卓 `"book-marked"`, 已加进 `LucideIcons.kt`); 跳 GitHub 的外链按钮仍用 `external-link`。
- 通知静音 (notify-mute): 不通知用 `bell-off`, 只 @ 用 `at-sign`, 全部消息用 `bell` (两端已有, 不新增)。
