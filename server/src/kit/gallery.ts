import { kitBuilt, SLOTS, SLOT_IDS, UI_ICONS, UI_KIT, VIEW_TONES, type KitEntry, type PluginView, type ViewNode, type ViewRow } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";

// 组件库 (#219): 把 AIOA Kit 目录里的每个件用假数据真画一遍, 两端用同一个渲染器, 创作者在自己的设备与主题下看到的就是插件会得到的样子。
// 目录 (protocol 的 UI_KIT) 加了件而这里没给样例, 单测直接报错 (kitGallerySamples)。
const MIN_MS = 60_000;
const SEP = " · ";
// 一排按钮最多 20 个 (MAX_VIEW_ARGS), 图标分排放
const ICONS_PER_ROW = 11;
// 仓库是公开的, 样例图用插件市场里待办插件的图标
const SAMPLE_IMAGE = "https://raw.githubusercontent.com/HengXin666/HX-AIOA/main/plugins/hengxin666.todo/assets/icon.png";
const SAMPLE_LINK = "https://github.com/HengXin666/HX-AIOA/blob/main/docs/api/plugin-ui.md";
const SPARK = [42, 40, 41, 38, 39, 36, 37, 35];
const HOST_ONLY = "宿主外框用, 插件界面里碰不到: 挂到 app.page 时宿主自动套上, 这一页本身就是";
const TONE_LABEL: Record<(typeof VIEW_TONES)[number], string> = { default: "默认", muted: "次要", primary: "强调", success: "成功", warning: "注意", danger: "危险" };

/** 一行完整的列表行: 收起时的名称, 次行, 值, 标签, 点开后的走势, 链接, 开关, 操作都有。 */
function sampleRow(now: number, id: string, title: string, value: string, on: boolean): ViewRow {
  return {
    id,
    title,
    subtitle: ["京东", "自营"].join(SEP),
    value,
    ...(on ? { tone: "success" as const } : {}),
    delta: on ? ui.badge("-¥200", "success") : ui.badge("+¥50", "danger"),
    facts: [ui.cell("史低", "¥3,999"), ui.cell("目标", "¥4,100")],
    dim: !on,
    badges: on ? [ui.badge("到价", "success")] : [ui.badge("已停用", "muted")],
    time: { at: now - 3 * MIN_MS, fmt: "ago", label: "更新于 " },
    spark: SPARK,
    links: [ui.link(`${value} 京东`, SAMPLE_LINK)],
    toggle: { on, action: ui.action("demo", on ? "停用" : "启用", { args: { what: "开关" } }) },
    actions: [ui.action("demo", "编辑", { args: { what: "编辑" }, icon: "pencil" }), ui.action("demo", "删除", { args: { what: "删除" }, tone: "danger", confirm: `删除 ${title}? (示例, 不会真删)`, icon: "trash-2" })],
    detail: [ui.text("点开后的内容放在 detail: 一串节点", { tone: "muted", size: "s" })],
  };
}

