import { HXOA_PAGE_MOUNT, HXOA_VIEW, HXOA_HOME_SINCE, HXOA_KIND_AGENT, hxoaAtLeast, hxoaHomeChoices, hxoaHomeLibs, hxoaIsHomeLib, hxoaSplit, type HxoaBrowse, type HxoaConn, type HxoaState, type HxoaToken, type HxoaWorkspace, type PluginView, type ViewNode, type ViewRow } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import type { HxoaService } from "./service";

// hxoa 管理界面 (#216): 由服务端拼 plugin-view, 挂 app.page, 两端用 AIOA Kit 画; 原来两端手写的 hxoa 分组 (#144, #155) 退役
export { HXOA_VIEW };
export const HXOA_MOUNT = HXOA_PAGE_MOUNT;
export const HXOA_EMPTY = "还没有接入。在 hxoa 面板 \"远程管理\" 里建管理令牌 (hxadm_ 开头), 再在下面接入。";
const STATE_FAIL = "连不上这台 hxoa";

/** 一个工作区的连接令牌: 在线与 worker 工作树状态在次行, 复制提示 / 合入 / 删除在点开后。 */
export function tokenRow(conn: string, t: HxoaToken): ViewRow {
  const w = t.worker;
  const facts = [ui.cell("操作", String(t.ops)), ...(w?.exists ? [ui.cell("分支", w.branch)] : []), ...(w?.ahead ? [ui.cell("领先", w.ahead)] : []), ...(w?.behind ? [ui.cell("落后", w.behind, "warning")] : [])];
  const args = { conn, tok: t.id };
  return {
    id: `t:${t.id}`,
    title: t.label,
    ...(t.lastSeen ? { subtitle: `上次 ${t.lastSeen}${t.lastIp ? ` · ${t.lastIp}` : ""}` } : {}),
    value: t.online ? "在线" : "离线",
    tone: t.online ? "success" : "muted",
    facts,
    badges: [...(w?.dirty?.length ? [ui.badge(`${w.dirty.length} 处未提交`, "warning")] : []), ...(t.auto ? [ui.badge("配对自动建")] : [])],
    actions: [
      ui.action("prompt", "复制连接提示", { args, icon: "key-round" }),
      ...(w?.exists ? [ui.action("merge", "合入用户分支", { args, confirm: `把 ${t.label} 的分支合进用户当前分支?` })] : []),
      ui.action("dropToken", "删除令牌", { args, tone: "danger", confirm: `删除令牌 ${t.label}? 用它连接的 Agent 会断开`, icon: "trash-2" }),
    ],
  };
}

/** 工作区一行: 名称, 目录, 在线令牌数, 是否关联 home 库 (收起时就看得到); 点开是令牌列表, 新建令牌, 开关与 home 库。 */
export function workspaceRow(c: HxoaConn, st: HxoaState, w: HxoaWorkspace): ViewRow {
  const conn = c.id;
  const args = { conn, ws: w.id };
  const homeOk = hxoaAtLeast(st.server, HXOA_HOME_SINCE);
  const libs = hxoaHomeLibs(st.server);
  const isLib = hxoaIsHomeLib(w, st.workspaces);
  const { usedBy, choices } = hxoaHomeChoices(st.workspaces, w.id, st.server);
  const home = w.home ? st.workspaces.find((x) => x.id === w.home) : undefined;
  const fields = [
    { name: "workers", label: "每个令牌一个 git 工作树 (worker 模式)", type: "switch" as const, value: w.workers },
    { name: "exec", label: "允许执行命令", type: "switch" as const, value: w.exec },
    ...(homeOk && !isLib ? [{ name: "home", label: "关联 home 库", type: "select" as const, value: w.home ?? "", options: [{ value: "", label: "不关联" }, ...choices.concat(home && !choices.includes(home) ? [home] : []).map((x) => ({ value: x.id, label: x.name }))] }] : []),
  ];
  const more = [
    ...(homeOk && !isLib && !w.home ? [ui.action("newHome", "新建 home 库并关联", { args, icon: "plus" })] : []),
    ...(libs && !isLib && !w.home ? [ui.action("setLib", "登记为 home 库", { args: { ...args, on: true }, confirm: `把 ${w.name} 登记为 home 库? 它会和项目工作区分开列, 不能再关联别的 home 库` })] : []),
    ...(libs && w.homeLib && !usedBy.length ? [ui.action("setLib", "改回普通工作区", { args: { ...args, on: false } })] : []),
    ui.action("dropWs", "移除工作区", { args, tone: "danger", confirm: `从 hxoa 移除工作区 ${w.name}? 目录本身不会删`, icon: "trash-2" }),
  ];
  const detail: ViewNode[] = [
    ...(isLib ? [ui.kv([ui.cell("关联它的项目", usedBy.length ? usedBy.map((x) => x.name).join(", ") : "还没有")])] : []),
    ui.list(w.tokens.map((t) => tokenRow(conn, t)), "还没有连接令牌"),
    ui.form(`tok-${w.id}`, [{ name: "label", label: "身份名", type: "text", placeholder: "字母数字 . _ -, 最长 32" }], [ui.action("addToken", "新建连接令牌", { args, tone: "primary", icon: "plus" })]),
    ui.form(`ws-${w.id}`, fields, [ui.action("patchWs", "保存", { args })], true),
    ui.actions(more),
  ];
  const homeBadge = isLib ? [ui.badge(usedBy.length ? `home 库 · ${usedBy.length} 个项目` : "home 库")] : home ? [ui.badge(`home: ${home.name}`, "primary")] : [];
  return {
    id: `w:${conn}:${w.id}`,
    title: w.name || w.path,
    subtitle: w.path,
    value: `${w.online} 在线`,
    tone: w.online ? "success" : "muted",
    facts: [ui.cell("令牌", String(w.tokens.length)), ...(w.branch ? [ui.cell("分支", w.branch)] : [])],
    badges: [...homeBadge, ...(w.workers ? [ui.badge("worker")] : []), ...(!w.exec ? [ui.badge("不能执行命令", "warning")] : [])],
    detail,
  };
}

