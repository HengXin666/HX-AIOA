# 插件界面: 组件目录, 插槽与写法

> 本文件由 `pnpm run gen:ui-docs` 从 `protocol/src/v1/ui-kit.ts` 与 `ui-slots.ts` 生成, 不要手改。设计见 `docs/design/ui-kit.md` (#214)。

> 想先看效果: 在插件市场装 **组件库** (`hengxin666.kit`), 打开 插件页面 → 组件库, 每个件都用假数据在你的设备与主题下真画一遍 (#219)。

## 先记住三条

1. 插件不写客户端代码, 也不手搓控件: 服务端插件用 `@hx-aioa/server/sdk` 的 `ui` 或 `recipes` 拼组件树, 两端用 AIOA Kit 的同名件画, 观感与主应用一致。
2. 要新位置或新页面, 在清单 `contributes.mounts` 挂到插槽; 标题, 图标, 背景, 品牌徽章都由宿主外框画, 插件只给内容。
3. 每个界面的单测调用 `@hx-aioa/server/testing` 的 `expectView(view, { slot })`; 手搓写法 (带色文字当提示, 拼字符串冒充字段, 连续文字当列表) 会让单测失败。

## 组件目录

每个件在两端的效果截图见 [plugin-ui/shots.md](https://github.com/HengXin666/HX-AIOA/blob/main/docs/api/plugin-ui/shots.md); 在应用里看, 装插件市场的 **组件库**。

| Kit 件 | 节点 | 什么时候用 | 不要这样用 |
| --- | --- | --- | --- |
| `KitPage` | 宿主外框 | 整页: 页头 (标题, 说明, 右上动作) 下面放内容; app.page 插槽的外框 | 页面里自己写大标题和背景 |
| `KitBackdrop` | 宿主外框 | 特色背景: 单色点阵, 只在页头, 边缘淡出 | 卡片, 列表, 弹层里用; 换成彩色或发光 |
| `KitAvatar` | 宿主外框 | 人, Agent, 群, 工作区 / 项目 / 域的头像: 真头像 > Agent 品牌 > 兜底 (认不出品牌的 Agent 是按种子选的内置二次元头像 animeAvatarIndex, 切点 ui.avatar.fallback; 人与非账号来源是人形 FACE_GLYPH; 群与工作区 / 项目 / 域是 PLACE_GLYPH); 一律圆形 | 首字, 别的人形 / 机器人 / 齿轮 / 文件夹图标, 灰圆当头像; 按哈希随机配吉祥物图 |
| `KitAvatarEdit` | 宿主外框 | 账号, 工作区, 项目, 域, 群, 发送者 / 成员的头像: 点开看大图 (能改时带更换), 长按直接更换; 设置页也用它 (docs/design/ui-spec/patterns/image.md) | 只在设置页才能换; 菜单里另放一个换头像入口; 自己拼选图与裁剪 |
| `KitImagePicker` | 宿主外框 | 唯一选图入口: 选图 → 本地裁剪 (头像 1:1 圆, 壁纸按屏幕, 消息图可跳过) → 压缩, 交出图片; 上传由调用方做 | 自己写 input file / Dropzone accept / GetContent / PickVisualMedia; 上传原图 |
| `KitImageViewer` | 宿主外框 | 看大图: 缩放, 拖动, 底部动作 (更换, 保存), 返回或点空白关闭 | 每个页面自己写一个看图层 |
| `KitAlbum` | 宿主外框 | 多张图排成宫格: 群相册一行四格; 消息里连着的几张图 (2 张并排, 3 到 4 张 2x2, 更多时第 4 格 +N), 说明写在格下, 还在取 / 取不到的占位也是一格; 点一格交给调用方用 KitImageViewer 左右翻 (docs/design/ui-spec/patterns/image.md) | 多张图逐张竖排; 页面自己拼 grid 缩略图; 点开只看一张不能翻 |
| `KitEntityHead` | 宿主外框 | 实体资料页头 (账号, 工作区, 项目, 群, 发送者 / 成员, Agent): 头像 + 名字 + 次行 (+ 标签, 右侧动作); 资料卡顶部与资料页顶部同一个件 (#535) | 页面里自己拼头像加粗名字; 同一种对象在不同页面画成不同的头 |
| `KitMenu` | 宿主外框 | 对象菜单: 安卓长按, Web 右键与行尾 ⋯ 打开同一份, 菜单项是数据 (一种对象一份), 贴着对象弹出 (docs/design/ui-spec/patterns/context-menu.md) | 页面自己挂 ContextMenu / DropdownMenu 指针锚点 / GlassMenu; 长按与 ⋯ 两份菜单; 同一种对象各页条目不同 |
| `KitBrandMark` | 宿主外框 | 品牌徽章 (HX 单色字标), 页头与空页 | 插件界面里画自己的 logo 冒充 |
| `KitBlock` | `section` | 一块区域卡片: 标题, 图标, 计数, 右上动作 | div 加边框拼卡片; 卡片套卡片 |
| `KitFold` | `section` | 次要信息折叠段: 一行标题加摘要, 点开看全部 (账号, 额度, 进度) | 次要信息常驻展开 |
| `KitTabs` | `tabs` | 页内标签页 (页内导航) | 用一排按钮或文字假装导航 |
| `KitStats` | `stats` | 一排数字格: 数字在上说明在下, 语义色只点在圆点上 | 一个界面放多排; 给数字上大色块 |
| `KitFacts` | `kv` | 横排的小事实 (标签 值), 行内次要数据 | 拼成一句 note 字符串 |
| `KitRowGroup` | `list` | 一组列表行 / 设置项的容器 (圆角板, 行间靠留白), 没有行时一句空态 | 自己画分隔线; 用 div 或 ItemGroup 另拼一组 |
| `KitRow` | `list` | 唯一的列表行与设置项 (#535): 行首图标或头像, 名称, 次行, 右侧当前值与标签, 尾部开关或 ⋯; 标签两端同一种胶囊 (#600): HX-UI Badge 描边 (中性边框, 正文色字) + 语义色圆点 (live 时跳动), 不用语义色淡底; 一行一种点法 (进下一层 / 弹菜单改值 / 就地展开); 插件里走势, 链接, 开关, 操作都在点开后, 行写了 pin 时至多 3 个操作常显 (Web 行尾, 安卓行下; 中性小按钮, 危险的先 KitConfirm; pin 行不再就地展开, #612) | 页面自己拼行 (Item, Row + 点击); 行里常驻一排按钮与长说明 |
| `KitTree` | `tree` | 分组树: 组头也是一行, 汇总放次行 | 用 section 嵌 section 假装树 |
| `KitNotice` | `banner` | 提示条: 出错, 需要登录, 额度用完 | 红色 text 当提示 |
| `KitQuiet` | `empty` | 空态: 图标 + 一句话说清为什么空, 可带次行说明与一个动作 (三态之一, patterns/states.md) | 灰色 text 当空态; 空白; 写 暂无数据 不说为什么 |
| `KitLoading` | 宿主外框 | 加载: 与内容同形的骨架行, 不留白 (#537) | 空白, 一行 加载中 文字, 整页转圈 |
| `KitError` | 宿主外框 | 读取失败: 红色图标, 标题, 原因原样, 重试 | 红色 text, 只弹 toast, 失败后留白或当空态显示 |
| `KitTopicRef` | 宿主外框 | 消息正文里 议题#号 (#1782; #1838 默认 分类 + 短标题): 主分类块 (预设 新增 / 改进 / 修复 / 调研 或自定义, 没打按标题前缀推断) + 状态图标 (进行中 topic accent, 已结 topic-done success, 放弃 topic 弱色加删除线) + 短标题 (去类型前缀, 取第一个分隔符前, 16 字省略), 不写号; 另有 分类点 / #号 + 标题 / 紧凑 / 文字链 可选; 点了进议题页, 悬停 (Web) / 长按 (安卓) 出 KitTopicRefCard; 看不到或不存在的号原样文字 | 认光秃 #数字; 看不到的议题画胶囊或露出标题; 为它轮询; 悬停或长按时请求 |
| `KitTopicRefCard` | 宿主外框 | 议题引用的悬停 / 长按卡 (#1838): 分类, 状态, 所在群, 完整标题 (去类型前缀), 议题#号, 打开与复制引用; 内容段 (目标 / 现在) 按外观设置, 只用本地已有的, 没有时 点一下加载 | 悬停或长按就去取议题内容; 露出看不到的议题 |
| `KitExtLink` | 宿主外框 | 消息正文里一条外部链接 (#1852): 内置字形图标 + 本机拆出的短名 (HX-AIOA #1836, topic-ref.ts:7, Durable Objects 文档, 未知站点 域名/路径) + 本机已有的标题 (打开过的 GitHub 页, 没有不补); 版式 胶囊 (默认) / 紧凑 / 文字链 / 原样网址 在外观里选; href 仍是原 URL, 悬停 (Web) / 长按 (安卓) 出 KitExtLinkCard; 自己的气泡里跟气泡字色 | 为了标题或图标发请求 (og:title, favicon, unfurl); 改消息里存的原 URL; 代码里的网址也画胶囊 |
| `KitExtLinkCard` | 宿主外框 | 外部链接的悬停 / 长按详情卡 (#1852): 短名, 原 URL, 站点, 类型, 仓库或路径, 本机标题与它来自哪, 打开与复制链接; 未知站点只有域名与路径 | 悬停或长按时请求网页; 编造本机没有的标题 |
| `KitSteps` | `progress` | 第 i / n 项的进度 | 文字写百分比 |
| `KitAgentCard` | `cards` | 一个干活的 Agent 一眼看全 (#612): 左侧色条 (series 取第几号系列色, 同一个对象用 viewSeriesOf(它的 id) 各处同色, 两端同一张 THEME_SERIES), 名字, 状态词 (在做 / 等待 / 空闲 / 已结束, 同一张表 VIEW_CARD_STATE), 新变化, 计划一行 "第 n 步 标题" + i/n 与细进度条, 检查点一行, 正在做, 最后错误, 小事实, 收起的原始时间线; 多张排成网格 | 用 section 套 list 拼 Agent 状态; 状态只靠颜色不写字; 时间线常驻展开 |
| `KitGroup` | `group` | 分组头 (#612): 图标, 组名, 标签, 一条细线, 右侧计数; 下面是这一组的内容, 不套卡片 (如按工作区分组的 Agent 卡片) | section (卡片) 里再放卡片; 用大号 text 当组名 |
| `KitRail` | `rail` | 时间线 (#612): 一条一行, 时刻, 类别色条, 内容, 右侧补充; 上次查看后的标 "新"; 默认露前几条, 其余点 "还有 n 条" | 用 table 或一串 text 当日志 |
| `KitChipList` | `chips` | 一排小片 (#612): 文件 (目录灰, 文件名在前), 标签; 放不下换行, 超过几个折成 +n; #2351 起一项可带数与动作 ({text, count, action, on}): 条目标签 "奇幻 518" 点了按标签筛选, on 标当前选中 | 页内只换一种视图的单选分段 (用 KitChips / KitSegment); 用逗号拼成一句; 数字拼进 text (写 count) |
| `KitAttention` | `attention` | 需要你看 (#612): 一条一行, 谁 · 什么事 (语义色圆点), 原文, 多久; 点一行去处理; 没有就整块不画 | 用 banner 一条条堆; 没事时也占一块写 暂无 |
| `KitDigest` | `digest` | 自上次查看以来 (#612): 一条横排, 几个计数 (有数才着色), 来自谁, 右侧 "全部标为已看"; 没有变化时一句话 | 拿 stats 一排大数字表达增量; 每张卡各放一个已看按钮 |
| `KitPoster` | `posters` | 媒体海报墙 (#909): 番剧, 书籍, 游戏, 搜索结果通用; 一张是 2:3 封面 (取不到画占位, 不塌版), 左上角标 (今日更新, 已完结), 标题两行截断, 次行 (评分, 放送日), 底部 "看到 i/n" + 细进度条, 点整张执行动作; quick 给了在卡片最下面常显一个全宽快捷按钮 (如看完下一集, #1069); 多张排成网格, 固定列宽 8rem 从左排 (卡片里, 分组里同尺寸), 窄屏至少 3 列, 同一行的封面, 标题, 次行, 进度, 快捷按钮上下对齐 (#2625); #2351 layout rail 一行横滑 (继续观看), rows 左封面右文字一张一行, 右下 aux 次按钮 (如选集) 与 quick 并排 (别的排法 aux 进菜单) | 用 image + list 拼海报; 封面里叠文字代替标题; 每张卡放一排按钮 (只许 quick, rows 再加一个 aux); 写死某种媒体的字段 |
| `KitHero` | `hero` (安卓待实现 #2351 u2) | 条目头 (#2351, Animeko 条目页): 封面压在模糊背景上, 标题, 次行 (年月), 至多 4 行元信息 ("连载至 37 · 预定全 24 话"), 标签, 评分 (同 KitRating) 与至多 3 个按钮 (收藏状态 menu); 只放在界面最前 | 用 image + text + kv 拼页头; 一个界面放多个; 放在列表或弹层里 |
| `KitRating` | `rating` (安卓待实现 #2351 u2) | 只读评分 (#2351): 大号分数 + 星级 (按 max 折成 5 颗), 评分人数, 排名, 我的评分; 点了执行 action (如打开打分弹层 form.sheet) | 用 text 写 "★ 7.7"; 拿它收用户打分 (用 stars 字段) |
| `KitSheet` | `sheet` (安卓待实现 #2351 u2) | 底部弹层 (#2351): 页上一个按钮 (label, icon), 点开安卓从底部弹出, Web 居中弹窗 (KitOverlay, Web 只做电脑宽度), 里面任意节点 (选集的集数格); 关掉回到原滚动位置 | 弹层里再开弹层; 只放一两句话 (直接放出来); 拿它做页面导航 (用 tabs 或 app.page 子页) |
| `KitCellGrid` | `grid` | 格子 (#942): 集数, 章节, 签到日; 一格一个短标签 (最多 4 字), 看过高亮 (主色填满), 待写回右上角色点, 未放送变淡, 点一格执行动作; 格子等宽按宽度排满, 手机一排约 6 到 7 格 | 用 actions 一排按钮代替; 用 chips 只显示不能点; 格子里放长文字或图标 |
| `KitBars` | `bars` | 柱状图 (#1259): 每天 / 每周的次数; 一个系列时高亮一格 (默认最后一格, 如今天) 别的变淡, 可带均值虚线; 多个系列 (至多 4 个) 堆叠带图例; 图上一行标题与合计, 图下一行说明; 横轴只标头, 中, 尾 | 用 stats 一排数字或 table 冒充走势; 页面自己拼 svg / recharts / Canvas 画柱; 用柱状图画比例 (用 progress) |
| `KitHeat` | `heat` | 热力格 (#1196): 每天的次数 (提交, 签到, 打卡); 一天一格, 一周一列周一在上, 按当段最大值分 4 档着色, 高亮一格 (默认最后一格, 如今天); 上方一行标题与合计, 下方一行说明与 少 ▢▢▢▢ 多 图例; 一整年时横向滚到最近 | 用 grid 格子或 table 冒充日历; 页面自己拼 svg / Canvas 画格子; 用热力格画比例或排名 (用 progress / bars) |
| `KitKanban` | `kanban` | 看板 (#1308): 一列一种状态 (待办, 进行中, 完成), 列头带计数, 卡片一行标题 + 次行; 可勾选完成, 点开, 移到别的列 (Web 拖拽, 两端卡片菜单 "移到…"); 手机横滑露出下一列的边, 电脑并排 | 用 tabs 每页一个 list 冒充看板; 用 table 的列当状态; 页面自己画拖拽 |
| `KitFlow` | `flow` | 依赖流 (#1104, 照 NextTodo): 事项加前置; 列表看法左侧轨道画依赖 (可做主色实线圈, 等待中轨道色虚线圈, 已完成主色实心对勾, 从可做出发的线主色), 列数超上限不画线; 关系图看法分层画布 (可做主色容器填充, 等待中白底描边, 已完成灰底划掉), 网点背景随平移缩放, 选中亮前后链其余变淡, 点 连线 依次点前置与后续加依赖, 连出环当场拒绝并列出环, 点连线确认后删除; 顶部 列表 | 关系图 分段 | 用 list 加文字 "等 2 项" 冒充依赖; 页面自己拼 svg 画关系; 颜色做装饰 (颜色只表示可做, 逾期, 今天到期) |
| `KitActions` | `actions` | 一排按钮, 主次与危险由 tone 定, 危险操作带确认 | 每行都放一排按钮 |
| `KitConfirm` | 宿主外框 | 二次确认与危险操作 (删除, 退出, 移出, 吊销, 清空): 标题 "动词 对象?", 说明只写后果, 取消在左, 同一个动词在右, danger 时变红 | window.confirm, 直接用 HX-UI ConfirmDialog 或 AlertDialog 自拼确认框, 确认键写 "确定"; 可撤销的操作弹确认 |
| `KitOverlay` | 宿主外框 | 弹窗与抽屉唯一入口: 标题, 说明, 内容, 底部 取消 + 主按钮; X, 遮罩, Esc, 安卓返回键都关, xOnly 只给误触代价高的流程 (#534 接入 Agent) (docs/design/ui-spec/patterns/overlay-nav.md) | 页面直接拼 HX-UI Dialog / Sheet 或安卓 Dialog / GlassDialog; 自定宽度与关闭方式; 第二个只能点 X 关的弹窗 |
| `KitForm` | `form` | 表单: 字段包在 Field 里, 底部动作 | 自己拼输入框与提交键 |
| `KitSegment` | 宿主外框 | 分段: 2 到 5 个互斥选项, 总有一个选中, 切换视图或一个值 (时间范围, 状态, 身份) | 一排按钮换颜色假装分段; 页内标签页 (用 KitTabs) 拿来选值; 选项多于 5 个或要 "全部" (用 KitChips) |
| `KitChips` | 宿主外框 | 一排筛选标签: 单选可再点回到 "全部", 或多选, 可带计数; 放不下横向滚动 | 手写一排按钮 / 标签拼筛选; 互斥且总有一个选中的切换 (用 KitSegment) |
| `KitPeoplePicker` | 宿主外框 | 找人: 按名字或用户名搜全部成员, 真头像, 多选, 选完给身份 | 页面自己拼搜索框 + 勾选列表; 让人手输用户名或 id |
| `KitText` | `text` | 一段说明文字, 三档字号 | 当标题, 提示, 列表或空态用 |
| `KitTable` | `table` | 真正的二维数据 (列不超过 6) | 单列或两列的表 (用 KitRow / KitFacts) |
| `KitMedia` | `image` | 一张图 (https): 固定比例框, 按原图分竖 2:3 宽 12rem / 横 16:9 最宽 40rem (不裁) / 方 12rem, 取到前同尺寸骨架, 点开看大图; 段的第一个节点是图且后面还有内容时排成左图右文 (窄容器上下排, #2625) | 图片里放文字代替界面 |
| `KitLink` | `link` | 一个外部链接 | 一串链接 (放进行的点开详情) |
| `KitInlineEdit` | 宿主外框 | 改名与改单个字段: 点名字原地变输入框, Enter / 失焦保存, Esc 取消, 失败留在框里报原因 (#535) | 弹对话框改名; 绕去设置页改; 自写输入框加保存键 |
| `kitToast` | 宿主外框 | 操作结果的轻量提示: 底部居中, 2 秒自动消失, 一句话 ("已保存" "已复制"); 失败写原因并带 "重试" (retry), 可撤销的操作带 "撤销" (undo) (#549, docs/design/ui-spec/patterns/feedback.md) | 页面直接引 sonner / Capsule / 系统 Toast; 按钮旁写一行字当反馈; 表单字段错误弹 toast (写在字段下方) |
| `KitCopy` | 宿主外框 | 唯一复制按钮: 图标 + 可选文字, 点了图标变对勾, 文字变 "已复制" 1.5 秒, 不另弹 toast, 复制失败才 toast 原因; field 是只读等宽框 + 右侧复制 (命令, 链接, 邀请码), 复制成功时 KitGlow 流光扫过一次, 不变边色; 菜单项里的复制用同文件的 kitCopy, 没有按钮可变, 那里才 toast (#549 #572 #577) | 页面直接调 navigator.clipboard / ClipboardManager; 复制了没反馈或各写各的文案与图标 |
| `KitGlow` | 宿主外框 | 流光着色 (#577): 一道柔和的渐变光扫过一块内容, 浅色主题深色内容, 深色主题浅色内容染上令牌色, 底色不变; 常驻 / 悬停 (安卓按住) / 一次性 (play 变大扫一次); 混合着色 (blend) 或文字高光 (ink, 只染字, 放在任何底上, 如 Agent 的 思考中); 系统减弱动效时不出光 (docs/design/ui-spec/patterns/glow.md) | 页面或别的件直接写混合模式 / 自造扫光 (渐变字加动画, keyframes 动 background-position, 动画渐变画笔写字) / 用 HX-UI 的 WorkingIndicator 与 shimmer; 为某一处单独调颜色或速度; 一屏多于一处装饰性常驻 |
| `KitWorkingRing` | 宿主外框 (待实现 Web 已有 (kit/working-ring.tsx), 安卓同名件下一片 (#581)) | Agent 工作中: 包住圆形头像, 外圈一道令牌色 (info / chart-4 / chart-3) 渐变环 2.6 秒转一圈 (presence.md R.spin 头像环), 36px 及以上右上角三个跳点; 系统减弱动效时环静止, 点不跳 (#581) | 页面里写 conic-gradient / sweepGradient 加旋转动画, 写死十六进制环色; 人物上下晃 (bob); 为某一处单独调环色或速度 |
| `KitMetric` | `metric` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 指标卡: 标签, 大号值 + 单位, 变化徽章, 小走势, 一行说明; 一个数字一张 | 一排多个小数字 (用 stats); 值里拼单位与涨跌 |
| `KitMeter` | `meter` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 计量条: 0 到 max 的占用 (额度, 磁盘, 进度百分比), 可分几段各带语气 | 第 i / n 项的进度 (用 progress); 文字写百分比 |
| `KitBadge` | `status` `badges` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 状态与一组标签: 语气圆点 + 字 (live 跳动), 可带一句说明; 胶囊同 KitRow 标签 | 带色 text 当状态; 标签拼进标题 |
| `KitSegmentView` | `segmented` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 插件界面里的分段: 2 到 6 个互斥选项, 选了就提交 (同 auto 表单), 可带图标与计数; 宿主件 KitSegment 的节点入口 | 一排按钮换颜色假装分段; 页内导航 (用 tabs) |
| `KitKbd` | `kbd` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 快捷键: 一组键帽 (⌘ K), 可带说明 | 用 text 写 Ctrl+K |
| `KitCode` | `code` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 代码块: 等宽, 语言标, 标题, 超过 maxLines 折叠, 右上复制 (同 KitCopy) | 代码拼进 text; 自己画复制按钮 |
| `KitCopyView` | `copy` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 一个可复制的值: 标签 + 只读等宽框 + 复制, mask 时打码 (令牌, 地址); 宿主件 KitCopy 的节点入口 | 把密钥明文写进 kv; 自己画复制按钮 |
| `KitTimeline` | `timeline` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 通用时间线: 时刻, 图标或语气点, 标题, 说明, 谁; 默认露前几条 | Agent 动态日志 (用 rail); 用 list 假装时间线 |
| `KitStepList` | `steps` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 步骤清单: 完成 / 进行中 / 待办 / 出错四态, 一步一行带说明 | 用 list 加标签拼步骤; 只写 i / n (用 progress) |
| `KitAvatars` | `avatars` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 头像组: 按账号 uid 取真头像 (取不到画兜底), 叠排, 超出 +n, 可带一句说明 | 收任意图片地址当头像; 名字拼成一句 |
| `KitChart` | `chart` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 折线 / 面积 / 柱 / 饼 / 环图: 标签, 至多 6 个系列 (series 取系列色), 单位; 与消息里的 chart 围栏同一份 spec | 每天的次数 (用 bars); 表格里的大量数字画成图 |
| `KitMarkdown` | `md` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 一段 Markdown 正文 (至多 8000 字): 关掉原生 HTML, 链接走 KitLink 规则 | 标题与列表拼成多段 text; 塞 HTML |
| `KitToolbar` | `toolbar` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 工具条: 搜索框, 一个分段, 至多 6 个动作, 一行排在内容上方 | 每个区块各放一排按钮; 页内导航 (用 tabs) |
| `KitColumns` | `columns` (安卓待实现 A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉) | 宽屏并排 2 或 3 列 (Web 桌面, 安卓平板与横屏), 窄屏与手机竖排 | 用 table 排版; 列里再套列 |
| `KitNameDialog` | 宿主外框 | 新建时取名 (还没有名字可点): 一个输入框一个主键, 与 KitInlineEdit 同一套提交规则 | 拿它改已有的名字 (用 KitInlineEdit) |

## 服务端插件里怎么写

```ts
import { defineServerPlugin, recipes, ui, type ViewArgs } from "@hx-aioa/server/sdk";
import manifest from "../plugin.json";

export default defineServerPlugin({
  id: "<作者>.<名字>",
  manifest,
  create: (ctx) => new MyService(ctx),
  views: {
    "<作者>.<名字>.page": {
      // at = { slot, ctx } 经插槽打开时才有; ctx 来自客户端, 只当本账号数据里的键用
      render: (svc, uid, ctx, at) => recipes.listPage({ rows: svc.rows(uid), empty: "还没有内容" }),
      // args 是 ViewArgs (字符串, 数字或布尔); 不回 view 时宿主重画 render; 回 go (站内 #/ 或 https) 时两端照点链接那样跳过去 (#1311)
      act: async (svc, uid, call, args: ViewArgs, ctx, at) => ({ toast: "好了" }),
    },
  },
});
```

## 列表行的字段

| 字段 | 说明 |
| --- | --- |
| `id` | 行 id, 同一列表内唯一 (必填) |
| `title` | 名称 (必填) |
| `subtitle` | 次行; 有 note 时点开后才显示 |
| `note` | 次行的一句话说明 (不要拼数字, 数字放 facts) |
| `facts` | 次行的一排小事实 `[{ label, value, tone? }]`, 如史低, 目标价, 字数, 更新时间 (time) |
| `value / tone` | 右侧当前值与它的语义色 |
| `badges` | 右侧标签 `[{ text, tone?, live? }]`, 如 置顶, 到价, 已停用; `live` 圆点跳动, 表示正在进行 (如 Agent 在干活) |
| `dim` | 整行变淡 (停用的项) |
| `delta` | 变化 `{ text, tone? }`, 点开后显示 |
| `time` | 时刻 `{ at, fmt, label? }`, 点开后显示 |
| `spark` | 走势数组, 点开后画大图 |
| `links` | 链接 `[{ label, url }]`, 点开后显示 |
| `toggle` | 开关 `{ on, action }`, 点开后显示 |
| `actions` | 操作按钮, 点开后显示, 不超过 5 个 |
| `detail` | 点开后的一串节点 |
| `cover` | #2351: 行首缩略图 `{ url, shape? }`, shape `round` 圆形头像 (评价, 人) / `thumb` 方角 (默认, 时间表) / `poster` 2:3 小封面 |
| `stars` | #2351: 只读星级 `{ value, max? }` (评价列表), value 是 0 到 max (默认 10) 的数 |
| `pin` | 1.3 (#612): actions 常显 (Web 行尾, 安卓行下), 1 到 3 个, 中性小按钮, 危险的先 KitConfirm; pin 行不就地展开 (没有 ⌄), 不能再带 detail / links / toggle |

## 取值

- 语义色 tone: `default` `muted` `primary` `success` `warning` `danger` (没有别的颜色, 强调用 primary)。插件不能指定颜色, 只能给 tone; 每个 tone 落到哪个语义令牌见 `docs/api/theme.md` 的 tone 表, 两端同表。
- 时刻 fmt: `ago` `in` `clock` `date` `datetime` `span` (ago 多久前, in 多久后, 两端每秒走)。
- 表单字段 type: `text` `number` `select` `switch` `phone` `code` `textarea` `stars`。
- 清单 `clients` 写 `["android", "web"]`, `engines` 写 `{ "aioa": "^2", "android": ">=N", "web": ">=M" }`, N 与 M 不低于用到的插槽在能力表 (`CLIENT_CAPS.<端>.slots`) 登记的构建号; 目前已发布的最大构建号是 安卓 1689, Web 1254。

## 重点数字 kpi (铃铛数据道)

- 铃铛的 数据 道给每个数据来源一行小看板, 没有告警也显示。界面可以在 `ui.view(nodes, { kpi })` 写至多 4 格重点数字 `[{ label, value | time, tone?, delta?, spark? }]` (如 `{ label: "最低价", value: "¥1999", delta: ui.badge("↓ ¥100", "success") }`); 不写时客户端取第一组 stats, 再补前几行带 value 的列表行。
- 界面里 tone 为 warning / danger 的 banner 会作为这个来源的告警显示在小看板上 (采集登录失效, 出错); 不需要另写上报接口。

## 点了只换一块 (patch)

- 给会变的节点定 key (节点帮手的 `{ key }` 选项, 整个界面里唯一), 动作回 `{ patch: [ui.patch(key, 新节点 或 null)], toast }`: 两端按 key 原地换上 (null 删除), 不整页重画, 滚动, 折叠, 页签都留着; 端上找不到 key 就退回重取整页。
- 宿主只把 patch 交给动作请求带 `?patch=1` 的客户端 (Web, 安卓 #2283 之后的构建); 旧端由宿主重画整份界面再回, 插件不用分端。
- 海报 `menu` (至多 8 项): 安卓长按, Web 右键或卡角 ⋯ 打开, 执行时 args 加上 `poster: <海报 id>`; 动作 `pending` (至多 20 字): 点下到回包前按钮上显示的文案。

## 富节点, 乐观补丁与旧端降级 (#2351)

- `posters` 的 `layout`: `wall` 海报墙 (默认), `rail` 一行横滑 (继续观看), `rows` 左封面右文字的横卡; 海报 `aux` 是次按钮 (如 选集), rows 里与主色 `quick` 并排。`ui.posters(items, empty, { layout: "rows" })`。
- `hero` 条目头: `ui.hero(title, { cover, backdrop?, sub, facts, badges, rating, actions })`, 只放界面最前 (lint `hero-top`); `rating` 只读评分: `ui.rating(7.7, { count: 1796, rank: 617, mine: 8, action })`, score 不超过 max (默认 10)。
- `sheet` 底部弹层: `ui.sheet("选集", [ui.grid(cells)], { icon, title })`, 页上一个按钮, 点开安卓底部弹出, Web 居中弹窗; 弹层里不能再有 sheet 或 `form.sheet`。
- `chips` 项可为 `{ text, count?, action?, on? }`: 带数可点的筛选标签 ("悬疑 518"); 行可带 `cover` 与 `stars`; `actions` 写 `block: true` 时按钮占满一行。
- 动作 `optimistic`: 1 到 8 个补丁 `[ui.patch(key, 换上去的节点 或 null)]`, key 必须是本界面里的节点; 两端点下先套补丁再发请求, 回包 (新界面或 patch) 覆盖, 失败退回原样并 toast (切点 `ui.pview.optimistic`)。有它就不写 `pending` (lint `optimistic-pending`)。
- 界面 `cache: false`: 宿主不在本机存这份界面 (含敏感数据的页); 默认两端按 (账号, 插件, 界面, 插槽 ctx) 存上一份, 进页先画缓存, 再带 ETag 校对 (没变 304), 没缓存时画骨架 (KitLoading), 安卓下拉 / Web 页头刷新键重取 (切点 `ui.pview.cache`)。骨架与刷新是宿主行为, 不需要插件写字段。
- 旧端降级 (写死, 插件不用管): 客户端在界面, 动作与插槽请求上带 `?vf=` 列出画得了的能力 (`hero` `rating` `sheet` `rail` `rows` `aux` `chip` `cover` `stars` `block` `optimistic` `metric` `meter` `status` `badges` `segmented` `kbd` `code` `copy` `timeline` `steps` `avatars` `chart` `md` `toolbar` `columns` `head` `lead` `tabx` `emptyx` `facts` `pop` `ask` `toastx`); 没列的由宿主降级再下发: hero 退成单张海报加小事实与按钮的 section, rating 退成 kv (有 action 时加一排按钮), sheet 退成收起的 section, rail / rows 退成海报墙, aux 并进海报菜单, 带数标签退成 "悬疑 518" 文字, 行 stars 退成一格小事实, cover / block / optimistic 去掉; key 保留。`expectView` 同时核对降级后的界面合法 (hero 降级多一层 section, 别放太深)。
- 样例 `protocol/fixtures/plugin-view/media.json`: `view` 是插件给的, `legacy` 是旧端拿到的。
- 1.13 (`VIEW_SCHEMA`, 大版本仍是 1, 形状见 `plugin-view-v113.ts`): 新节点 `metric` `meter` `status` `badges` `segmented` `kbd` `code` `copy` `timeline` `steps` `avatars` `chart` `md` `toolbar` `columns`; section 加 `icon badge count actions (≤3) menu`, 行加 `lead ({icon} / {avatar: {uid?, name}} / {dot}) meta kbd`, 页签加 `icon count`, empty 加 `title icon action`, kv 加 `layout` 与格子 `copy`, 动作加 `ask` (确认框对象形, 与 confirm 二选一) 与 `pop` (只读弹出内容), 回包加 `tone undo`。旧端降级: metric 退成 stats 一格, meter 退成 progress, status 退成 text, badges / avatars 退成 chips, segmented 退成自动提交的下拉表单 (同一个字段名), kbd / code / md 退成 text, copy 退成 kv (mask 打码), timeline 退成 rail, steps 退成 list, chart 退成 table, toolbar / columns 退成 section; section 头部动作挪到段尾一排按钮, ask 退成问句 confirm, lead / pop / layout 去掉。样例 `protocol/fixtures/plugin-view/v113.json` (坏样例 `v113-bad.json`)。

## 写法示例

- `section`: `ui.section("账号", [ui.kv([ui.cell("在用", "a1")])], { fold: true, summary: "a1 在用" })`。
- `tabs`: `ui.tabs([ui.tab("all", "全部", [ui.list(rows)]), ui.tab("hit", "到价", [ui.list(hits)], "3")])`。
- `stats`: `ui.stats([ui.cell("监控", "12 项"), ui.cell("降价", "3 项", "success")])`。
- `kv`: `ui.kv([ui.cell("间隔", "每 3 小时"), { label: "更新", time: ui.time(at, "ago") }])`。
- `list`: `ui.list([{ id, title, subtitle, value: "¥1999", delta: ui.badge("↓ ¥100", "success"), facts: [ui.cell("史低", "¥1899")], detail: [...] }], "还没有项目")`。
- `tree`: `ui.tree([{ id: "g:显卡", title: "显卡", summary: [ui.cell("最低", "¥1999")], rows }], "还没有项目")`。
- `banner`: `ui.banner("danger", "登录失效, 重新登录后继续", { title: "账号", action: ui.action("login", "去登录") })`。
- `empty`: `ui.empty("今天没有降价")`。
- `progress`: `ui.progress(3, 12, { label: "正在查 5090", live: true })`。
- `actions`: `ui.actions([ui.action("add", "添加", { tone: "primary", icon: "plus" })])`。
- `form`: `ui.form("login", [{ name: "phone", label: "手机号", type: "phone" }], [ui.action("send", "发验证码")])`。
- `text`: `ui.text("每项至少间隔 3 小时查一次", { tone: "muted", size: "s" })`。
- `table`: `ui.table(["商城", "价格", "店铺"], rows)`。
- `image`: `ui.image("https://...", "说明")`。
- `link`: `ui.link("商品页", "https://...")`。

整页先用模板: `recipes.listPage` (列表页), `recipes.board` (分组看板), `recipes.status` (插件详情状态段), `recipes.glance` (总览卡片)。

## 插槽

| 插槽 | 位置 | 外框 | 默认显示 | 每插件上限 | 收哪些节点 | 其它 |
| --- | --- | --- | --- | --- | --- | --- |
| `space.panel` | 插件空间面板 | block | 是 | 64 | 全部 | - |
| `app.page` | 独立页面 | page | 是 | 3 | 全部 | ctx: path |
| `overview.card` | 总览卡片 | block | 用户添加后 | 3 | stats list banner empty kv progress bars heat metric chart | 至多 5 行, 刷新不快于 60 秒 |
| `plugin.detail` | 插件详情状态段 | fold | 是 | 1 | 全部 | - |
| `host.detail` | 主机详情 | block | 是 | 1 | stats list banner empty kv progress bars heat metric chart | 至多 5 行, ctx: host |
| `res.detail` | 资源页详情 | block | 是 | 3 | stats list banner empty kv progress bars heat metric chart tabs section link actions | 至多 40 行 |
| `res.nav` | 资源子项 | page | 是 | 4 | 全部 | - |
| `space.page` | 插件空间整页 | page | 是 | 1 | 全部 | - |
| `space.action` | 插件空间页头动作 | dialog | 是 | 4 | 全部 | - |
| `chat.message` | 消息下方 | block | 是 | 1 | section flow list chips empty | ctx: path |
| `repo.detail` | 仓库详情 | block | 是 | 1 | stats list banner empty kv progress bars heat metric chart tabs section | 至多 5 行, ctx: repo |

清单写法如下。

```json
"contributes": {
  "views": [{ "id": "<插件>.board", "title": "看板" }],
  "mounts": [{ "id": "<插件>.page", "slot": "app.page", "view": "<插件>.board", "title": "看板", "icon": "tag" }]
}
```

- `render(svc, uid, ctx, at)` 的 `at` 是 `{ slot, ctx }`: 经插槽打开时给, `ctx` 只有插槽登记过的键 (如 `app.page` 的 `path`); 它来自客户端, 只当本账号数据里的键用, 不当授权依据。
- 批量接口 `GET /api/v1/plugin-slot/{slot}` (可带 `plugin=` `only=`) 每项限时, 慢或出错只坏那一项; 界面诊断在插件详情页 (主账号可见)。
- 插槽要客户端支持: 能力表 `CLIENT_CAPS.<端>.slots` 登记了的构建号起才显示, 清单 `engines.<端>` 写不低于它。
- 插件的数据与界面不进底栏, 侧栏固定项; 总览卡片只在用户添加后出现; 挂载写 `pin: true` 的 overview.card 在安卓总览默认勾上 (用户可取消, 给原来端上一直显示的卡片用), Web 总览照旧由用户添加。
- 挂载写 `entry: false` 的 app.page 只作别处的子页 (跳转目标, 如总览与群里的待办看板, GitHub 页里的选择仓库): Web 侧栏插件栏与安卓 我的 → 插件 → 插件页面 不列入口, 站内地址照常打开; 插件自己已有空间或别处入口时用它, 免得插件栏出现重复或看不懂的入口 (#1738)。

## 跳转目标 open

通知与推送点开去哪, 两端同一形状 (协议 `protocol/src/v1/nav.ts`, 从 `@hx-aioa/server/sdk` 也能引 `NavTarget` / `navHref`), 类型如下。

```ts
type NavTarget = { to: "chat"; channel: string; seq?: number } | { to: "plugin"; plugin: string; path?: string[] } | { to: "agent-gui"; host: string; session: string } | { to: "url"; url: string };
```

- 发: 服务端插件用 `ctx.notify(uid, { text, title?, open?, route?, key?, live?, actions?, at? })` 往这个账号的本插件通知群发一条 (主人是插件群, 子号是自己的 `self:` 群), 推送走宿主。
- 例: `await ctx.notify(uid, { text: "回复好了", open: { to: "plugin", plugin: ctx.id, path: [gatewayId, accountId] } })`。
- 插件挂了多个 `app.page` 时, `path` 第一段写挂载 id 就直达那一页, 余下的段交给那一页。
- 宿主校验: `plugin` 目标只能是插件自己 (`ctx.id`), 否则抛错; `path` 至多 8 段, 每段至多 256 字; `url` 只收 https。
- 落地: 消息写 `data.open` 与 `data.url = navHref(open)` (旧客户端只认 url); Web Push payload 带 `open` 与 `url`; 小米推送 `payload` 是 JSON `{text, open, url}`; WxPusher 只有文字。
- Web 地址: chat `/#/c/<群>[/<seq>]`, plugin `/#/plugins/<插件 id>/<段...>` (各段 encodeURIComponent), agent-gui `/#/agent/gui/<主机>/<会话>`, url 原样; `parseNavHref` 反解。
- 收: 客户端按插件 id 先找它挂在 `app.page` 的页面 (余下的段同时当插槽 `ctx.path`), 再找它的组件空间 `widgets:<插件 id>`; 余下的段交给插件界面 (Web `onNavPath(插件 id, (path) => ...)`, `client/web/src/core/nav.ts`), 用完从地址去掉。`path` 来自客户端, 只当本账号数据里的键用, 不当授权依据。
- 聊天气泡上有 `data.open` 的消息显示 "打开" 按钮。

## 实时通知与通知按钮

持续变化的状态 (行程进度, 下载, 倒计时) 用一条原地更新的系统通知 (#223, 协议 `protocol/src/v1/live.ts`), 类型如下。

```ts
await ctx.notify(uid, { title: "车上 · 还有 3 站", text: "...", key: `trip:${id}`, live: { ongoing: true, progress: { value: 2, max: 5 }, until: eta, silent: true }, actions: [{ call: "stop", label: "结束行程", view: "main", style: "danger" }] });
```

- `key`: 同一个 key 的消息覆盖上一条 (群里只留最新), 安卓同一条通知原地更新; `live` 必须和 `key` 一起给。
- `live.ongoing`: 进行中安卓常驻 (划不掉); 结束时同一个 key 再发一条 `ongoing: false`, 否则通知一直挂着。`progress` 画进度条, `until` (毫秒时刻) 在状态栏倒数。
- `live.silent`: 这次更新不响不弹, 也不走离线推送 (只经长连); 只有阶段变化这类值得提醒的才不加。
- `actions`: 至多 3 个按钮, 点了安卓直接 `POST /api/v1/plugin-view/<插件>/<view>` 调 `call` (带 `args`), 等同在插件页点按钮, 不打开 App; 宿主校验 `view` 是本插件部署里有的界面, `call` 与 `args` 按界面动作的规则。
- 按钮也画在聊天气泡上 (安卓与 Web), 结果显示插件动作回的 `toast`; 不带 `live` 的普通提醒有按钮时, 安卓单独弹一条带按钮的通知。
- `actions[].input`: 先在通知里输入一句 (安卓 RemoteInput, 值是输入框提示), 以 `form.text` 随动作提交 (插件 `act` 的 `args.text`); 这种按钮只在系统通知里有。
- `at` (毫秒时刻, 30 天内): 定时本机提醒, 手机收到就排本机闹钟, 到点才弹, 断网也弹; 发出时不响, 只走长连。改期用同一个 `key` 再发。
- `ctx.unnotify(uid, key)`: 撤掉那条 (换成删除), 各端删掉消息, 撤掉系统通知与还没到点的本机提醒。
- 安卓每个插件一个通知渠道 (插件 组下, 名字是插件名), 用户可在系统设置里按插件静音或改提醒方式。
- 桌面快捷方式: 清单 `commands` 里写了 `run` 的命令加 `"shortcut": true`, 安卓长按 App 图标就有这一项, 点了直接执行。
- 外部写入 `/events` 不能带 `live`, `remind` 与按钮的 `act` (会被丢掉); 旧客户端只当普通消息显示。

## 手搓检查 (lint) 的规则

`expectView` 把下面的告警当错误; 确有理由时按规则 id 豁免: `expectView(view, { allow: [{ rule: "wide-kv", why: "..." }] })`, 理由在审查时看。

| 规则 | 说明 |
| --- | --- |
| `loud-text` | 带色 text 当提示, 换成 banner |
| `big-title` | 大号 text 当标题, 标题交给 section 或插槽外框 |
| `packed-note` | note 里拼了几段数字, 拆成 facts |
| `row-actions` | 一行点开后操作太多, 少用的放进编辑界面 |
| `many-stats` | 同一层多排 stats, 合成一排或放进 section |
| `wide-kv` | kv 格子太多, 放进 fold 的 section |
| `table-cols` | table 列数不对, 一两列用 list 或 kv, 超过 6 列放不下 |
| `text-list` | 连续多段 text 当列表, 用 list |
| `fake-nav` | 一排导航按钮, 页内导航用 tabs |
| `icon` | 图标不在 UI_ICONS 里, 两端可能画不出来 |
| `hero-top` | hero 是页头, 只放在界面顶层最前 (前面只许有 banner) |
| `thin-sheet` | sheet 里只有一两段文字, 直接放出来或用 fold 的 section |
| `optimistic-pending` | 动作有 optimistic 就会立刻变, 不用再写 pending |

## 图标

清单, 挂载与动作的 `icon` 只用下面这些 Lucide 名, 两端都内置。

```text
activity alarm-clock archive bell bot calendar-days check circle-check clock code-xml cpu download external-link eye file-text flame folder gauge git-branch git-pull-request github globe hard-drive image inbox key-round layers layout-dashboard lightbulb link list-checks mail megaphone message-square monitor palette pencil plug plus puzzle refresh-cw search send server settings shield-check sliders-horizontal sparkles square-kanban star tag terminal trash-2 user users
```