/** 每个 Kit 件的样例 (只用插件能写的节点); 宿主专用件 (nodes 为空) 给说明。 */
export const KIT_SAMPLES: Record<string, (now: number) => ViewNode[]> = {
  KitPage: () => [ui.text(HOST_ONLY, { tone: "muted", size: "s" })],
  KitBackdrop: () => [ui.text(`${HOST_ONLY} (页头的点阵)`, { tone: "muted", size: "s" })],
  KitAvatar: () => [ui.text(`${HOST_ONLY} (人, 群, Agent 的头像; 没图是吉祥物)`, { tone: "muted", size: "s" })],
  KitLoading: () => [ui.text(`${HOST_ONLY} (读取中的骨架行, 宿主在取界面时画)`, { tone: "muted", size: "s" })],
  KitError: () => [ui.text(`${HOST_ONLY} (界面没取到时的原因与重试)`, { tone: "muted", size: "s" })],
  KitBrandMark: () => [ui.text(`${HOST_ONLY} (页头与空页的 HX 字标)`, { tone: "muted", size: "s" })],
  KitInlineEdit: () => [ui.text(`${HOST_ONLY} (点名字原地改名)`, { tone: "muted", size: "s" })],
  KitNameDialog: () => [ui.text(`${HOST_ONLY} (新建时取名)`, { tone: "muted", size: "s" })],
  KitSegment: () => [ui.text(`${HOST_ONLY} (分段: 时间范围, 状态, 身份)`, { tone: "muted", size: "s" })],
  KitChips: () => [ui.text(`${HOST_ONLY} (筛选标签: 全部 / 类别, 可多选)`, { tone: "muted", size: "s" })],
  KitPeoplePicker: () => [ui.text(`${HOST_ONLY} (找人: 搜索, 多选, 选身份)`, { tone: "muted", size: "s" })],
  KitEntityHead: () => [ui.text(`${HOST_ONLY} (账号, 群, 成员, Agent 资料卡与资料页的头)`, { tone: "muted", size: "s" })],
  kitToast: () => [ui.text(`${HOST_ONLY} (底部轻提示: "已保存", 失败带重试; 插件动作回 toast 时宿主用它显示)`, { tone: "muted", size: "s" })],
  KitConfirm: () => [ui.text(`${HOST_ONLY} (危险操作先确认; 插件动作写 confirm 时宿主用它弹, 标题 "动词 对象?", 右键同一个动词)`, { tone: "muted", size: "s" })],
  KitOverlay: () => [ui.text(`${HOST_ONLY} (弹窗与抽屉: 标题, 说明, 内容, 底部 取消 + 主按钮)`, { tone: "muted", size: "s" })],
  KitCopy: () => [ui.text(`${HOST_ONLY} (复制按钮与长文本复制框; 插件动作回 copy 时宿主用它复制并提示)`, { tone: "muted", size: "s" })],
  KitGlow: () => [ui.text(`${HOST_ONLY} (流光着色: 复制成功扫一次, Agent "思考中" 常驻文字高光)`, { tone: "muted", size: "s" })],
  KitMenu: () => [ui.text(`${HOST_ONLY} (长按 / 右键 / ⋯ 打开的对象菜单)`, { tone: "muted", size: "s" })],
  KitAvatarEdit: () => [ui.text(`${HOST_ONLY} (头像: 点开看大图, 长按更换)`, { tone: "muted", size: "s" })],
  KitImagePicker: () => [ui.text(`${HOST_ONLY} (选图, 裁剪, 压缩)`, { tone: "muted", size: "s" })],
  KitImageViewer: () => [ui.text(`${HOST_ONLY} (看大图: 缩放, 拖动, 底部动作)`, { tone: "muted", size: "s" })],
  KitAlbum: () => [ui.text(`${HOST_ONLY} (多张图的宫格, 点开左右翻)`, { tone: "muted", size: "s" })],
  KitBlock: () => [ui.section("一块区域", [ui.text("区域里的内容")])],
  KitFold: () => [ui.section("账号", [ui.kv([ui.cell("账号", "a1 133***4653"), ui.cell("今日", "12 / 100")])], { summary: "a1 在用 · 今日 12 / 100", fold: true })],
  KitTabs: () => [ui.tabs([ui.tab("a", "监控", [ui.text("第一页的内容")], "5"), ui.tab("b", "历史", [ui.text("第二页的内容")])])],
  KitStats: () => [ui.stats([ui.cell("监控", "5 项"), ui.cell("降价", "2 项", "success"), ui.cell("到价", "1 项", "primary")])],
  KitFacts: (now) => [ui.kv([{ label: "最后更新", time: ui.time(now - MIN_MS, "ago") }, ui.cell("下一项", "3 分钟后"), ui.cell("间隔", "每项 3 小时")])],
  KitRowGroup: (now) => [ui.list([sampleRow(now, "g1", "第一行", "¥4,299", true), sampleRow(now, "g2", "第二行", "¥4,599", false)])],
  KitRow: (now) => [ui.list([sampleRow(now, "r1", "七彩虹 RTX 5070", "¥4,299", true)], "还没有监控项")],
  KitTree: (now) => [
    ui.tree([
      { id: "gpu", title: "显卡", summary: [ui.cell("组内最低", "¥4,299"), ui.cell("共", "2 项")], open: true, rows: [sampleRow(now, "t1", "RTX 5070", "¥4,299", true), sampleRow(now, "t2", "RTX 5080", "¥7,999", false)] },
      { id: "cpu", title: "处理器", summary: [ui.cell("共", "1 项")], badges: [ui.badge("1 项降价", "success")], children: [{ id: "amd", title: "AMD", rows: [sampleRow(now, "t3", "9800X3D", "¥3,499", true)] }] },
    ]),
  ],
  KitNotice: () => [ui.banner("warning", "额度快用完了, 明天 0 点恢复", { title: "今日 95 / 100", action: ui.action("demo", "去看看", { args: { what: "提示条" } }) }), ui.banner("danger", "需要重新登录")],
  KitQuiet: () => [ui.empty("还没有内容, 点上面的添加")],
  KitTopicRef: () => [ui.text(`${HOST_ONLY} (消息正文里 议题#号: 分类 + 短标题, 外观里可换分类点, #号 + 标题, 紧凑与文字链)`, { tone: "muted", size: "s" })],
  KitTopicRefCard: () => [ui.text(`${HOST_ONLY} (议题引用的悬停 / 长按卡: 分类, 状态, 所在群, 完整标题, 内容按设置, 不发请求)`, { tone: "muted", size: "s" })],
  KitExtLink: () => [ui.text(`${HOST_ONLY} (消息正文里的外部链接: 图标 + 本机拆出的短名 + 本机已有的标题, 外观里可换紧凑, 文字链与原样网址, 不发请求)`, { tone: "muted", size: "s" })],
  KitExtLinkCard: () => [ui.text(`${HOST_ONLY} (外部链接的悬停 / 长按详情卡: 站点, 类型, 仓库或路径, 本机标题与来源, 不发请求)`, { tone: "muted", size: "s" })],
  KitSteps: () => [ui.progress(2, 5, { label: "正在查第 2 项", tone: "primary", live: true })],
  KitActions: () => [ui.actions([ui.action("demo", "添加", { args: { what: "主按钮" }, tone: "primary", icon: "plus" }), ui.action("demo", "刷新", { args: { what: "次按钮" }, icon: "refresh-cw" }), ui.action("demo", "清空", { args: { what: "危险按钮" }, tone: "danger", confirm: "清空全部? (示例, 不会真清)" })])],
  KitForm: () => [
    ui.form(
      "demo",
      [
        { name: "name", label: "名称", type: "text", placeholder: "随便写" },
        { name: "n", label: "数量", type: "number", value: 3, min: 1, max: 9 },
        { name: "kind", label: "类型", type: "select", value: "a", options: [{ value: "a", label: "甲" }, { value: "b", label: "乙" }] },
        { name: "on", label: "开关", type: "switch", value: true, hint: "字段可以带一句提示" },
        { name: "note", label: "多行", type: "textarea" },
      ],
      [ui.action("demo", "提交", { args: { what: "表单" }, tone: "primary" })],
    ),
  ],
  // 连续几段 text 会被当成假列表 (text-list), 大号 text 会被当成假标题 (big-title), 样例只放一段
  KitText: () => [ui.text("一段说明文字; 字号 s / m / l 由 size 定, 语义色由 tone 定")],
  KitTable: () => [ui.table(["日期", "最低", "最高", "均价"], [["11-28", "¥4,299", "¥4,599", "¥4,420"], ["11-29", "¥4,199", "¥4,499", "¥4,350"]])],
  KitMedia: () => [ui.image(SAMPLE_IMAGE, "待办插件的图标")],
  KitLink: () => [ui.link("插件界面写法 (plugin-ui.md)", SAMPLE_LINK)],
  // 1.3 (#612): Agent 一眼看全
  KitAgentCard: (now) => [
    {
      t: "cards",
      items: [
        {
          id: "c1",
          prefix: "oa_2/",
          title: "p2",
          state: "doing",
          fresh: ui.badge("新 2 检查点", "primary"),
          plan: { i: 3, n: 8, step: "写两端渲染" },
          ckpt: { label: "impl", text: "协议节点定稿", time: ui.time(now - 5 * MIN_MS, "ago") },
          now: { text: "pnpm run typecheck", time: { at: now - 40_000, fmt: "span", label: "已跑 " } },
          err: { label: "命令失败", text: "build: TS2322", tone: "muted", note: "已解决" },
          facts: [ui.cell("改了", "8 个文件"), ui.cell("操作", "57 次")],
          fold: "原始操作流",
          detail: [{ t: "rail", items: [{ id: "1", time: ui.time(now - MIN_MS, "clock"), label: "写入", tone: "success", text: "src/a.ts", fresh: true }] }],
        },
      ],
    },
  ],
  KitGroup: () => [{ t: "group", title: "HX-AIOA", icon: "folder", badge: ui.badge("home 库", "muted"), count: "2 个 Agent", nodes: [ui.text("这一组的内容 (如 Agent 卡片)")] }],
  KitRail: (now) => [
    {
      t: "rail",
      peek: 2,
      items: [
        { id: "1", time: ui.time(now - MIN_MS, "clock"), label: "执行", tone: "primary", text: "pnpm test", note: "运行中", fresh: true },
        { id: "2", time: ui.time(now - 3 * MIN_MS, "clock"), label: "写入", tone: "success", text: "src/a.ts" },
        { id: "3", time: ui.time(now - 5 * MIN_MS, "clock"), label: "读取", tone: "muted", text: "AGENTS.md" },
      ],
    },
  ],
  KitChipList: () => [{ t: "chips", title: "改过的文件", path: true, peek: 3, items: ["src/a.ts", "src/ui/b.tsx", "docs/c.md", "test/d.test.ts"] }],
  KitAttention: (now) => [{ t: "attention", rows: [{ id: "1", who: "oa_2/p4", what: "提交检查未过", text: "check-aop: 新文件没登记", tone: "danger", time: ui.time(now - 9 * MIN_MS, "ago"), action: ui.action("demo", "打开", { args: { what: "需要你看" } }) }] }],
  KitPoster: () => [
    {
      t: "posters",
      empty: "还没有在看的",
      items: [
        { id: "400602", title: "葬送的芙莉莲", cover: "https://lain.bgm.tv/r/400/pic/cover/l/13/c5/400602_ZI8Y9.jpg", sub: "★ 8.5 · 2023-09-29", badge: { text: "已完结", tone: "muted" }, progress: { i: 28, n: 28, label: "看到" }, action: ui.action("demo", "打开", { args: { what: "海报" } }) },
        { id: "443106", title: "黄金神威 最终章", cover: "https://lain.bgm.tv/r/400/pic/cover/l/7c/f1/443106_b4QP3.jpg", sub: "★ 7.6 · 周一更新", badge: { text: "今日更新", tone: "primary", live: true }, progress: { i: 9, n: 13, label: "看到" }, action: ui.action("demo", "打开", { args: { what: "海报" } }) },
        { id: "none", title: "封面取不到时的占位: 标题照样两行截断", sub: "连载中", dim: true, progress: { i: 42, label: "读到" } },
      ],
    },
  ],
  KitCellGrid: () => [
    ui.grid(
      Array.from({ length: 13 }, (_, k) => {
        const i = k + 1;
        const note = i <= 8 ? "看过" : i === 9 ? "看过 · 待写回" : i >= 12 ? "未放送" : "没看";
        return { id: String(i), label: String(i), on: i <= 9, ...(i === 9 ? { tone: "warning" as const } : {}), ...(i >= 12 ? { dim: true } : {}), note: `第 ${i} 集 · ${note}`, action: ui.action("demo", i <= 9 ? "标成没看" : "标成看过", { args: { what: `第 ${i} 集` } }) };
      }),
      { title: "正片 13 集", note: "看过 9 · 1 集待写回" },
    ),
  ],
  KitBars: () => {
    const days = Array.from({ length: 14 }, (_, i) => `12-${String(11 + i).padStart(2, "0")}`);
    const commits = [3, 5, 0, 8, 12, 6, 4, 0, 14, 7, 11, 5, 13, 6];
    return [
      ui.bars(days, [{ label: "提交", values: commits }], { title: "提交", value: "94 次", avg: 6.7, note: "最多 12-19 · 14 次" }),
      ui.bars(days, [
        { label: "合入", values: [1, 0, 0, 2, 1, 0, 1, 0, 3, 1, 2, 0, 2, 1], tone: "success" },
        { label: "新开", values: [1, 1, 0, 1, 2, 1, 0, 0, 2, 1, 1, 1, 2, 0], tone: "primary" },
        { label: "关闭", values: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0], tone: "danger" },
      ], { title: "PR", value: "14 合入" }),
      ui.bars(days, [
        { label: "PR", values: [2, 1, 0, 3, 4, 1, 1, 0, 5, 2, 4, 1, 4, 1], tone: "primary" },
        { label: "Issue", values: [1, 0, 0, 1, 2, 0, 1, 0, 1, 1, 0, 2, 1, 0], tone: "warning" },
      ], { title: "合一", line: { label: "提交", values: commits, tone: "success" }, note: "提交看左轴, PR / Issue 看右轴 (#1300 双轴)" }),
    ];
  },
  KitKanban: () => [
    ui.kanban(
      [
        { id: "todo", title: "待办", tone: "muted", cards: [
          { id: "a", title: "写看板节点协议", meta: "周三截止", ring: "danger" },
          { id: "b", title: "两端截图", meta: "HX-AIOA", ring: "warning", badge: { text: "Web" } },
          { id: "c", title: "更新说明", ring: "primary" },
        ] },
        { id: "doing", title: "进行中", tone: "primary", cards: [{ id: "d", title: "安卓看板件", meta: "今天", tone: "warning", ring: "warning", badge: { text: "在做", tone: "primary", live: true } }] },
        { id: "done", title: "完成", tone: "success", cards: [{ id: "e", title: "柱状图叠线", meta: "#1300", done: true }] },
        { id: "drop", title: "放弃", tone: "danger", cards: [], empty: "没有放弃的" },
      ],
      { title: "迭代看板", check: { call: "check", label: "完成" }, open: { call: "open", label: "打开" }, move: { call: "move", label: "移动" } },
    ),
  ],
  KitHeat: () => {
    // 固定样例: 2026-08-07 起 140 天, 工作日多, 周末少, 隔几天断一次
    const values = Array.from({ length: 140 }, (_, i) => (i % 11 === 5 ? 0 : i % 7 >= 5 ? i % 3 : 2 + ((i * 7) % 9)));
    return [ui.heat("2026-08-07", values, { title: "提交热力", value: "本周 23 次", unit: "次提交", note: "近 140 天亮了 118 天, 共 612 次" })];
  },
  KitFlow: () => [
    ui.flow(
      [
        { id: "design", title: "出设计稿", state: "next", meta: "周一 18:00", unlocks: 1 },
        { id: "front", title: "写前端页面", state: "wait", after: ["design"], meta: "周三 · 等\u2018出设计稿\u2019" },
        { id: "api", title: "写接口", state: "next", meta: "今天", tone: "warning" },
        { id: "join", title: "联调", state: "wait", after: ["front", "api"], meta: "12月18日 · 等 2 项" },
        { id: "live", title: "上线", state: "wait", after: ["join"], meta: "12月23日 10:00" },
      ],
      { title: "事项", count: "2 项可做", graph: true, check: ui.action("demo", "完成"), link: ui.action("demo", "连线", { icon: "link" }), unlink: ui.action("demo", "删除依赖", { confirm: "删除这条依赖? 后续不再等它。", tone: "danger" }) },
    ),
  ],
  KitDigest: () => [{ t: "digest", title: "自上次查看以来", items: [ui.cell("个检查点", "4"), ui.cell("次失败", "1", "danger")], note: "来自 2 个 Agent", action: ui.action("demo", "全部标为已看", { args: { what: "已看" } }) }],
  // 1.13 (P3, Web W4 / 安卓 A2): 样例同 protocol/fixtures/plugin-view/v113.json
  KitMetric: () => [{ t: "metric", label: "CPU", value: "42", unit: "%", delta: ui.badge("↑ 5%", "warning"), spark: SPARK, hint: "近 1 小时均值" }],
  KitMeter: () => [{ t: "meter", label: "磁盘", value: 71, tone: "warning", segments: [{ value: 50, label: "系统" }, { value: 21, tone: "warning", label: "日志" }] }],
  KitBadge: () => [{ t: "status", text: "全部正常", tone: "success", live: true, hint: "30 秒前检查" }, { t: "badges", items: [ui.badge("生产"), ui.badge("告警 1", "danger")] }],
  KitSegmentView: () => [{ t: "segmented", id: "sort", label: "排序", value: "name", items: [{ value: "name", label: "名称" }, { value: "load", label: "负载", count: "3" }], action: ui.action("demo", "排序", { args: { what: "分段" } }) }],
  KitKbd: () => [{ t: "kbd", label: "搜索", keys: ["⌘", "K"] }],
  KitCode: () => [{ t: "code", title: "最近错误", lang: "bash", code: "$ systemctl status nginx\nactive (running)", copy: true }],
  KitCopyView: () => [{ t: "copy", label: "接入令牌", value: "hx_abcdefghijklmnop", mask: true }],
  KitTimeline: (now) => [{ t: "timeline", items: [{ id: "e1", time: { at: now - MIN_MS, fmt: "ago" }, title: "部署完成", text: "v1.2.0", tone: "success", icon: "check", who: "CI" }, { id: "e2", time: { at: now - 60 * MIN_MS, fmt: "ago" }, title: "重启 nginx", who: "恒心" }] }],
  KitStepList: () => [{ t: "steps", items: [{ id: "s1", title: "构建", status: "done" }, { id: "s2", title: "灰度", status: "current", note: "10%" }, { id: "s3", title: "全量", status: "todo" }, { id: "s4", title: "回滚预案", status: "error", note: "缺脚本" }] }],
  KitAvatars: () => [{ t: "avatars", label: "值班的人", max: 2, items: [{ name: "恒心" }, { name: "小明" }, { name: "小红" }] }],
  KitChart: () => [{ t: "chart", kind: "line", labels: ["一", "二", "三"], series: [{ name: "成功", values: [120, 180, 160] }, { name: "失败", values: [2, 5, 1], series: 3 }], unit: "次" }],
  KitMarkdown: () => [{ t: "md", text: "## 说明\n\n主机每 30 秒上报一次。\n\n- 告警走推送\n- 详情点行" }],
  KitToolbar: () => [{ t: "toolbar", search: { id: "q", placeholder: "搜主机", action: ui.action("demo", "搜索", { args: { what: "搜索" } }) }, actions: [ui.action("demo", "刷新", { icon: "refresh-cw", args: { what: "刷新" } })] }],
  KitColumns: () => [{ t: "columns", cols: 2, nodes: [ui.text("左列"), ui.text("右列")] }],
};

