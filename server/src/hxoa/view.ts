import { HXOA_PAGE_MOUNT, HXOA_VIEW, HXOA_HOME_SINCE, HXOA_KIND_AGENT, HXOA_PLACEHOLDER_TEXT, HXOA_TEMP_TEXT, VIEW_CARD_STATE, hxoaPlaceholders, hxoaPrimaryRemote, hxoaWsKey, type HxoaPlaceholder, hxoaAtLeast, hxoaSplitTokens, hxoaHomeChoices, hxoaHomeLibs, hxoaIsHomeLib, hxoaSplit, type HxoaBrowse, type HxoaConn, type HxoaState, type HxoaToken, type HxoaWorkspace, type PluginView, type ViewBadge, type ViewCardState, type ViewCell, type ViewNode, type ViewRow } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { tokenStates } from "./activity-view";
import { orderSection } from "./order";
import { reachTook, type HxoaReachCheck, type HxoaService } from "./service";

// hxoa 管理界面 (#216): 由服务端拼 plugin-view, 挂 app.page, 两端用 AIOA Kit 画; 原来两端手写的 hxoa 分组 (#144, #155) 退役
export { HXOA_VIEW };
export const HXOA_MOUNT = HXOA_PAGE_MOUNT;
export const HXOA_EMPTY = "还没有接入。在 hxoa 面板 \"远程管理\" 里建管理令牌 (hxadm_ 开头), 再在下面接入。";
const STATE_FAIL = "连不上这台 hxoa";
const PATHS_MAX = 80;
const clip = (s: string) => (s.length > PATHS_MAX ? `${s.slice(0, PATHS_MAX - 1)}…` : s);
// 令牌的状态词取自活动页: 每个令牌最活跃的那个 Agent
type TokStates = Map<string, ViewCardState>;
// AIOA 颁发给 Agent 的连接令牌 id (#1063), 这些与只为它们配对建的 home 库令牌收进 Agent 临时一段
export type Issued = ReadonlySet<string>;
const NONE: Issued = new Set();
const NO_KEYS: ReadonlySet<string> = new Set();

/** 占位一行 (hxoa#87): 别的机器有这仓库, 这台还没有; 点开才同步 (懒建), 也能就地禁止映射。 */
export function placeholderRow(conn: string, p: HxoaPlaceholder): ViewRow {
  const T = HXOA_PLACEHOLDER_TEXT;
  return {
    id: `p:${conn}:${p.key}`,
    title: p.name,
    subtitle: `${p.from} 有 · ${p.remote}`,
    value: T.value,
    tone: "muted",
    badges: [ui.badge(T.badge)],
    detail: [
      ui.text(T.note),
      ui.actions([
        ui.action("materialize", T.sync, { args: { conn, key: p.key }, tone: "primary", icon: "download", confirm: `把 ${p.name} 同步到这台? 在已有代码位置的同级目录建 ${p.dir}, 只拉提交与目录树` }),
        ui.action("nomap", T.nomap, { args: { key: p.key, on: true }, confirm: `禁止映射 ${p.name}? 所有机器上都不再出它的占位` }),
      ]),
    ],
  };
}

/** 默认收起的一组 (#1063, hxoa#87): 用 tree 节点不用嵌套 section, home 库段里的工作区展开后也不超 plugin-view 的 4 层嵌套 (超了整页 500)。 */
const tempFold = (id: string, title: string, summary: string, rows: ViewRow[]): ViewNode[] =>
  rows.length ? [ui.tree([{ id: `temp:${id}`, title, summary: [ui.cell("", summary)], open: false, rows }])] : [];

/** worker 工作树一行 (同 hxoa 本机面板): 分支 · 领先 · 落后 · 未提交。 */
function workerLine(t: HxoaToken): string | undefined {
  const w = t.worker;
  if (!w) return undefined;
  if (!w.exists) return "首次连接时创建工作树";
  return [w.branch, `领先 ${w.ahead || 0}`, `落后 ${w.behind || 0}`, ...(w.dirty?.length ? [`未提交 ${w.dirty.length}`] : [])].join(" · ");
}

