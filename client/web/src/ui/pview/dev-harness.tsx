import type { PluginView as View, ViewRow } from "@hx-aioa/protocol";
import { useTheme, type ThemeMode } from "@hx/ui/theme";
import { Badge } from "@hx/ui/ui/badge";
import { useEffect } from "react";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { GitBranch, LayoutGrid, Tag } from "lucide-react";
import { STORAGE_REFRESH } from "../../core/constants";
import { Switch } from "@hx/ui/ui/switch";
import { AgentIcon, KitBlock, KitFold, KitPage, KitRow, KitRowGroup, KitToaster } from "../kit";
import { PluginView } from "./PluginView";
import AGENTS_FX from "../../../../../protocol/fixtures/plugin-view/agents.json";
import POSTERS_FX from "../../../../../protocol/fixtures/plugin-view/posters.json";
import BGM_DETAIL_FX from "../../../../../protocol/fixtures/plugin-view/bgm-detail.json";
import GH_FX from "../../../../../protocol/fixtures/plugin-view/gh-auth.json";
import TODO_EXT_FX from "../../../../../protocol/fixtures/plugin-view/todo-ext.json";
import TODO_SHARED_FX from "../../../../../protocol/fixtures/plugin-view/todo-shared.json";
import GHB_FX from "../../../../../protocol/fixtures/plugin-view/github-branches.json";
import GHD_FX from "../../../../../protocol/fixtures/plugin-view/github-daily.json";
import GHH_FX from "../../../../../protocol/fixtures/plugin-view/github-heat.json";
import GHR_FX from "../../../../../protocol/fixtures/plugin-view/github-repo.json";
import GHF_FX from "../../../../../protocol/fixtures/plugin-view/github-footprint.json";
import MEDIA_FX from "../../../../../protocol/fixtures/plugin-view/media.json";
import KIT_GALLERY from "../../../../../docs/api/plugin-ui/gallery.json";
import V113Harness, { V113, v113Reply } from "./v113.harness";

// 只在 vite dev 且地址带 ?pvmock 时由 main.tsx 加载: 不登录, 假数据看插件界面 (形状同慢慢买看板) 与总览分组列表并排, 截图自检用
const NOW = Date.now();
const MIN = 60_000;
const SEP = " · ";
const JD = "京东";
const GPU = "七彩虹 RTX 5090 D";
const HIST = [21999, 21499, 21299, 20999, 20999, 20599, 20899, 19999];

function row(id: string, title: string, price: string, low: string, target: string | null, delta: ViewRow["delta"], hit: boolean, on = true): ViewRow {
  return {
    id,
    title,
    subtitle: [JD, "自营", title].join(SEP),
    value: price,
    ...(hit ? { tone: "success" as const } : {}),
    ...(delta ? { delta } : {}),
    facts: [{ label: "史低", value: `${low} (11-3)` }, ...(target ? [{ label: "目标", value: target }] : [])],
    dim: !on,
    badges: [...(hit ? [{ text: "到价", tone: "success" as const }] : []), ...(!on ? [{ text: "已停用", tone: "muted" as const }] : [])],
    time: { at: NOW - 3 * MIN, fmt: "ago", label: "更新于 " },
    spark: HIST,
    links: [
      { label: `${price} ${JD}${SEP}自营 ${title}`, url: "https://item.jd.com/1.html" },
      { label: `¥20,199 天猫${SEP}旗舰店 ${title}`, url: "https://detail.tmall.com/1.html" },
    ],
    toggle: { on, action: { call: "on", label: on ? "停用" : "启用" } },
    actions: [
      { call: "edit", label: "编辑" },
      { call: "del", label: "删除", tone: "danger", confirm: `删除 ${title}?` },
    ],
    detail: [{ t: "text", text: `搜索词 ${title}, 规则 显卡, 分组 显卡 / RTX 50`, tone: "muted", size: "s" }],
  };
}

function acct(id: string, title: string, phone: string, state: string, tone: ViewRow["tone"], cur: boolean): ViewRow {
  return {
    id,
    title,
    subtitle: phone,
    value: state,
    tone,
    badges: cur ? [{ text: "当前使用", tone: "primary" }] : [],
    facts: [{ label: "今日", value: "6 次" }, { label: "本小时", value: "1 次" }, { label: "参与", value: "3 轮" }],
    time: { at: NOW - 5 * MIN, fmt: "ago", label: "上次查询 " },
    actions: [{ call: "login", label: "重新登录" }, { call: "del", label: "删除", tone: "danger", confirm: "删除这个账号?" }],
  };
}

