import type { ViewNodeType } from "./plugin-view";

// AIOA Kit 组件目录 (#214), 唯一真源: 主应用页面与插件界面用同一批件, 两端同名同义。
// Web 从 client/web/src/ui/kit 导出, 安卓在 client/android/ui 的 kit 包里同名 @Composable;
// tools/check-kit.ts 核对两端都有, pnpm run gen:ui-docs 由它生成 docs/api/plugin-ui.md 与 skill 的 references/ui.md。
export type KitEntry = {
  // 两端导出的名字 (都带 Kit 前缀, 搜一个名字就能找到两端实现)
  name: string;
  use: string;
  avoid: string;
  // 对应的插件界面节点; 空数组表示只给宿主外框用, 插件碰不到
  nodes: readonly ViewNodeType[];
  // 已定契约, 两端还没实现 (写明 issue); check:kit 暂不核对两端, 实现后删掉这一项
  planned?: string;
  // 一端已实现, 另一端还没 (键是没做的端, 值写 issue); check:kit 只核对做了的那端, 两端齐了才进画廊与截图, 做完删掉
  todo?: Partial<Record<"web" | "android", string>>;
};

/** 两端都做好了 (画廊样例与截图只收这些)。 */
export const kitBuilt = (k: KitEntry): boolean => !k.planned && !k.todo;
/** 这一端做好了 (check:kit 按端核对)。 */
export const kitBuiltOn = (k: KitEntry, end: "web" | "android"): boolean => !k.planned && !k.todo?.[end];