/** 一个工作区的连接令牌: 连接提示 / 合并 / 删除常显 (同本机面板); 只读与开放目录是标签, 目录列在小事实里 (pin 行不展开)。 */
export function tokenRow(conn: string, t: HxoaToken, st?: ViewCardState): ViewRow {
  const w = t.worker;
  const args = { conn, tok: t.id };
  // 有提交领先或有未提交时才能合并; 只读连接 hxoad 不让合并
  const canMerge = !!w?.exists && !t.ro && (Number(w.ahead || 0) > 0 || (w.dirty?.length ?? 0) > 0);
  const seen = t.lastSeen && Number.isFinite(Date.parse(t.lastSeen)) ? Date.parse(t.lastSeen) : undefined;
  const facts: ViewCell[] = [
    ui.cell("操作", `${t.ops} 次`),
    ...(t.lastIp ? [ui.cell("IP", t.lastIp)] : []),
    ...(seen ? [{ label: "上次", time: ui.time(seen, "ago") }] : []),
    ...(t.paths?.length ? [{ ...ui.cell("只开放", clip(t.paths.join(", "))), hint: t.ro ? "只读, 只能碰这些目录" : "只能碰这些目录, 不能执行命令" }] : []),
  ];
  const badges: ViewBadge[] = [
    ...(st ? [ui.badge(VIEW_CARD_STATE[st].label, VIEW_CARD_STATE[st].tone, st === "doing")] : []),
    ...(t.ro ? [ui.badge("只读", "warning")] : []),
    ...(t.paths?.length ? [ui.badge(`限 ${t.paths.length} 个路径`, "warning")] : []),
    ...(t.auto ? [ui.badge("配对自动建")] : []),
  ];
  const sub = workerLine(t);
  return {
    id: `t:${t.id}`,
    title: t.label,
    ...(sub ? { subtitle: sub } : {}),
    value: t.online ? "在线" : "离线",
    tone: t.online ? "success" : "muted",
    facts,
    badges,
    pin: true,
    actions: [
      ui.action("prompt", "连接提示", { args, icon: "link" }),
      ...(canMerge ? [ui.action("merge", "合并", { args, icon: "git-branch", confirm: `合并 ${t.label} 的改动? 把 ${w!.branch} 合并到用户当前的分支。` })] : []),
      ui.action("dropToken", "删除", { args, tone: "danger", icon: "trash-2", confirm: `删除令牌 ${t.label}? 它会立刻失去访问权。没合并的 worker 分支会保留。` }),
    ],
  };
}

/**
 * 工作区一行: 名称, 目录, 我的令牌 "n 在线 / 共 m", 是否关联 home 库 (收起时就看得到); 点开是我的令牌, 新建令牌, 开关与 home 库;
 * Agent 临时的 (#1063) 不占这一行的数, 只标 "Agent 临时 n", 点开后收在默认收起的一段里, 想看再展开。
 */