const VIEW: View = {
  v: 1,
  nodes: [
    { t: "banner", tone: "warning", title: "限流暂停", text: "a2 被慢慢买限流, 自动暂停到 08:00, 已切换到 a1。" },
    { t: "section", title: "慢慢买账号", summary: "a1 在用 · 今日 12 / 100", fold: true, nodes: [
        { t: "kv", items: [{ label: "当前使用", value: "a1", tone: "success" }, { label: "今日查询 (合计)", value: "12 / 100 次" }] },
        { t: "text", text: "多个账号只用来故障切换: 同一时刻只用一个, 被限流就暂停它并换下一个。", tone: "muted", size: "s" },
        { t: "list", rows: [acct("a1", "#1 a1", "133***4653", "已登录", "success", true), acct("a2", "#2 a2", "138***0021", "限流暂停", "warning", false)] },
        { t: "form", id: "every", auto: true, fields: [{ name: "every", label: "每项多久查一次", type: "select", value: "3", options: [{ value: "3", label: "3 小时" }, { value: "6", label: "6 小时" }] }], actions: [{ call: "every", label: "保存间隔" }] },
        { t: "actions", items: [{ call: "acctAdd", label: "添加账号" }] },
      ] },
    {
      t: "section",
      title: "本轮采集",
      nodes: [
        { t: "progress", i: 2, n: 5, label: `正在查 ${GPU}`, tone: "primary", live: true },
        { t: "kv", items: [{ label: "最后更新", time: { at: NOW - MIN, fmt: "ago" } }, { label: "下一项", time: { at: NOW + 90_000, fmt: "in" } }] },
      ],
    },
    { t: "stats", items: [{ label: "监控", value: "5 项" }, { label: "降价", value: "2 项", tone: "success" }, { label: "到价", value: "1 项", tone: "primary" }] },
    { t: "actions", items: [{ call: "add", label: "添加监控项", tone: "primary" }] },
    {
      t: "tree",
      nodes: [
        {
          id: "gpu",
          title: "显卡",
          summary: [{ label: "组内最低", value: "¥4,299" }, { label: "共", value: "3 项" }],
          children: [
            {
              id: "rtx50",
              title: "RTX 50",
              summary: [{ label: "降价", value: "1 项", tone: "success" }],
              open: true,
              rows: [row("a", GPU, "¥19,999", "¥19,899", "¥20,000", { text: "↓ ¥1,000 (4.8%)", tone: "success" }, true), row("b", "华硕 RTX 5070 Ti", "¥6,499", "¥6,299", "¥5,999", { text: "持平", tone: "muted" }, false)],
            },
          ],
        },
        { id: "ssd", title: "固态", summary: [{ label: "组内最低", value: "¥899" }], rows: [row("c", "三星 990 Pro 2TB", "¥1,099", "¥899", null, { text: "↑ ¥50 (4.8%)", tone: "danger" }, false, false)] },
      ],
    },
  ],
} as View;

// &agents: 1.3 的 Agent 节点 (#612), 样例与两端自测同一份, 时刻平移到现在
const AGENTS = new URLSearchParams(location.search).has("agents");
const shift = (v: unknown, d: number): unknown =>
  Array.isArray(v) ? v.map((x) => shift(x, d)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "at" && typeof x === "number" ? x + d : shift(x, d)])) : v;
let AGENTS_VIEW = shift(AGENTS_FX.view, Date.now() - AGENTS_FX.now) as View;

/** 假服务端的 "标为已看" (#637): 点过的那一行若是事件类就去掉 (样例里的 提交检查未过), 跑太久这类持续的留着, 同服务端规则。 */
function markSeen(body: unknown): void {
  const args = JSON.stringify(((typeof body === "string" ? JSON.parse(body) : {}) as { args?: unknown }).args ?? null);
  const keep = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(keep);
    if (!n || typeof n !== "object") return n;
    const o = n as Record<string, unknown>;
    if (o.t !== "attention") return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, keep(x)]));
    return { ...o, rows: (o.rows as { what: string; action?: { args?: unknown } }[]).filter((r) => JSON.stringify(r.action?.args ?? null) !== args || r.what === "命令跑得太久") };
  };
  AGENTS_VIEW = keep(AGENTS_VIEW) as View;
}