/** 一台 hxoa: 状态, 工作区列表, 添加工作区 (先选目录), 改名与移除接入。 */
export function connSection(c: HxoaConn, st: HxoaState | string): ViewNode {
  const args = { conn: c.id };
  const manage = ui.actions([
    ...(c.hello && typeof st !== "string" ? [ui.action("browse", "添加工作区", { args: { ...args, path: "" }, tone: "primary", icon: "folder" })] : []),
    ui.action("refresh", "刷新", { icon: "refresh-cw" }),
    ui.action("dropConn", "移除接入", { args, tone: "danger", confirm: `移除 ${c.name}? 只删这里存的管理令牌, 不动那台机器`, icon: "trash-2" }),
  ]);
  if (c.kind === HXOA_KIND_AGENT) return ui.section(c.name, [ui.banner("warning", "旧版接入 (工作区令牌), 需要用管理令牌重新接入", { title: c.base }), manage]);
  if (typeof st === "string") return ui.section(c.name, [ui.banner("danger", st, { title: c.base }), manage]);
  const facts = [ui.cell("版本", st.server), ui.cell("地址", st.publicUrl || c.base), ...(st.tunnel ? [ui.cell("隧道", st.tunnel.state, st.tunnel.error ? "danger" : st.tunnel.state === "running" ? "success" : "muted")] : [])];
  // 与 hxoa 面板一致: 项目工作区与 home 库分开列
  const { projects, libs } = hxoaSplit(st.workspaces);
  const libList = libs.length ? [ui.section("home 库", [ui.list(libs.map((w) => workspaceRow(c, st, w)))])] : [];
  return ui.section(c.name, [ui.kv(facts), ui.list(projects.map((w) => workspaceRow(c, st, w)), "这台 hxoa 还没有项目工作区"), ...libList, manage], { summary: `${projects.length} 个工作区, ${libs.length} 个 home 库` });
}

const addConnForm = (): ViewNode =>
  ui.section("接入 hxoa", [
    ui.form("conn", [
      { name: "name", label: "名字", type: "text", placeholder: "如 家里的电脑" },
      { name: "base", label: "地址", type: "text", placeholder: "https://..." },
      { name: "token", label: "管理令牌", type: "text", placeholder: "hxadm_ 开头" },
    ], [ui.action("addConn", "接入", { tone: "primary", icon: "plug" })]),
  ], { fold: true, summary: "hxoa 面板 远程管理 里建的管理令牌" });

/** 整页: 每台 hxoa 一段, 最后是接入表单; 连不上的那台只坏它自己那段。 */
export async function renderHxoa(svc: HxoaService): Promise<PluginView> {
  const conns = await svc.list();
  const states = await Promise.all(conns.map((c) => (c.hello && c.kind !== HXOA_KIND_AGENT ? svc.state(c.id).catch((e: unknown) => (e instanceof Error ? e.message : STATE_FAIL)) : Promise.resolve(c.error ?? STATE_FAIL))));
  const body = conns.length ? conns.map((c, i) => connSection(c, states[i]!)) : [ui.empty(HXOA_EMPTY)];
  return ui.view([...body, addConnForm()]);
}

/** 选目录: 当前目录, 子目录 (点开进入或在这里添加), 上一级与新建文件夹。 */
export function browseView(c: HxoaConn, b: HxoaBrowse): PluginView {
  const conn = c.id;
  const rows: ViewRow[] = b.dirs.map((d) => {
    const path = `${b.path.replace(/[/\\]+$/, "")}/${d}`;
    return { id: `d:${path}`, title: d, actions: [ui.action("browse", "进入", { args: { conn, path }, icon: "folder" }), ui.action("addWs", "添加为工作区", { args: { conn, path, name: d }, tone: "primary", icon: "plus" })] };
  });
  return ui.view([
    ui.section(`${c.name} · 选目录`, [
      ui.kv([ui.cell("当前", b.path), ui.cell("git", b.git ? "是" : "否")]),
      ui.list(rows, "没有子目录"),
      ui.form("ws", [
        { name: "name", label: "工作区名字", type: "text", placeholder: "留空用目录名" },
        { name: "workers", label: "worker 模式", type: "switch", value: b.git },
        { name: "exec", label: "允许执行命令", type: "switch", value: true },
        ...(hxoaHomeLibs(c.hello?.server ?? "") ? [{ name: "homeLib", label: "登记为 home 库 (放共享上下文, 给项目关联)", type: "switch" as const, value: false }] : []),
      ], [ui.action("addWs", "把当前目录添加为工作区", { args: { conn, path: b.path }, tone: "primary", icon: "plus" })]),
      ui.form("mkdir", [{ name: "name", label: "新建文件夹", type: "text" }], [ui.action("mkdir", "新建", { args: { conn, parent: b.path } })]),
      ui.actions([
        ...(b.parent && b.parent !== b.path ? [ui.action("browse", "上一级", { args: { conn, path: b.parent } })] : []),
        ui.action("refresh", "返回"),
      ]),
    ]),
  ]);
}