export function workspaceRow(c: HxoaConn, st: HxoaState, w: HxoaWorkspace, states: TokStates = new Map(), issued: Issued = NONE, nomap: ReadonlySet<string> = NO_KEYS): ViewRow {
  const conn = c.id;
  // 有远端的才谈得上映射到别的机器 (hxoa#87)
  const key = hxoaPrimaryRemote(w.remotes ?? []) ? hxoaWsKey(conn, w) : undefined;
  const banned = !!key && nomap.has(key);
  const args = { conn, ws: w.id };
  const homeOk = hxoaAtLeast(st.server, HXOA_HOME_SINCE);
  const libs = hxoaHomeLibs(st.server);
  const isLib = hxoaIsHomeLib(w, st.workspaces);
  const { usedBy, choices } = hxoaHomeChoices(st.workspaces, w.id, st.server);
  const home = w.home ? st.workspaces.find((x) => x.id === w.home) : undefined;
  const { mine, temp } = hxoaSplitTokens(w.tokens, issued, st.workspaces.flatMap((x) => x.tokens));
  const on = (ts: HxoaToken[]) => ts.filter((t) => t.online).length;
  const rows = (ts: HxoaToken[]) => ts.map((t) => tokenRow(conn, t, states.get(t.id)));
  const fields = [
    { name: "workers", label: "每个令牌一个 git 工作树 (worker 模式)", type: "switch" as const, value: w.workers },
    { name: "exec", label: "允许执行命令", type: "switch" as const, value: w.exec },
    ...(homeOk && !isLib ? [{ name: "home", label: "关联 home 库", type: "select" as const, value: w.home ?? "", options: [{ value: "", label: "不关联" }, ...choices.concat(home && !choices.includes(home) ? [home] : []).map((x) => ({ value: x.id, label: x.name }))] }] : []),
  ];
  const more = [
    ...(homeOk && !isLib && !w.home ? [ui.action("newHome", "新建 home 库并关联", { args, icon: "plus" })] : []),
    ...(libs && !isLib && !w.home ? [ui.action("setLib", "登记为 home 库", { args: { ...args, on: true }, confirm: `把 ${w.name} 登记为 home 库? 它会和代码位置分开列, 不能再关联别的 home 库` })] : []),
    ...(libs && w.homeLib && !usedBy.length ? [ui.action("setLib", "改回普通代码位置", { args: { ...args, on: false } })] : []),
    ...(key ? [ui.action("nomap", banned ? HXOA_PLACEHOLDER_TEXT.allow : HXOA_PLACEHOLDER_TEXT.nomap, { args: { key, on: !banned }, ...(banned ? {} : { confirm: `禁止映射 ${w.name}? 别的机器上不再出它的占位, 已经同步过去的不动` }) })] : []),
    ui.action("dropWs", "移除代码位置", { args, tone: "danger", confirm: `从 hxoa 移除代码位置 ${w.name}? 目录本身不会删`, icon: "trash-2" }),
  ];
  const detail: ViewNode[] = [
    ...(isLib ? [ui.kv([ui.cell("关联它的项目", usedBy.length ? usedBy.map((x) => x.name).join(", ") : "还没有")])] : []),
    ui.list(rows(mine), temp.length ? HXOA_TEMP_TEXT.empty : "还没有连接令牌"),
    ...tempFold(`${conn}:${w.id}`, HXOA_TEMP_TEXT.title, HXOA_TEMP_TEXT.summary(temp.length, on(temp)), rows(temp)),
    ui.form(`tok-${w.id}`, [{ name: "label", label: "身份名", type: "text", placeholder: "字母数字 . _ -, 最长 32" }], [ui.action("addToken", "新建连接令牌", { args, tone: "primary", icon: "plus" })]),
    ui.form(`ws-${w.id}`, fields, [ui.action("patchWs", "保存", { args })], true),
    ui.actions(more),
  ];
  const homeBadge = isLib ? [ui.badge(usedBy.length ? `home 库 · ${usedBy.length} 个项目` : "home 库")] : home ? [ui.badge(`home: ${home.name}`, "primary")] : [];
  return {
    id: `w:${conn}:${w.id}`,
    title: w.name || w.path,
    subtitle: w.path,
    value: `${on(mine)} 在线 / 共 ${mine.length}`,
    tone: on(mine) ? "success" : "muted",
    ...(w.branch ? { facts: [ui.cell("分支", w.branch)] } : {}),
    badges: [...homeBadge, ...(w.workers ? [ui.badge("worker")] : []), ...(temp.length ? [ui.badge(HXOA_TEMP_TEXT.badge(temp.length))] : []), ...(banned ? [ui.badge(HXOA_PLACEHOLDER_TEXT.nomapBadge, "warning")] : []), ...(!w.exec ? [ui.badge("不能执行命令", "warning")] : [])],
    detail,
  };
}

/** hxoad 自己最近一次公网自测不通时, 接入段顶上的黄色提示; 隧道进程在跑时点明 "在跑但公网不通", 免得和下面的 "隧道 running" 打架。 */
function reachWarn(st: HxoaState): ViewNode[] {
  const l = st.reach?.last;
  if (!l || l.ok) return [];
  const title = st.tunnel?.state === "running" ? "隧道在跑, 但公网自检失败" : "这台 hxoa 最近一次公网自测不通";
  return [ui.banner("warning", `${l.detail || "从公网连不到这台 hxoad"}。现在复制的连接提示, AI 可能连不进来。`, { title })];
}