// &posters: 1.4 的海报墙 (#909), 样例与协议单测同一份; 宽栏与手机宽 (390) 并排看列数
const POSTERS = new URLSearchParams(location.search).has("posters");
// &bgmdetail: 番剧详情改版 (#2204), 状态下拉, 评分弹层, 剧集格; 样例由服务端真实生成
const BGM_DETAIL = new URLSearchParams(location.search).has("bgmdetail");

// &gh: GitHub 授权插件的 plugin.detail 状态段 (#1237), 样例是服务端单测出的真界面; 三态各占详情页右栏宽 (340), 左边主应用详情页同款 "已安装" 块对照
const GH = new URLSearchParams(location.search).has("gh");
const GH_STATES = ["none", "device", "authed"] as const;
const ghOf = (url: string) => GH_FX[GH_STATES.find((k) => url.endsWith(`/${k}`)) ?? "authed"] as View;

// &todo: 点子待办的外部接入 (plugin.detail) 与共享给我的待办 (space.panel, #1362), 样例是服务端单测出的真界面; 外部接入三态各占详情页右栏宽, 共享两态各占空间面板宽
const TODO = new URLSearchParams(location.search).has("todo");
const TODO_EXT_STATES = ["none", "made", "keys"] as const;
const TODO_SHARED_STATES = ["list", "empty"] as const;
const todoOf = (url: string) => {
  const ext = TODO_EXT_STATES.find((k) => url.endsWith(`/${k}`));
  return (ext ? TODO_EXT_FX[ext] : TODO_SHARED_FX[TODO_SHARED_STATES.find((k) => url.endsWith(`/${k}`)) ?? "list"]) as View;
};

// &ghb: GitHub 接入的 "未合入分支" overview.card (#1248), 样例是服务端单测出的真界面; 宽同开发看板半栏 (lg:col-span-6)
const GHB = new URLSearchParams(location.search).has("ghb");
const GHB_STATES = ["data", "none", "off"] as const;
const ghbOf = (url: string) => GHB_FX[GHB_STATES.find((k) => url.endsWith(`/${k}`)) ?? "data"] as View;

// &ghd: GitHub 接入的 "每日柱状图" overview.card (#1259), 样例是服务端单测出的真界面; 宽同开发看板半栏
const GHD = new URLSearchParams(location.search).has("ghd");
const GHD_STATES = ["data", "only", "off"] as const;
const ghdOf = (url: string) => GHD_FX[GHD_STATES.find((k) => url.endsWith(`/${k}`)) ?? "data"] as View;

// &ghh: GitHub 接入的 "每日动态" overview.card 并进提交热力后 (#1196), 样例是服务端单测出的真界面; 宽同开发看板半栏
const GHH = new URLSearchParams(location.search).has("ghh");
const GHH_STATES = ["data", "filling", "off"] as const;
const ghhOf = (url: string) => GHH_FX[GHH_STATES.find((k) => url.endsWith(`/${k}`)) ?? "data"] as View;

// &ghr: GitHub 仓库页的 repo.detail "我在这个仓库的走势" (#1291), 样例是服务端单测出的真界面; 宽同仓库页 (整页一栏)
const GHR = new URLSearchParams(location.search).has("ghr");
const GHR_STATES = ["data", "quiet"] as const;
const ghrOf = (url: string) => GHR_FX[GHR_STATES.find((k) => url.endsWith(`/${k}`)) ?? "data"] as View;
// &ghf: GitHub 页的 res.detail "足迹" (#1196), 样例是服务端单测出的真界面; 半栏宽同开发看板
const GHF = new URLSearchParams(location.search).has("ghf");
const GHF_STATES = ["data", "none"] as const;
const ghfOf = (url: string) => GHF_FX[GHF_STATES.find((k) => url.endsWith(`/${k}`)) ?? "data"] as View;

// &kb: 看板件 (#1308) 整页宽, 样例取组件库画廊里 KitKanban 那一例 (服务端 kit/gallery.ts 出的真界面); 动作只弹提示
const KB = new URLSearchParams(location.search).has("kb");
const findKanban = (v: unknown): unknown => {
  if (Array.isArray(v)) for (const x of v) { const r = findKanban(x); if (r) return r; }
  else if (v && typeof v === "object") { if ((v as { t?: string }).t === "kanban") return v; for (const x of Object.values(v)) { const r = findKanban(x); if (r) return r; } }
  return null;
};
const KB_VIEW = { v: 1, nodes: [findKanban(KIT_GALLERY)] } as unknown as View;