export const UI_KIT: readonly KitEntry[] = [
  { name: "KitPage", use: "整页: 页头 (标题, 说明, 右上动作) 下面放内容; app.page 插槽的外框", avoid: "页面里自己写大标题和背景", nodes: [] },
  { name: "KitBackdrop", use: "特色背景: 单色点阵, 只在页头, 边缘淡出", avoid: "卡片, 列表, 弹层里用; 换成彩色或发光", nodes: [] },
  { name: "KitAvatar", use: "人, Agent, 群, 工作区 / 项目 / 域的头像: 真头像 > Agent 品牌 > 兜底 (认不出品牌的 Agent 是按种子选的内置二次元头像 animeAvatarIndex, 切点 ui.avatar.fallback; 人与非账号来源是人形 FACE_GLYPH; 群与工作区 / 项目 / 域是 PLACE_GLYPH); 一律圆形", avoid: "首字, 别的人形 / 机器人 / 齿轮 / 文件夹图标, 灰圆当头像; 按哈希随机配吉祥物图", nodes: [] },
  { name: "KitAvatarEdit", use: "账号, 工作区, 项目, 域, 群, 发送者 / 成员的头像: 点开看大图 (能改时带更换), 长按直接更换; 设置页也用它 (docs/design/ui-spec/patterns/image.md)", avoid: "只在设置页才能换; 菜单里另放一个换头像入口; 自己拼选图与裁剪", nodes: [] },
  { name: "KitImagePicker", use: "唯一选图入口: 选图 → 本地裁剪 (头像 1:1 圆, 壁纸按屏幕, 消息图可跳过) → 压缩, 交出图片; 上传由调用方做", avoid: "自己写 input file / Dropzone accept / GetContent / PickVisualMedia; 上传原图", nodes: [] },
  { name: "KitImageViewer", use: "看大图: 缩放, 拖动, 底部动作 (更换, 保存), 返回或点空白关闭", avoid: "每个页面自己写一个看图层", nodes: [] },
  { name: "KitAlbum", use: "多张图排成宫格: 群相册一行四格; 消息里连着的几张图 (2 张并排, 3 到 4 张 2x2, 更多时第 4 格 +N), 说明写在格下, 还在取 / 取不到的占位也是一格; 点一格交给调用方用 KitImageViewer 左右翻 (docs/design/ui-spec/patterns/image.md)", avoid: "多张图逐张竖排; 页面自己拼 grid 缩略图; 点开只看一张不能翻", nodes: [] },
  { name: "KitEntityHead", use: "实体资料页头 (账号, 工作区, 项目, 群, 发送者 / 成员, Agent): 头像 + 名字 + 次行 (+ 标签, 右侧动作); 资料卡顶部与资料页顶部同一个件 (#535)", avoid: "页面里自己拼头像加粗名字; 同一种对象在不同页面画成不同的头", nodes: [] },
  { name: "KitMenu", use: "对象菜单: 安卓长按, Web 右键与行尾 ⋯ 打开同一份, 菜单项是数据 (一种对象一份), 贴着对象弹出 (docs/design/ui-spec/patterns/context-menu.md)", avoid: "页面自己挂 ContextMenu / DropdownMenu 指针锚点 / GlassMenu; 长按与 ⋯ 两份菜单; 同一种对象各页条目不同", nodes: [] },
  { name: "KitBrandMark", use: "品牌徽章 (HX 单色字标), 页头与空页", avoid: "插件界面里画自己的 logo 冒充", nodes: [] },
  { name: "KitBlock", use: "一块区域卡片: 标题, 图标, 计数, 右上动作", avoid: "div 加边框拼卡片; 卡片套卡片", nodes: ["section"] },
  { name: "KitFold", use: "次要信息折叠段: 一行标题加摘要, 点开看全部 (账号, 额度, 进度)", avoid: "次要信息常驻展开", nodes: ["section"] },
  { name: "KitTabs", use: "页内标签页 (页内导航)", avoid: "用一排按钮或文字假装导航", nodes: ["tabs"] },
  { name: "KitStats", use: "一排数字格: 数字在上说明在下, 语义色只点在圆点上", avoid: "一个界面放多排; 给数字上大色块", nodes: ["stats"] },
  { name: "KitFacts", use: "横排的小事实 (标签 值), 行内次要数据", avoid: "拼成一句 note 字符串", nodes: ["kv"] },
  { name: "KitRowGroup", use: "一组列表行 / 设置项的容器 (圆角板, 行间靠留白), 没有行时一句空态", avoid: "自己画分隔线; 用 div 或 ItemGroup 另拼一组", nodes: ["list"] },
  { name: "KitRow", use: "唯一的列表行与设置项 (#535): 行首图标或头像, 名称, 次行, 右侧当前值与标签, 尾部开关或 ⋯; 标签两端同一种胶囊 (#600): HX-UI Badge 描边 (中性边框, 正文色字) + 语义色圆点 (live 时跳动), 不用语义色淡底; 一行一种点法 (进下一层 / 弹菜单改值 / 就地展开); 插件里走势, 链接, 开关, 操作都在点开后, 行写了 pin 时至多 3 个操作常显 (Web 行尾, 安卓行下; 中性小按钮, 危险的先 KitConfirm; pin 行不再就地展开, #612)", avoid: "页面自己拼行 (Item, Row + 点击); 行里常驻一排按钮与长说明", nodes: ["list"] },
  { name: "KitTree", use: "分组树: 组头也是一行, 汇总放次行", avoid: "用 section 嵌 section 假装树", nodes: ["tree"] },
  { name: "KitNotice", use: "提示条: 出错, 需要登录, 额度用完", avoid: "红色 text 当提示", nodes: ["banner"] },
  { name: "KitQuiet", use: "空态: 图标 + 一句话说清为什么空, 可带次行说明与一个动作 (三态之一, patterns/states.md)", avoid: "灰色 text 当空态; 空白; 写 暂无数据 不说为什么", nodes: ["empty"] },
  { name: "KitLoading", use: "加载: 与内容同形的骨架行, 不留白 (#537)", avoid: "空白, 一行 加载中 文字, 整页转圈", nodes: [] },
  { name: "KitError", use: "读取失败: 红色图标, 标题, 原因原样, 重试", avoid: "红色 text, 只弹 toast, 失败后留白或当空态显示", nodes: [] },
  { name: "KitTopicRef", use: "消息正文里 议题#号 (#1782; #1838 默认 分类 + 短标题): 主分类块 (预设 新增 / 改进 / 修复 / 调研 或自定义, 没打按标题前缀推断) + 状态图标 (进行中 topic accent, 已结 topic-done success, 放弃 topic 弱色加删除线) + 短标题 (去类型前缀, 取第一个分隔符前, 16 字省略), 不写号; 另有 分类点 / #号 + 标题 / 紧凑 / 文字链 可选; 点了进议题页, 悬停 (Web) / 长按 (安卓) 出 KitTopicRefCard; 看不到或不存在的号原样文字", avoid: "认光秃 #数字; 看不到的议题画胶囊或露出标题; 为它轮询; 悬停或长按时请求", nodes: [] },
  { name: "KitTopicRefCard", use: "议题引用的悬停 / 长按卡 (#1838): 分类, 状态, 所在群, 完整标题 (去类型前缀), 议题#号, 打开与复制引用; 内容段 (目标 / 现在) 按外观设置, 只用本地已有的, 没有时 点一下加载", avoid: "悬停或长按就去取议题内容; 露出看不到的议题", nodes: [] },
  { name: "KitExtLink", use: "消息正文里一条外部链接 (#1852): 内置字形图标 + 本机拆出的短名 (HX-AIOA #1836, topic-ref.ts:7, Durable Objects 文档, 未知站点 域名/路径) + 本机已有的标题 (打开过的 GitHub 页, 没有不补); 版式 胶囊 (默认) / 紧凑 / 文字链 / 原样网址 在外观里选; href 仍是原 URL, 悬停 (Web) / 长按 (安卓) 出 KitExtLinkCard; 自己的气泡里跟气泡字色", avoid: "为了标题或图标发请求 (og:title, favicon, unfurl); 改消息里存的原 URL; 代码里的网址也画胶囊", nodes: [] },
  { name: "KitExtLinkCard", use: "外部链接的悬停 / 长按详情卡 (#1852): 短名, 原 URL, 站点, 类型, 仓库或路径, 本机标题与它来自哪, 打开与复制链接; 未知站点只有域名与路径", avoid: "悬停或长按时请求网页; 编造本机没有的标题", nodes: [] },
  { name: "KitSteps", use: "第 i / n 项的进度", avoid: "文字写百分比", nodes: ["progress"] },
  { name: "KitAgentCard", use: "一个干活的 Agent 一眼看全 (#612): 左侧色条 (series 取第几号系列色, 同一个对象用 viewSeriesOf(它的 id) 各处同色, 两端同一张 THEME_SERIES), 名字, 状态词 (在做 / 等待 / 空闲 / 已结束, 同一张表 VIEW_CARD_STATE), 新变化, 计划一行 \"第 n 步 标题\" + i/n 与细进度条, 检查点一行, 正在做, 最后错误, 小事实, 收起的原始时间线; 多张排成网格", avoid: "用 section 套 list 拼 Agent 状态; 状态只靠颜色不写字; 时间线常驻展开", nodes: ["cards"] },
  { name: "KitGroup", use: "分组头 (#612): 图标, 组名, 标签, 一条细线, 右侧计数; 下面是这一组的内容, 不套卡片 (如按工作区分组的 Agent 卡片)", avoid: "section (卡片) 里再放卡片; 用大号 text 当组名", nodes: ["group"] },
  { name: "KitRail", use: "时间线 (#612): 一条一行, 时刻, 类别色条, 内容, 右侧补充; 上次查看后的标 \"新\"; 默认露前几条, 其余点 \"还有 n 条\"", avoid: "用 table 或一串 text 当日志", nodes: ["rail"] },
  { name: "KitChipList", use: "一排小片 (#612): 文件 (目录灰, 文件名在前), 标签; 放不下换行, 超过几个折成 +n; #2351 起一项可带数与动作 ({text, count, action, on}): 条目标签 \"奇幻 518\" 点了按标签筛选, on 标当前选中", avoid: "页内只换一种视图的单选分段 (用 KitChips / KitSegment); 用逗号拼成一句; 数字拼进 text (写 count)", nodes: ["chips"] },
  { name: "KitAttention", use: "需要你看 (#612): 一条一行, 谁 · 什么事 (语义色圆点), 原文, 多久; 点一行去处理; 没有就整块不画", avoid: "用 banner 一条条堆; 没事时也占一块写 暂无", nodes: ["attention"] },
  { name: "KitDigest", use: "自上次查看以来 (#612): 一条横排, 几个计数 (有数才着色), 来自谁, 右侧 \"全部标为已看\"; 没有变化时一句话", avoid: "拿 stats 一排大数字表达增量; 每张卡各放一个已看按钮", nodes: ["digest"] },
  { name: "KitPoster", use: "媒体海报墙 (#909): 番剧, 书籍, 游戏, 搜索结果通用; 一张是 2:3 封面 (取不到画占位, 不塌版), 左上角标 (今日更新, 已完结), 标题两行截断, 次行 (评分, 放送日), 底部 \"看到 i/n\" + 细进度条, 点整张执行动作; quick 给了在卡片最下面常显一个全宽快捷按钮 (如看完下一集, #1069); 多张排成网格, 固定列宽 8rem 从左排 (卡片里, 分组里同尺寸), 窄屏至少 3 列, 同一行的封面, 标题, 次行, 进度, 快捷按钮上下对齐 (#2625); #2351 layout rail 一行横滑 (继续观看), rows 左封面右文字一张一行, 右下 aux 次按钮 (如选集) 与 quick 并排 (别的排法 aux 进菜单)", avoid: "用 image + list 拼海报; 封面里叠文字代替标题; 每张卡放一排按钮 (只许 quick, rows 再加一个 aux); 写死某种媒体的字段", nodes: ["posters"] },
  { name: "KitHero", use: "条目头 (#2351, Animeko 条目页): 封面压在模糊背景上, 标题, 次行 (年月), 至多 4 行元信息 (\"连载至 37 · 预定全 24 话\"), 标签, 评分 (同 KitRating) 与至多 3 个按钮 (收藏状态 menu); 只放在界面最前", avoid: "用 image + text + kv 拼页头; 一个界面放多个; 放在列表或弹层里", nodes: ["hero"], todo: { android: "#2351 u2" } },
  { name: "KitRating", use: "只读评分 (#2351): 大号分数 + 星级 (按 max 折成 5 颗), 评分人数, 排名, 我的评分; 点了执行 action (如打开打分弹层 form.sheet)", avoid: "用 text 写 \"★ 7.7\"; 拿它收用户打分 (用 stars 字段)", nodes: ["rating"], todo: { android: "#2351 u2" } },
  { name: "KitSheet", use: "底部弹层 (#2351): 页上一个按钮 (label, icon), 点开安卓从底部弹出, Web 居中弹窗 (KitOverlay, Web 只做电脑宽度), 里面任意节点 (选集的集数格); 关掉回到原滚动位置", avoid: "弹层里再开弹层; 只放一两句话 (直接放出来); 拿它做页面导航 (用 tabs 或 app.page 子页)", nodes: ["sheet"], todo: { android: "#2351 u2" } },
  { name: "KitCellGrid", use: "格子 (#942): 集数, 章节, 签到日; 一格一个短标签 (最多 4 字), 看过高亮 (主色填满), 待写回右上角色点, 未放送变淡, 点一格执行动作; 格子等宽按宽度排满, 手机一排约 6 到 7 格", avoid: "用 actions 一排按钮代替; 用 chips 只显示不能点; 格子里放长文字或图标", nodes: ["grid"] },
  { name: "KitBars", use: "柱状图 (#1259): 每天 / 每周的次数; 一个系列时高亮一格 (默认最后一格, 如今天) 别的变淡, 可带均值虚线; 多个系列 (至多 4 个) 堆叠带图例; 图上一行标题与合计, 图下一行说明; 横轴只标头, 中, 尾", avoid: "用 stats 一排数字或 table 冒充走势; 页面自己拼 svg / recharts / Canvas 画柱; 用柱状图画比例 (用 progress)", nodes: ["bars"] },
  { name: "KitHeat", use: "热力格 (#1196): 每天的次数 (提交, 签到, 打卡); 一天一格, 一周一列周一在上, 按当段最大值分 4 档着色, 高亮一格 (默认最后一格, 如今天); 上方一行标题与合计, 下方一行说明与 少 ▢▢▢▢ 多 图例; 一整年时横向滚到最近", avoid: "用 grid 格子或 table 冒充日历; 页面自己拼 svg / Canvas 画格子; 用热力格画比例或排名 (用 progress / bars)", nodes: ["heat"] },
  { name: "KitKanban", use: "看板 (#1308): 一列一种状态 (待办, 进行中, 完成), 列头带计数, 卡片一行标题 + 次行; 可勾选完成, 点开, 移到别的列 (Web 拖拽, 两端卡片菜单 \"移到…\"); 手机横滑露出下一列的边, 电脑并排", avoid: "用 tabs 每页一个 list 冒充看板; 用 table 的列当状态; 页面自己画拖拽", nodes: ["kanban"] },
  { name: "KitFlow", use: "依赖流 (#1104, 照 NextTodo): 事项加前置; 列表看法左侧轨道画依赖 (可做主色实线圈, 等待中轨道色虚线圈, 已完成主色实心对勾, 从可做出发的线主色), 列数超上限不画线; 关系图看法分层画布 (可做主色容器填充, 等待中白底描边, 已完成灰底划掉), 网点背景随平移缩放, 选中亮前后链其余变淡, 点 连线 依次点前置与后续加依赖, 连出环当场拒绝并列出环, 点连线确认后删除; 顶部 列表 | 关系图 分段", avoid: "用 list 加文字 \"等 2 项\" 冒充依赖; 页面自己拼 svg 画关系; 颜色做装饰 (颜色只表示可做, 逾期, 今天到期)", nodes: ["flow"] },
  { name: "KitActions", use: "一排按钮, 主次与危险由 tone 定, 危险操作带确认", avoid: "每行都放一排按钮", nodes: ["actions"] },
  { name: "KitConfirm", use: "二次确认与危险操作 (删除, 退出, 移出, 吊销, 清空): 标题 \"动词 对象?\", 说明只写后果, 取消在左, 同一个动词在右, danger 时变红", avoid: "window.confirm, 直接用 HX-UI ConfirmDialog 或 AlertDialog 自拼确认框, 确认键写 \"确定\"; 可撤销的操作弹确认", nodes: [] },
  { name: "KitOverlay", use: "弹窗与抽屉唯一入口: 标题, 说明, 内容, 底部 取消 + 主按钮; X, 遮罩, Esc, 安卓返回键都关, xOnly 只给误触代价高的流程 (#534 接入 Agent) (docs/design/ui-spec/patterns/overlay-nav.md)", avoid: "页面直接拼 HX-UI Dialog / Sheet 或安卓 Dialog / GlassDialog; 自定宽度与关闭方式; 第二个只能点 X 关的弹窗", nodes: [] },
  { name: "KitForm", use: "表单: 字段包在 Field 里, 底部动作", avoid: "自己拼输入框与提交键", nodes: ["form"] },
  { name: "KitSegment", use: "分段: 2 到 5 个互斥选项, 总有一个选中, 切换视图或一个值 (时间范围, 状态, 身份)", avoid: "一排按钮换颜色假装分段; 页内标签页 (用 KitTabs) 拿来选值; 选项多于 5 个或要 \"全部\" (用 KitChips)", nodes: [] },
  { name: "KitChips", use: "一排筛选标签: 单选可再点回到 \"全部\", 或多选, 可带计数; 放不下横向滚动", avoid: "手写一排按钮 / 标签拼筛选; 互斥且总有一个选中的切换 (用 KitSegment)", nodes: [] },
  { name: "KitPeoplePicker", use: "找人: 按名字或用户名搜全部成员, 真头像, 多选, 选完给身份", avoid: "页面自己拼搜索框 + 勾选列表; 让人手输用户名或 id", nodes: [] },
  { name: "KitText", use: "一段说明文字, 三档字号", avoid: "当标题, 提示, 列表或空态用", nodes: ["text"] },
  { name: "KitTable", use: "真正的二维数据 (列不超过 6)", avoid: "单列或两列的表 (用 KitRow / KitFacts)", nodes: ["table"] },
  { name: "KitMedia", use: "一张图 (https): 固定比例框, 按原图分竖 2:3 宽 12rem / 横 16:9 最宽 40rem (不裁) / 方 12rem, 取到前同尺寸骨架, 点开看大图; 段的第一个节点是图且后面还有内容时排成左图右文 (窄容器上下排, #2625)", avoid: "图片里放文字代替界面", nodes: ["image"] },
  { name: "KitLink", use: "一个外部链接", avoid: "一串链接 (放进行的点开详情)", nodes: ["link"] },
  { name: "KitInlineEdit", use: "改名与改单个字段: 点名字原地变输入框, Enter / 失焦保存, Esc 取消, 失败留在框里报原因 (#535)", avoid: "弹对话框改名; 绕去设置页改; 自写输入框加保存键", nodes: [] },
  { name: "kitToast", use: "操作结果的轻量提示: 底部居中, 2 秒自动消失, 一句话 (\"已保存\" \"已复制\"); 失败写原因并带 \"重试\" (retry), 可撤销的操作带 \"撤销\" (undo) (#549, docs/design/ui-spec/patterns/feedback.md)", avoid: "页面直接引 sonner / Capsule / 系统 Toast; 按钮旁写一行字当反馈; 表单字段错误弹 toast (写在字段下方)", nodes: [] },
  { name: "KitCopy", use: "唯一复制按钮: 图标 + 可选文字, 点了图标变对勾, 文字变 \"已复制\" 1.5 秒, 不另弹 toast, 复制失败才 toast 原因; field 是只读等宽框 + 右侧复制 (命令, 链接, 邀请码), 复制成功时 KitGlow 流光扫过一次, 不变边色; 菜单项里的复制用同文件的 kitCopy, 没有按钮可变, 那里才 toast (#549 #572 #577)", avoid: "页面直接调 navigator.clipboard / ClipboardManager; 复制了没反馈或各写各的文案与图标", nodes: [] },
  { name: "KitGlow", use: "流光着色 (#577): 一道柔和的渐变光扫过一块内容, 浅色主题深色内容, 深色主题浅色内容染上令牌色, 底色不变; 常驻 / 悬停 (安卓按住) / 一次性 (play 变大扫一次); 混合着色 (blend) 或文字高光 (ink, 只染字, 放在任何底上, 如 Agent 的 思考中); 系统减弱动效时不出光 (docs/design/ui-spec/patterns/glow.md)", avoid: "页面或别的件直接写混合模式 / 自造扫光 (渐变字加动画, keyframes 动 background-position, 动画渐变画笔写字) / 用 HX-UI 的 WorkingIndicator 与 shimmer; 为某一处单独调颜色或速度; 一屏多于一处装饰性常驻", nodes: [] },
  { name: "KitWorkingRing", use: "Agent 工作中: 包住圆形头像, 外圈一道令牌色 (info / chart-4 / chart-3) 渐变环 2.6 秒转一圈 (presence.md R.spin 头像环), 36px 及以上右上角三个跳点; 系统减弱动效时环静止, 点不跳 (#581)", avoid: "页面里写 conic-gradient / sweepGradient 加旋转动画, 写死十六进制环色; 人物上下晃 (bob); 为某一处单独调环色或速度", nodes: [], planned: "Web 已有 (kit/working-ring.tsx), 安卓同名件下一片 (#581)" },
  { name: "KitMetric", use: "指标卡: 标签, 大号值 + 单位, 变化徽章, 小走势, 一行说明; 一个数字一张", avoid: "一排多个小数字 (用 stats); 值里拼单位与涨跌", nodes: ["metric"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitMeter", use: "计量条: 0 到 max 的占用 (额度, 磁盘, 进度百分比), 可分几段各带语气", avoid: "第 i / n 项的进度 (用 progress); 文字写百分比", nodes: ["meter"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitBadge", use: "状态与一组标签: 语气圆点 + 字 (live 跳动), 可带一句说明; 胶囊同 KitRow 标签", avoid: "带色 text 当状态; 标签拼进标题", nodes: ["status", "badges"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitSegmentView", use: "插件界面里的分段: 2 到 6 个互斥选项, 选了就提交 (同 auto 表单), 可带图标与计数; 宿主件 KitSegment 的节点入口", avoid: "一排按钮换颜色假装分段; 页内导航 (用 tabs)", nodes: ["segmented"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitKbd", use: "快捷键: 一组键帽 (⌘ K), 可带说明", avoid: "用 text 写 Ctrl+K", nodes: ["kbd"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitCode", use: "代码块: 等宽, 语言标, 标题, 超过 maxLines 折叠, 右上复制 (同 KitCopy)", avoid: "代码拼进 text; 自己画复制按钮", nodes: ["code"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitCopyView", use: "一个可复制的值: 标签 + 只读等宽框 + 复制, mask 时打码 (令牌, 地址); 宿主件 KitCopy 的节点入口", avoid: "把密钥明文写进 kv; 自己画复制按钮", nodes: ["copy"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitTimeline", use: "通用时间线: 时刻, 图标或语气点, 标题, 说明, 谁; 默认露前几条", avoid: "Agent 动态日志 (用 rail); 用 list 假装时间线", nodes: ["timeline"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitStepList", use: "步骤清单: 完成 / 进行中 / 待办 / 出错四态, 一步一行带说明", avoid: "用 list 加标签拼步骤; 只写 i / n (用 progress)", nodes: ["steps"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitAvatars", use: "头像组: 按账号 uid 取真头像 (取不到画兜底), 叠排, 超出 +n, 可带一句说明", avoid: "收任意图片地址当头像; 名字拼成一句", nodes: ["avatars"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitChart", use: "折线 / 面积 / 柱 / 饼 / 环图: 标签, 至多 6 个系列 (series 取系列色), 单位; 与消息里的 chart 围栏同一份 spec", avoid: "每天的次数 (用 bars); 表格里的大量数字画成图", nodes: ["chart"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitMarkdown", use: "一段 Markdown 正文 (至多 8000 字): 关掉原生 HTML, 链接走 KitLink 规则", avoid: "标题与列表拼成多段 text; 塞 HTML", nodes: ["md"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitToolbar", use: "工具条: 搜索框, 一个分段, 至多 6 个动作, 一行排在内容上方", avoid: "每个区块各放一排按钮; 页内导航 (用 tabs)", nodes: ["toolbar"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitColumns", use: "宽屏并排 2 或 3 列 (Web 桌面, 安卓平板与横屏), 窄屏与手机竖排", avoid: "用 table 排版; 列里再套列", nodes: ["columns"], todo: { android: "A2 已画 (kit/PluginViewV113.kt), 等 pnpm run kit:shots 两端截图后去掉" } },
  { name: "KitNameDialog", use: "新建时取名 (还没有名字可点): 一个输入框一个主键, 与 KitInlineEdit 同一套提交规则", avoid: "拿它改已有的名字 (用 KitInlineEdit)", nodes: [] },
];

export const KIT_NAMES: readonly string[] = UI_KIT.map((k) => k.name);

// 群与工作区 / 项目 / 域没设头像时的中性图形 (#457): 两端同一个 lucide 名, 画在琉璃圆里; 不配图, 不写首字。安卓 KitAvatar.kt PlaceKind 同值, check:kit 核对
export const PLACE_KINDS = ["workspace", "project", "domain", "group"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];
export const PLACE_GLYPH: Record<PlaceKind, string> = { workspace: "building-2", project: "layers", domain: "hash", group: "messages-square" };
// 琉璃圆里的人形 (#462), 两端同值 (安卓 KitAvatar.kt FACE_GLYPH): 人与非账号来源没图时的兜底; 内置二次元头像 (#757, agent-face.ts animeAvatarIndex) 只给 Agent
export const FACE_GLYPH = "user";

/** 每种插件界面节点都要有对应的 Kit 件; 返回缺了的节点 (协议单测里查)。 */
export function kitGaps(nodeTypes: readonly ViewNodeType[]): ViewNodeType[] {
  const covered = new Set(UI_KIT.flatMap((k) => k.nodes));
  return nodeTypes.filter((t) => !covered.has(t));
}

// 插件可用的图标 (Lucide 名): 清单的 icon, 挂载的 icon, 界面动作的 icon 都只能用这些; 安卓 LucideIcons.kt 必须都有
export const UI_ICONS = [
  "activity", "alarm-clock", "archive", "bell", "bot", "calendar-days", "check", "circle-check", "clock", "code-xml",
  "cpu", "download", "external-link", "eye", "file-text", "flame", "folder", "gauge", "git-branch", "git-pull-request",
  "github", "globe", "hard-drive", "image", "inbox", "key-round", "layers", "layout-dashboard", "lightbulb", "link",
  "list-checks", "mail", "megaphone", "message-square", "monitor", "palette", "pencil", "plug", "plus", "puzzle",
  "refresh-cw", "search", "send", "server", "settings", "shield-check", "sliders-horizontal", "sparkles", "square-kanban", "star",
  "tag", "terminal", "trash-2", "user", "users",
] as const;
export type UiIcon = (typeof UI_ICONS)[number];
export const isUiIcon = (v: unknown): v is UiIcon => typeof v === "string" && (UI_ICONS as readonly string[]).includes(v);

// Agent 的图标 (#569, 主人: "别用这个机器人 UI 当这个 Agent"): 自绘, 圆形对话气泡里一颗四角星; 24 网格, 2px 描边, 与 Lucide 同规格
// Web 由它生成 AgentIcon (ui/kit/agent-icon.ts), 安卓 LucideIcons.kt 的 "agent" 由 tools/gen_icons.py 写入, check-kit 核对两端同路径
export const AGENT_GLYPH: readonly string[] = [
  "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719",
  "M12 7c.45 2.5 1.5 3.55 4 4-2.5.45-3.55 1.5-4 4-.45-2.5-1.5-3.55-4-4 2.5-.45 3.55-1.5 4-4Z",
];

// 议题一族的自绘图标 (#846): 方气泡里一个 #, 读作 "一个话题", 与群 (messages-square), 消息 (message-square), 私聊 (message-circle), 回复 (message-square-reply) 分开; 变体把气泡右下角让出来放角标: 加号 = 开, 收进箭头 = 放进, 对勾 = 结; 规格同 AGENT_GLYPH
export const TOPIC_GLYPHS = {
  topic: ["M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z", "M10 6.5 9 15.5", "M15 6.5l-1 9", "M7 9h10", "M6.5 13h10"],
  "topic-new": ["M22 11V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H12", "M8.5 6.5l-.75 7.5", "M12.5 6.5l-.75 7.5", "M5.5 8.75h8.5", "M5.25 11.75h8.5", "M19 14v7", "M15.5 17.5h7"],
  "topic-put": ["M22 11V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H12", "M8.5 6.5l-.75 7.5", "M12.5 6.5l-.75 7.5", "M5.5 8.75h8.5", "M5.25 11.75h8.5", "M22 17.5h-7", "m18 14.5-3 3 3 3"],
  "topic-done": ["M22 11V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H12", "M8.5 6.5l-.75 7.5", "M12.5 6.5l-.75 7.5", "M5.5 8.75h8.5", "M5.25 11.75h8.5", "m15 17.5 2.5 2.5 4.5-4.5"],
} as const satisfies Record<string, readonly string[]>;
// GitHub 标志: Lucide 1.x 去掉了品牌图标, 沿用安卓一直画的旧版 Lucide github 路径 (ISC)
export const GITHUB_GLYPH: readonly string[] = [
  "M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4",
  "M9 18c-4.51 2-5-2-7-2",
];
/** Lucide 之外的自绘图标: 名字 → 路径; Web 由 createLucideIcon 生成, 安卓 gen_icons.py 写进 LucideIcons.kt, check-kit 核对两端同路径。 */
export const CUSTOM_GLYPHS: Readonly<Record<string, readonly string[]>> = { agent: AGENT_GLYPH, github: GITHUB_GLYPH, ...TOPIC_GLYPHS };

// 功能 → 图标 (#846, 主人: "很多图标都重复了"): 一个功能一个图标, 两端同名同形; check-kit 查值不重复且两端都画得出; 表与盘点见 docs/design/ui-spec/icons.md
export const FN_ICON = {
  group: "messages-square",
  dm: "message-circle",
  messages: "message-square",
  topic: "topic",
  topicNew: "topic-new",
  topicPut: "topic-put",
  topicDone: "topic-done",
  repo: "book-marked",
  agent: "agent",
  multiSelect: "square-check",
  todo: "list-checks",
  reply: "message-square-reply",
  recall: "undo-2",
  forward: "forward",
  favorite: "star",
  pick: "sparkles",
  overview: "layout-dashboard",
  space: "layout-grid",
  serverBoard: "chart-column",
  resources: "server",
  github: "github",
  workspace: "folder-git-2",
  branch: "git-branch",
  fork: "git-fork",
} as const;
export type IconFn = keyof typeof FN_ICON;