/** 一台 hxoa: 状态, 工作区列表, 添加工作区 (先选目录), 改名与移除接入。 */
export function connSection(c: HxoaConn, st: HxoaState | string, states: TokStates = new Map(), issued: Issued = NONE, nomap: ReadonlySet<string> = NO_KEYS, holes: readonly HxoaPlaceholder[] = []): ViewNode {
  const args = { conn: c.id };
  const manage = ui.actions([
    ...(c.hello && typeof st !== "string" ? [ui.action("browse", "添加代码位置", { args: { ...args, path: "" }, tone: "primary", icon: "folder" })] : []),
    ui.action("refresh", "刷新", { icon: "refresh-cw" }),
    ui.action("dropConn", "移除接入", { args, tone: "danger", confirm: `移除 ${c.name}? 只删这里存的管理令牌, 不动那台机器`, icon: "trash-2" }),
  ]);
  if (c.kind === HXOA_KIND_AGENT) return ui.section(c.name, [ui.banner("warning", "旧版接入 (工作区令牌), 需要用管理令牌重新接入", { title: c.base }), manage]);
  if (typeof st === "string") return ui.section(c.name, [ui.banner("danger", st, { title: c.base }), manage]);
  const facts = [ui.cell("版本", st.server), ui.cell("地址", st.publicUrl || c.base), ...(st.tunnel ? [ui.cell("隧道", st.tunnel.state, st.tunnel.error ? "danger" : st.tunnel.state === "running" ? "success" : "muted")] : [])];
  // 与 hxoa 面板一致: 项目工作区与 home 库分开列
  const { projects, libs } = hxoaSplit(st.workspaces);
  const wsRow = (w: HxoaWorkspace) => workspaceRow(c, st, w, states, issued, nomap);
  // hxoad 标了 temp 的工作区 (hxoa#87 hxoad 侧分类) 收进默认收起的一组
  const own = projects.filter((w) => !w.temp);
  const temp = projects.filter((w) => w.temp);
  const libList = libs.length ? [ui.section("home 库", [ui.list(libs.map(wsRow))])] : [];
  const holeList = holes.length ? [ui.section(HXOA_PLACEHOLDER_TEXT.title, [ui.list(holes.map((p) => placeholderRow(c.id, p)))], { fold: true, summary: HXOA_PLACEHOLDER_TEXT.summary(holes.length) })] : [];
  return ui.section(c.name, [...reachWarn(st), ui.kv(facts), ui.list(own.map(wsRow), "这台 hxoa 还没有代码位置"), ...tempFold(c.id, HXOA_TEMP_TEXT.wsTitle(temp.length), "Agent 调度时建的, 需要时展开", temp.map(wsRow)), ...holeList, ...libList, manage], { summary: `${own.length} 个工作区, ${libs.length} 个 home 库` });
}

const addConnForm = (): ViewNode =>
  ui.section("接入 hxoa", [
    ui.form("conn", [
      { name: "name", label: "名字", type: "text", placeholder: "如 家里的电脑" },
      { name: "base", label: "地址", type: "text", placeholder: "https://..." },
      { name: "token", label: "管理令牌", type: "text", placeholder: "hxadm_ 开头" },
    ], [ui.action("addConn", "接入", { tone: "primary", icon: "plug" })]),
  ], { fold: true, summary: "hxoa 面板 远程管理 里建的管理令牌" });