// &pvsrc=<地址>: 插件作者预览自己的界面 JSON (插件单测里 JSON.stringify(view) 存成文件, vite 下放 public/ 或任意可跨域地址); media.json 是协议富节点样例 (#2351, 与安卓, 服务端单测同一份), 动作只回空
const SRC = new URLSearchParams(location.search).get("pvsrc"), MEDIA = SRC === "media.json";
const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/")) return real(input, init);
  if (V113 && url.includes("/plugin-view/")) return v113Reply(init);
  if (MEDIA && url.includes("/plugin-view/")) return Response.json(init?.method === "POST" ? {} : MEDIA_FX.view);
  if (SRC && url.includes("/plugin-view/") && init?.method !== "POST") return real(SRC);
  if (url.includes("/auth/refresh")) return Response.json({ access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: { id: "u1", name: "hx", display: "HX" } });
  // 同服务端: 动作回新的界面
  if (url.includes("/plugin-view/") && init?.method === "POST" && AGENTS) return markSeen(init.body), Response.json({ view: AGENTS_VIEW });
  if (url.includes("/plugin-view/") && GHF) return Response.json(init?.method === "POST" ? {} : ghfOf(url.split("?")[0]!));
  if (url.includes("/plugin-view/") && KB) return Response.json(init?.method === "POST" ? {} : KB_VIEW);
  if (url.includes("/plugin-view/") && GHR) return Response.json(init?.method === "POST" ? {} : ghrOf(url.split("?")[0]!));
  if (url.includes("/plugin-view/") && GHH) return Response.json(init?.method === "POST" ? {} : ghhOf(url.split("?")[0]!));
  if (url.includes("/plugin-view/") && GHD) return Response.json(init?.method === "POST" ? {} : ghdOf(url.split("?")[0]!));
  if (url.includes("/plugin-view/") && GHB) return Response.json(init?.method === "POST" ? {} : ghbOf(url.split("?")[0]!));
  if (url.includes("/plugin-view/") && TODO) return Response.json(init?.method === "POST" ? {} : todoOf(url.split("?")[0]!));
  if (url.includes("/plugin-view/") && GH) return Response.json(init?.method === "POST" ? {} : ghOf(url.split("?")[0]!));
  if (url.includes("/plugin-view/")) return Response.json(init?.method === "POST" ? {} : AGENTS ? AGENTS_VIEW : POSTERS ? POSTERS_FX.view : BGM_DETAIL ? BGM_DETAIL_FX.view : VIEW);
  return new Response("", { status: 503 });
};
localStorage.setItem(STORAGE_REFRESH, "mock");

/** 对照: 总览 "需要我" 同款分组列表 (Panel + ItemGroup + Item)。 */
function Reference() {
  const rows = [
    { t: "DSH 请求部署到生产", d: "镜像已推送, 健康检查通过", m: "1 分钟前" },
    { t: "GitHub: 有新的登录", d: "Linux · Chrome, 不是你就去改密码", m: "8 分钟前" },
    { t: "邮件", d: "5 封未读", m: "已启用" },
  ];
  return (
    <KitBlock title="需要我" icon={<AgentIcon />} count={rows.length}>
      <ItemGroup size="default" className="-mx-2">
        {rows.map((r) => (
          <Item key={r.t}>
            <ItemContent>
              <ItemTitle>
                <ItemTrigger>{r.t}</ItemTrigger>
              </ItemTitle>
              <ItemDescription>{r.d}</ItemDescription>
            </ItemContent>
            <ItemMeta>
              <Badge variant="secondary">{r.m}</Badge>
            </ItemMeta>
          </Item>
        ))}
      </ItemGroup>
    </KitBlock>
  );
}