// 已定契约还没实现的件 (planned, #535) 与只做了一端的 (todo, #2351) 等两端做出来再进画廊
export const BUILT_KIT = UI_KIT.filter(kitBuilt);

function entrySection(k: KitEntry, now: number): ViewNode {
  const sample = KIT_SAMPLES[k.name]?.(now) ?? [ui.empty(`${k.name} 还没有样例`, "danger")];
  const node = k.nodes.length ? `插件里写 ${k.nodes.map((t) => `{ t: "${t}" }`).join(" 或 ")}` : "只给宿主用";
  return ui.section(k.name, [...sample, ui.kv([ui.cell("用在", k.use), ui.cell("别这样", k.avoid, "warning"), ui.cell("节点", node)])]);
}

function slotsTab(): ViewNode[] {
  const rows: ViewRow[] = SLOT_IDS.map((id) => {
    const s = SLOTS[id] as { title: string; frame: string; limit: number; shown: boolean; nodes?: readonly string[]; maxRows?: number };
    return {
      id,
      title: s.title,
      subtitle: id,
      facts: [ui.cell("外框", s.frame), ui.cell("每个插件最多", String(s.limit)), ...(s.maxRows ? [ui.cell("最多行", String(s.maxRows))] : [])],
      badges: s.shown ? [] : [ui.badge("用户添加后才显示", "muted")],
      ...(s.nodes ? { detail: [ui.text(`只能用: ${s.nodes.join(", ")}`, { tone: "muted", size: "s" })] } : {}),
    };
  });
  return [ui.text("清单 contributes.mounts 把 views 里的界面挂到这些位置, 外框由宿主套。", { tone: "muted", size: "s" }), ui.list(rows)];
}