/** 整页: 两台以上时先是机器顺序, 再每台 hxoa 一段, 最后是接入表单; 连不上的那台只坏它自己那段。令牌的状态词取活动, 取不到就不标。 */
export async function renderHxoa(svc: HxoaService, order: readonly { id: string; name: string }[] = [], issuedOf: (conn: string) => Issued = () => NONE): Promise<PluginView> {
  // 各台按全局机器顺序排 (#749), 机器顺序一段放在最前
  const at = (c: HxoaConn) => (order.some((m) => m.id === c.id) ? order.findIndex((m) => m.id === c.id) : order.length);
  const conns = (await svc.list()).sort((a, b) => at(a) - at(b));
  const live = (c: HxoaConn) => c.hello && c.kind !== HXOA_KIND_AGENT;
  const [states, acts] = await Promise.all([
    Promise.all(conns.map((c) => (live(c) ? svc.state(c.id).catch((e: unknown) => (e instanceof Error ? e.message : STATE_FAIL)) : Promise.resolve(c.error ?? STATE_FAIL)))),
    Promise.all(conns.map((c) => (live(c) ? svc.activity(c.id).catch(() => undefined) : Promise.resolve(undefined)))),
  ]);
  const nomap = svc.nomap();
  const holes = hxoaPlaceholders(conns.map((c, i) => ({ id: c.id, name: c.name, state: typeof states[i] === "string" ? null : states[i]! })), nomap);
  const body = conns.length ? conns.map((c, i) => connSection(c, states[i]!, tokenStates(acts[i]), issuedOf(c.id), nomap, holes.get(c.id))) : [ui.empty(HXOA_EMPTY)];
  return ui.view([...orderSection(order), ...body, addConnForm()]);
}

/** 连接提示的公网检查没过 (同本机面板 PromptDialog): 一屏红色提示与原因, 只能 "返回" (左, 退路) 或 "仍然复制" (右, 动作, 同 confirm.md 第 4 条); made 是刚建好的令牌名。 */
export function reachFailView(name: string, chk: HxoaReachCheck, args: { conn: string; tok: string }, made?: string): PluginView {
  const took = reachTook(chk);
  return ui.view([
    ui.section(`${name} · 连接提示`, [
      ui.banner("danger", chk.detail, { title: "公网现在连不上, 粘贴给 AI 也连不进来" }),
      ui.kv([ui.cell("地址", chk.url), ...(took ? [ui.cell("用时", took)] : []), ...(made ? [ui.cell("已建令牌", made, "success")] : [])]),
      ui.text("先把那台 hxoa 的公网访问修好, 或换一种穿透方式, 再复制。"),
      ui.actions([ui.action("refresh", "返回"), ui.action("promptAnyway", "仍然复制", { args, tone: "danger", icon: "key-round" })]),
    ]),
  ]);
}

/** 选目录: 当前目录, 子目录 (点开进入或在这里添加), 上一级与新建文件夹。 */
export function browseView(c: HxoaConn, b: HxoaBrowse): PluginView {
  const conn = c.id;
  const rows: ViewRow[] = b.dirs.map((d) => {
    const path = `${b.path.replace(/[/\\]+$/, "")}/${d}`;
    return { id: `d:${path}`, title: d, actions: [ui.action("browse", "进入", { args: { conn, path }, icon: "folder" }), ui.action("addWs", "添加为代码位置", { args: { conn, path, name: d }, tone: "primary", icon: "plus" })] };
  });
  return ui.view([
    ui.section(`${c.name} · 选目录`, [
      ui.kv([ui.cell("当前", b.path), ui.cell("git", b.git ? "是" : "否")]),
      ui.list(rows, "没有子目录"),
      ui.form("ws", [
        { name: "name", label: "代码位置名字", type: "text", placeholder: "留空用目录名" },
        { name: "workers", label: "worker 模式", type: "switch", value: b.git },
        { name: "exec", label: "允许执行命令", type: "switch", value: true },
        ...(hxoaHomeLibs(c.hello?.server ?? "") ? [{ name: "homeLib", label: "登记为 home 库 (放共享上下文, 给项目关联)", type: "switch" as const, value: false }] : []),
      ], [ui.action("addWs", "把当前目录添加为代码位置", { args: { conn, path: b.path }, tone: "primary", icon: "plus" })]),
      ui.form("mkdir", [{ name: "name", label: "新建文件夹", type: "text" }], [ui.action("mkdir", "新建", { args: { conn, parent: b.path } })]),
      ui.actions([
        ...(b.parent && b.parent !== b.path ? [ui.action("browse", "上一级", { args: { conn, path: b.parent } })] : []),
        ui.action("refresh", "返回"),
      ]),
    ]),
  ]);
}