/** 页面就是 app.page 插槽的外框 (KitPage: 页头, 徽章, 特色背景), 左边主应用同款列表对照, 右边插件界面。 */
/** &agents 时同 ui/dev/harness: 默认暗色 ink, &theme=light 看浅色。 */
function useAgentsTheme() {
  const { setMode, setAccent } = useTheme();
  useEffect(() => {
    if (!AGENTS && !MEDIA && !POSTERS && !BGM_DETAIL && !GH && !TODO && !GHB && !GHD && !GHH && !GHR && !KB && !GHF) return;
    setMode((new URLSearchParams(location.search).get("theme") ?? "dark") as ThemeMode);
    setAccent("ink");
    // setMode / setAccent 每次都是新函数, 放进依赖会一直重设主题
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

export default function PluginViewHarness() {
  useAgentsTheme();
  if (V113) return <V113Harness />;
  if (AGENTS)
    return (
      <div className="h-dvh bg-background">
        <KitPage title="Agent 活动" sub="插件界面 1.3 的 Agent 节点 (#612): 需要你看, 自上次查看以来, 分组头, Agent 卡片, 时间线, 文件片, 行尾常显动作" icon={<LayoutGrid />}>
          <PluginView plugin="hengxin666.demo" view="agents" bare />
        </KitPage>
        <KitToaster />
      </div>
    );
  if (GHF)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="足迹" sub="GitHub 页的 res.detail 插槽 (#1196): 开发看板半栏宽, 有足迹 (新建仓库 / Star 两页, 先露 8 行) / 都没有 两态都是服务端出的插件界面" icon={<LayoutGrid />}>
          <div className="grid max-w-[1200px] grid-cols-2 gap-4">
            {GHF_STATES.map((k) => (
              <KitBlock key={k} title="足迹" hint="我新建的仓库 (区分 fork) 与我 star 的仓库, 带时间, 点开 GitHub" icon={<LayoutGrid />}>
                <PluginView plugin="hengxin666.demo" view={k} bare />
              </KitBlock>
            ))}
          </div>
        </KitPage>
        <KitToaster />
      </div>
    );
  if (KB)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="看板" sub="插件界面 1.11 的看板节点 (#1308): 列头计数, 勾选圈 (颜色是优先级), 次行, 小标签; 点圈勾选, 点卡打开, 拖到别的列或右键 移到" icon={<LayoutGrid />}>
          <PluginView plugin="hengxin666.demo" view="kb" bare />
        </KitPage>
        <KitToaster />
      </div>
    );
  if (GHR)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="我在这个仓库的走势" sub="GitHub 仓库页的 repo.detail 插槽 (#1291): 仓库页整栏宽, 有动静 / 这个仓库还没动静 两态都是服务端出的插件界面 (柱状图件 KitBars)" icon={<LayoutGrid />}>
          <div className="flex flex-col gap-4">
            {GHR_STATES.map((k) => (
              <KitBlock key={k} title="我在这个仓库的走势" hint="我在这个仓库近 14 天每天的提交, PR, Issue 与评论, 近 12 周提交" icon={<LayoutGrid />}>
                <PluginView plugin="hengxin666.demo" view={k} bare />
              </KitBlock>
            ))}
          </div>
        </KitPage>
        <KitToaster />
      </div>
    );
  if (GHH)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="每日动态" sub="GitHub 接入的 overview.card (#1196): 开发看板半栏宽, 有提交 / 走势全空只剩热力且在补历史 / 没授权 三态都是服务端出的插件界面 (热力格件 KitHeat + 柱状图件 KitBars)" icon={<LayoutGrid />}>
          <div className="grid grid-cols-2 items-start gap-4">
            {GHH_STATES.map((k) => (
              <KitBlock key={k} title="每日动态" hint="近 140 天提交热力, 近 14 天每天的提交, PR, Issue 与评论, 近 12 周提交" icon={<LayoutGrid />}>
                <PluginView plugin="hengxin666.demo" view={k} bare />
              </KitBlock>
            ))}
          </div>
        </KitPage>
        <KitToaster />
      </div>
    );
  if (GHD)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="每日柱状图" sub="GitHub 接入的 overview.card (#1259): 开发看板半栏宽, 有动静 / 只有提交且在补历史 / 没授权 三态都是服务端出的插件界面 (柱状图件 KitBars)" icon={<LayoutGrid />}>
          <div className="grid grid-cols-2 items-start gap-4">
            {GHD_STATES.map((k) => (
              <KitBlock key={k} title="每日柱状图" hint="近 14 天每天的提交, PR, Issue 与评论, 近 12 周提交" icon={<LayoutGrid />}>
                <PluginView plugin="hengxin666.demo" view={k} bare />
              </KitBlock>
            ))}
          </div>
        </KitPage>
        <KitToaster />
      </div>
    );
  if (GHB)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="未合入分支" sub="GitHub 接入的 overview.card (#1248): 开发看板半栏宽, 有分支 / 都合进去了 / 没授权 三态都是服务端出的插件界面" icon={<LayoutGrid />}>
          <div className="grid grid-cols-2 items-start gap-4">
            {GHB_STATES.map((k) => (
              <KitBlock key={k} title="未合入分支" hint="关注仓库里最近有提交, 还没合入默认分支的分支" icon={<GitBranch />}>
                <PluginView plugin="hengxin666.demo" view={k} bare />
              </KitBlock>
            ))}
          </div>
        </KitPage>
        <KitToaster />
      </div>
    );
  if (TODO)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="点子待办" sub="#1362: 上排 插件详情 plugin.detail 的外部接入 (没发过 / 刚新建 / 有一把在用), 下排 空间面板 space.panel 的共享给我的 (有共享 / 没人共享); 都是服务端出的插件界面" icon={<LayoutGrid />}>
          <div className="flex flex-wrap items-start gap-5">
            {TODO_EXT_STATES.map((k) => (
              <div key={k} className="w-[340px] shrink-0">
                <KitFold title="外部接入" defaultOpen>
                  <PluginView plugin="hengxin666.demo" view={k} bare />
                </KitFold>
              </div>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-start gap-5">
            {TODO_SHARED_STATES.map((k) => (
              <div key={k} className="w-[420px] shrink-0">
                <KitBlock title="共享给我的">
                  <PluginView plugin="hengxin666.demo" view={k} bare />
                </KitBlock>
              </div>
            ))}
          </div>
        </KitPage>
        <KitToaster />
      </div>
    );
  if (GH)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="GitHub 授权" sub="插件详情 plugin.detail 状态段 (#1237): 左 主应用详情页同款块, 右 三态 (没授权 / 拿到授权码 / 已授权) 都是服务端出的插件界面" icon={<LayoutGrid />}>
          <div className="flex flex-wrap items-start gap-5">
            <div className="w-[340px] shrink-0">
              <KitBlock title="已安装">
                <KitRowGroup inset={false}>
                  <KitRow title="自动更新" sub="管理员放行新版后自动换上。群, 密钥, 待办都不变。" actions={<Switch aria-label="自动更新" checked />} />
                  <KitRow title="插件的群" value="1105" />
                </KitRowGroup>
              </KitBlock>
            </div>
            {GH_STATES.map((k) => (
              <div key={k} className="w-[340px] shrink-0">
                <KitFold title="GitHub 授权" defaultOpen>
                  <PluginView plugin="hengxin666.demo" view={k} bare />
                </KitFold>
              </div>
            ))}
          </div>
        </KitPage>
        <KitToaster />
      </div>
    );
  if (BGM_DETAIL)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="番剧详情" sub="#2204: 状态下拉, 我的评价与十星弹层, 剧集格四态与讨论数, 插件主色; 左边宽栏, 右边手机宽 390" icon={<LayoutGrid />}>
          <div className="flex items-start gap-6">
            <div className="min-w-0 flex-1">
              <PluginView plugin="hengxin666.demo" view="bgmdetail" bare />
            </div>
            <div className="w-[390px] shrink-0 rounded-md border border-sem-border p-3">
              <PluginView plugin="hengxin666.demo" view="bgmdetail" bare />
            </div>
          </div>
        </KitPage>
        <KitToaster />
      </div>
    );
  if (POSTERS)
    return (
      <div className="min-h-dvh bg-background">
        <KitPage title="海报墙" sub="插件界面 1.4 的海报节点 (#909): 左边宽栏, 右边手机宽 390, 列数随宽度自适应" icon={<LayoutGrid />}>
          <div className="flex items-start gap-6">
            <div className="min-w-0 flex-1">
              <PluginView plugin="hengxin666.demo" view="posters" bare />
            </div>
            <div className="w-[390px] shrink-0 rounded-md border border-sem-border p-3">
              <PluginView plugin="hengxin666.demo" view="posters" bare />
            </div>
          </div>
        </KitPage>
        <KitToaster />
      </div>
    );
  return (
    <div className="h-dvh bg-background">
      <KitPage title="比价" sub="插件页面 (app.page 插槽) 的外框与主应用同款件对照" icon={<Tag />}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="min-w-0">
            <Reference />
          </div>
          <div className="min-w-0">
            <KitBlock title="慢慢买" icon={<LayoutGrid />}>
              <PluginView plugin="hengxin666.mmb" view="board" bare />
            </KitBlock>
          </div>
        </div>
      </KitPage>
      <KitToaster />
    </div>
  );
}