function iconsTab(): ViewNode[] {
  // 图标用动作按钮展示: 每个按钮带一个图标与它的名字, 点了提示名字
  const rows: ViewNode[] = [];
  for (let i = 0; i < UI_ICONS.length; i += ICONS_PER_ROW) rows.push(ui.actions(UI_ICONS.slice(i, i + ICONS_PER_ROW).map((icon) => ui.action("demo", icon, { args: { what: `图标 ${icon}` }, icon }))));
  return [ui.text(`插件可用的 ${UI_ICONS.length} 个 Lucide 图标 (清单 icon, 挂载 icon, 动作 icon 都只能用这些)。`, { tone: "muted", size: "s" }), ...rows];
}

function tonesTab(): ViewNode[] {
  return [
    ui.text("语义色只表达状态, 不当装饰; 两端各自映射到 HX-UI 主题。", { tone: "muted", size: "s" }),
    ui.stats(VIEW_TONES.map((t) => ui.cell(TONE_LABEL[t], t, t))),
    ui.list(VIEW_TONES.map((t) => ({ id: `tone-${t}`, title: TONE_LABEL[t], value: t, tone: t, badges: [ui.badge(t, t)] }))),
  ];
}

/** 组件库整页: 组件 (目录里每个件一段) / 插槽 / 图标 / 语义色。now 给定时画出来的时刻固定 (截图用)。 */
export function renderGallery(now = Date.now()): PluginView {
  return ui.view(
    [
      ui.tabs([
        ui.tab("kit", "组件", [ui.text("每段上面是用假数据画出来的样子, 下面是用法; 按钮都是示例, 点了只提示。", { tone: "muted", size: "s" }), ...BUILT_KIT.map((k) => entrySection(k, now))], String(BUILT_KIT.length)),
        ui.tab("slots", "插槽", slotsTab(), String(SLOT_IDS.length)),
        ui.tab("icons", "图标", iconsTab(), String(UI_ICONS.length)),
        ui.tab("tones", "语义色", tonesTab()),
      ]),
    ],
    { title: "组件库" },
  );
}

/** 示例动作: 不改任何数据, 只回一句提示 (表单把填的值带回来)。 */
// 示例按钮都发 demo, 迭代看板的三个操作照看板件的写法各发自己的
export const GALLERY_CALLS = ["demo", "check", "open", "move"] as const;

export function actGallery(call: string, args: Record<string, unknown>): { toast: string } {
  const what = typeof args.what === "string" ? args.what : call;
  const filled = Object.entries(args).filter(([k]) => k !== "what").map(([k, v]) => `${k}=${String(v)}`);
  return { toast: `示例动作: ${what}${filled.length ? ` (${filled.join(", ")})` : ""}` };
}
