# 更新说明与更新页 (#787)

主人原话: "提交 PR 时, 必须提供该更新说明... 展示形式要明显, 让用户一眼就能看出更新了什么; 必须是让用户有体感, 能感知到的优化说明, 不要陈述技术细节或内部密语。" 主人的决定 (2026-12-19): 更新不放 设置 → 关于; 照 Multica 做显眼入口与独立更新页; 按版本分块, 块内按功能区分组, 写清哪个功能改了什么。

## 用户看到什么 (Web)

- 侧栏头像行 ⚙ 菜单里的 **更新动态** (喇叭图标, #2549 从侧栏底部常驻一行收进菜单)。有没看过的版本时 ⚙ 右上一个点, 菜单行尾标最新的版本号 (如 `v2026.12.19`); 看过 (关掉弹窗或打开更新页) 就消失。
- 点它进独立的更新页 `#/updates`: 左侧 "全部版本" 目录按月分组 (每版一行 "日 v版本", 点了滚到那一版, 没看过的带点); 右侧每版一块, 块标题是版本号与日期 (右上 `当前版本` / `新`), 块内按功能区分段 (功能区图标 + 名字 + 条数), 每条一句 "哪个功能 改了什么", 前面是种类 (新功能 / 修复 / 优化 / 改进, 取自 PR 标题), 后面是 PR 号 (可点, 新标签页打开对应 GitHub PR, #918); 块与块之间留白。
- 有没看过的版本时打开就弹 **更新了什么** (`KitOverlay`): 没看过的每个版本一块 (同更新页的块, 太久没开只弹最新 3 版), 底部 `查看全部更新` (进 `#/updates`) 与 `知道了`; 任何一种关法都算看过; 第一次用不弹; 之后只有用户看不到的改动 (没写更新说明或写 `无` 的 PR) 也不弹。
- 设置 → 关于 只留版本号, 不放更新说明。

## 分类细分, 排序, 亮点 (#1498)

主人原话 (群议题 #20998): "新增, 优化这种都堆在一起... 分类先细分清楚, 按功能域再拆一层也行... 同一类里面按 #数字从小到大, 从上到下排; 部分比较惊艳的内容支持一键跳转, 或者直接放图, 图走 GitHub 图床, 悬浮可见...; 手机上点按也要能看到"; "图片别塞进服务端存储, 走图床, 懒加载, 满载情况下也别增加服务端消耗"。

- 更新与修改 (#2076, 主人: 分清哪些是更新, 哪些是修改, 要 tree 形): 更新 = 新功能 (feat), 修改 = 优化 / 修复 / 改进 (协议 `releaseClassOf`)。Web 更新页与弹窗是一棵 HX-UI `Tree`: 版本 → 功能区 → 子类 → 一条, 每层行尾 `更新 N · 修改 N`, 细引导线, 每层可收起, 最新一版展开; 一条的整句用大类文字色 (更新绿 `text-sem-success`, 修改橙 `text-sem-warning`, 浅色主题经 `--aioa-*-text` 混深), 句首小标签写种类 (新增 / 优化 / 修复 / 改进, 底色同大类); 子类内先更新后修改, 同大类 PR 号升序; 顶部筛选 全部 / 更新 / 修改 加图例。安卓 我 → 更新 → 更新动态同一棵树 (`UpdatesView.kt`: 每版一块 `ui.update.version`, 卡头点了收起, 功能区 / 子类可收起, 左侧细引导线; `proto/ReleaseFile.kt` 的 `releaseGrouped` / `ReleaseClass` 同协议), 新版抽屉的每条文字也跟大类色。
- 层次 (旧写法, 已由上面的树取代): 版本 → 功能区 (`release-areas.json` 顺序) → 子类 (`release-topics.json` 顺序, 没子类的归 `综合` 在最后; 表里没列子类的功能区不画子类标题) → 种类 (新功能, 优化, 修复, 改进; 每种一个标签只写一次, 同种类的条目挂在它下面: Web 是左边一列 HX-UI `Badge`, 安卓是条目上方的 `KitTagChip`) → PR 号从小到大。同一版同 PR 同功能区同一句去重。
- 子类: 部署脚本 `topic_of` 按 `protocol/src/v1/release-topics.json` 关键词 (同功能区内按顺序取第一个命中的, 大小写不敏感) 算好写进条目的 `topic`; 加子类或调关键词改这张表, 安卓 `RELEASE_TOPICS` 由 `ReleaseFileTest` 逐项核对。
- 筛选: 更新页顶部 种类 / 只看亮点 / 功能区 三排 `KitChips` (各带条数, 条数按另外两项筛过之后算, 再点回到全部), Web 吸顶; 筛空时写 "这样筛没有更新"。
- 亮点: `protocol/src/v1/release-highlights.json` (PR 号 → `img` GitHub 图床链接 / `href` 站内 `#/` 或 https 演示页, 可带 `match` 只给正文含它的那条) 由部署脚本写进条目。图只认 `raw.githubusercontent.com/HengXin666/hxoa-assets/` 与 `github.com/user-attachments/assets/` (协议 `releaseImgOk`, 脚本与安卓同规则)。Web: 淡底 + ✦, `图` 悬停约 300 毫秒出 `HoverCard` 预览 (打开时才挂 `img loading=lazy`), 点了 `KitImageViewer` 大图, `去看` 跳转; 安卓: 淡底 + ✦, 行下 `看图` (点了才由 App 直连取图, 全屏 `KitImageViewer`) 与 `打开` (只给 https 的跳转)。图从不经服务端, 也不多一次 Worker 请求。
- 截图: Web `?mock=settings&notes=file&hash=%23/updates` 读 `client/web/public/release-notes.json` (放一份部署生成的), `&notes=page` 是假数据 (含一条亮点)。

## 用户看到什么 (安卓, #1150)

主人原话: "安卓的更新日志能不能学学 web 的, 并且更新日志让我看到全量历史的啊"; 要求 "能一路翻到最早的版本, 数据跟 Web 同一份别另维护"。

- 我 → 更新 → **更新动态** 进整页 (`ui/settings/UpdatesPage.kt`, 画法 `app/src/pages/.../ui/updates/UpdatesView.kt`, 截图 `UpdatesShotTest`): 顶上当前安装的版本; **全部版本** 折叠目录 (按月一行, 列出各日, 点了滚到那月最新一版, 同 Web 左侧目录); 每版一块 (版本号, 条数, 日期), 块内按功能区分段 (图标 + 名字 + 条数), 每条 种类 + 一句话 + PR 号 (点开 GitHub); 一直往下到最早一版, 底部写明 "已经到最早的版本"。每版一块是具名切点 `ui.update.version` (#578)。
- 数据就是 Web 那份 `/release-notes.json` (服务端静态资源, 不进 Worker): 进页面先画本机缓存, 再拉新的; 拉不到又没缓存时出错可重试。解析 `proto/ReleaseFile.kt` 同协议 `parseReleaseFile` (单测 `ReleaseFileTest`, 功能区表逐项核对 `release-areas.json`)。
- 新版首启弹出的 这次更新了什么: `tools/release_notes.py --since` 取给安卓的条目 (带种类 `kind`, 按 squash 提交标题) 经 `tools/release.py` 写进 update.json (`update/ReleaseNotes.kt` 存一句话与种类); 抽屉 (`NotesSheet.kt`, 画法 kit `ReleaseNotesView`, 切点 `ui.update.notes`) 大标题只出一次, 每版版本号作小标题, 条目按种类标签成组, 旧 update.json 没有种类时不出标签; 原来 更新说明 → 历史公告 只存最近 20 版的抽屉去掉, 由更新动态代替。

## 层级 (#1705)

两端同一套四级字号, 主人原话: "title 明显加粗放大并与正文拉开间距, 新增/修复用清晰标签或分组, 每条描述独立成行成段、行高段距别黏连"。

| 层级 | Web (`parts.tsx`) | 安卓 (`UpdatesView.kt`, `ReleaseNotesView.kt`) |
| --- | --- | --- |
| 版本号 | 20 粗体 | `KitBlock` 标题; 公告里 17 半粗 (大标题 22 粗体只出一次) |
| 功能区 | 16 粗体, 图标块 32, 与下文隔 16, 段间分隔线 | 17 粗体, 图标 20, 与下文隔 12 |
| 子类 | 14 半粗 | 14 半粗 |
| 种类 | `Badge` 描边 + 语义色点 | `KitTagChip` |
| 正文 | 14, 行高 28, 条距 8 | 15 (行高 21), 条距 10 |

## 怎么写 (每个 PR)

PR 正文的 `## 更新说明` 段 (PR 模板里就有), 1 到 3 条:

```
## 更新说明

- 群聊 | 回合卡的执行记录只列这一回合的步骤, 生成的图片显示缩略图
- 账号与设置 | 侧栏底部新增 更新动态, 有新版本时打开会弹出这次更新了什么
- 安卓: 群聊 | 回合卡不再重复
```

没有用户能感知的变化写一行 `无`。

- 每条 `- [安卓: | Web: ]<功能区> | <哪个功能 改了什么>`。功能区只取 `protocol/src/v1/release-areas.json` (门禁, 生成脚本与更新页共用一份; 加功能区改这个文件), 更新页块内按它的顺序分组。
- 没写功能区的 `- <一句话>` 也通过, 归 `其他`; 行首 `安卓:` / `Web:` 只给对应端, 写在功能区前。
- 一句话 6 到 60 字 (端前缀与功能区不算), 写用户看得到的变化, 不写内部实现; 只有一个竖线, 不带图或别的列。
- CI `notes-gate` (`.github/workflows/notes-gate.yml`, 跑 base 分支的 `tools/notes_check.py`) 核: 有这一段, 1 到 3 条, 每条 `- ` 开头, 字数, 技术字眼 (反引号, `#编号`, 文件路径与斜杠, 提交类型前缀, 英文技术词, 切点 / 门禁 / 接口 等内部用语; 竖线不算), 功能区在表里。自测 `python3 tools/notes_check.py --self-test`。

## 数据从哪来

- 部署 (`.github/workflows/deploy.yml`) 时 `python3 tools/release_notes.py --web --out client/web/public/release-notes.json`: 经 gh 读全部合入的 PR 正文 (#1150 全量, 不截版数; 不依赖 squash 提交正文), 取全部条目, 只给一端的 (`安卓:` / `Web:`) 带 `side` (`android` / `web`), 两端解析时滤掉给另一端的; 按合入日 (UTC+8) 一天一版, 版本号是日期 (`2026.12.19`, 同一天多个 PR 并成一版), 新到旧; 每条 `{ area, text, kind, pr, merged }` (功能区认不出的归 `其他`, 种类按 PR 标题的 feat / fix / perf, 合入时间带 `+08:00`), 同一版同功能区同一句只留最新。没有 gh, 没联网或读不到时写空表 `{"versions": []}` (退出码 0, 原因打到 stderr), 不挡部署。自测 `python3 tools/release_notes.py --self-test`。
- Web 打开时取一次 `/release-notes.json` (静态资源, 不进 Worker; `core/release-notes.ts`), 协议 `parseReleaseFile` 读 (坏的条目跳过, #796 的旧格式 `{ items }` 当空), `core/release-notes-model.ts` 整理 (切点 `web.update.notes`, 自测 `release-notes.check.ts`): 按合入时间认没看过的条目, 仍按版本分块。
- 已看到的存本机 `aioa.notes.seen` (`{ at, prev }`: 看过的最晚合入时间与上一次, prev 给更新页标 `新`); #796 弹窗记的 `hx-notes-seen` (看过的最大 PR 号) 第一次读时搬过来, 老用户不再弹一遍。

## 对照 Multica

| | Multica | AIOA Web |
| --- | --- | --- |
| 入口 | 左栏底部 帮助 (?) 菜单里的 What's new, 没看过时菜单项尾标品牌色版本号 `v0.17.0`; 另有外链 Changelog | 头像行 ⚙ 菜单里的 更新动态 (#2549), 没看过时 ⚙ 上一个点, 菜单项尾标版本号; 新版本本来就自动弹窗, 不再常驻一行 |
| 首次提示 | 右下角卡组 (只发有配图的亮点, 每次会话一次, 等空闲时), 关掉算看过 | 居中弹窗 更新了什么 (没看过的每版一块), 关掉算看过 |
| 面板 / 页 | 400px 弹层: 每版一段 (`v版本 日期` + `New`), 段间分隔线; 底部 Full changelog; 公开 changelog 页左侧按月目录, 每版 New Features / Improvements / Bug Fixes | 独立页 `#/updates`: 左侧按月目录 (同 changelog 页), 右侧每版一块, 块内按功能区分组 (AIOA 是多功能区的个人 App, 按功能区比按种类好找), 种类写在每条前 |
| 数据 | 手写的 `releases.ts` (亮点, 多语言, 配图, 动作), 与 changelog 分开; 已看版本存服务端 | 合入 PR 正文的 `## 更新说明` 段, 部署时生成 `release-notes.json`; 已看版本存本机 (不新增 Worker 请求); 不带配图 |
