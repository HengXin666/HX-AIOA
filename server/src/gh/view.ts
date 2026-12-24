import { GH_PLUGIN_ID, parseGhRules, type GhDevice, type GhRepo, type GhRules, type GhStatus, type PluginView, type ViewNode, type ViewReply, type ViewRow } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { pushPData } from "../plugins/notify";
import type { PluginContext, ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import type { GhHub } from "./hub";
import type { GhService } from "./service";

// GitHub 授权界面 (#1237, H9 第一块): 原来两端各手写一份 (Web GhAuth.tsx, 安卓 GhSection.kt), 现在由这里拼, 挂插槽 plugin.detail
export const GH_VIEW = `${GH_PLUGIN_ID}.auth`;
// pdata_sync 的集合名: gh 不存 pdata, 只借这一帧叫开着的界面重取
const GH_COLL = "auth";
const OPS_SHOWN = 8;
const TOKEN_MIN = 20;
const PAT_URL = "https://github.com/settings/personal-access-tokens/new";
const PUSHED_DAYS: [string, string][] = [
  ["0", "不按时间"],
  ["365", "近一年"],
  ["90", "近 90 天"],
  ["30", "近 30 天"],
];

export const GH_CALL = {
  device: "device",
  poll: "poll",
  token: "token",
  rules: "rules",
  repo: "repo",
  agent: "agent",
  fresh: "fresh",
  revoke: "revoke",
} as const;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const on = (v: unknown) => v === true || v === "true";

/** 写成功后推一帧: 各端开着的授权界面 (refresh.data) 重取, 不轮询。 */
const changed = (core: Core, uid: string) => pushPData(core, uid, GH_PLUGIN_ID, GH_COLL, Date.now());

const statusOf = (core: Core, hub: GhHub, svc: GhService): GhStatus => {
  const auth = svc.auth();
  return { rules: svc.store.rules(), device: hub.deviceOk, agents: svc.agents(core), ops: svc.store.ops(), ...(auth ? { auth } : {}) };
};

/** 没授权: 设备码 (在任何登录了 GitHub 的设备上输入) 或粘贴令牌; dev 给了是拿到码之后那一步。 */
function authorize(device: boolean, dev?: GhDevice): ViewNode[] {
  const hint = device ? "在任何登录了 GitHub 的设备上打开地址, 输入授权码。" : "服务端没配齐 GH_CLIENT_ID 和 GH_CLIENT_SECRET, 设备码不可用, 先用令牌。";
  const step = dev
    ? [
        ui.kv([ui.cell("授权码", dev.userCode), { label: "有效到", time: ui.time(dev.expires, "datetime") }]),
        ui.link("打开 GitHub 输入授权码", dev.verifyUrl),
        ui.text("在 GitHub 上点 Authorize 之后回来点下面的按钮。", { tone: "muted", size: "s" }),
        ui.actions([ui.action(GH_CALL.poll, "我已授权", { tone: "primary", icon: "check", args: { id: dev.id } }), ui.action(GH_CALL.device, "重新获取", { icon: "refresh-cw" })]),
      ]
    : [ui.text(hint, { tone: "muted", size: "s" }), ...(device ? [ui.actions([ui.action(GH_CALL.device, "获取授权码", { icon: "monitor" })])] : [])];
  return [
    ui.section("设备码授权", step),
    ui.section("粘贴令牌", [
      ui.text("fine-grained token, 仓库按需选, 权限给 Issues 读写。不能自动续期。", { tone: "muted", size: "s" }),
      ui.form("pat", [{ name: "token", label: "令牌", type: "text", placeholder: "github_pat_..." }], [ui.action(GH_CALL.token, "保存令牌", { tone: "primary" })]),
      ui.link("去 GitHub 新建令牌", PAT_URL),
    ]),
  ];
}

// 开关行: 右侧写当前状态, 行尾常显一个切换按钮 (pin), 不用点开就能改
function switchRow(id: string, title: string, sub: string, on: boolean, call: string, args: Record<string, string>, words: [string, string], extra: Partial<ViewRow> = {}): ViewRow {
  return { id, title, subtitle: sub, value: on ? words[0] : words[1], tone: on ? "success" : "muted", pin: true, actions: [ui.action(call, on ? "关闭" : "打开", { args: { ...args, on: !on } })], ...extra };
}

function repoRow(r: GhRepo, rules: GhRules): ViewRow {
  const manual = rules.repos?.includes(r.repo) ? "手动放行" : rules.deny?.includes(r.repo) ? "手动排除" : "";
  const pushed = r.pushed ? { facts: [{ label: "最近提交", time: ui.time(r.pushed, "date") }] } : {};
  return switchRow(r.repo, r.repo, [r.private ? "私有" : "公开", manual].filter(Boolean).join(", "), r.allowed, GH_CALL.repo, { repo: r.repo }, ["放行", "未放行"], pushed);
}

/** 已授权: 账号, 仓库范围 (规则 + 逐个开关), 能用它的云 Agent, 最近操作, 撤销授权。 */
function authed(st: GhStatus & { auth: NonNullable<GhStatus["auth"]> }, repos: GhRepo[] | string): ViewNode[] {
  const a = st.auth;
  const rules = st.rules;
  const list = typeof repos === "string" ? [ui.banner("danger", repos, { title: "仓库列表没取到", action: ui.action(GH_CALL.fresh, "重试") })] : [ui.list(repos.map((r) => repoRow(r, rules)), "令牌看不到任何仓库")];
  const allowed = typeof repos === "string" ? 0 : repos.filter((r) => r.allowed).length;
  return [
    ui.section("GitHub 账号", [
      ui.kv([ui.cell("账号", a.login), ui.cell("方式", a.kind === "pat" ? "令牌" : "设备码授权"), ...(a.expires ? [{ label: "令牌到期", time: ui.time(a.expires, "datetime"), hint: a.renewable ? "自动续期" : "不能自动续期" }] : [])]),
      ui.text("令牌加密存在你的服务端, 不下发给浏览器和任何 Agent。", { tone: "muted", size: "s" }),
    ]),
    ui.section("仓库范围", [
      ui.text("GitHub 上授权的仓库是上限, 这里再收窄。手动开关的仓库优先于规则。", { tone: "muted", size: "s" }),
      ui.form(
        "rules",
        [
          { name: "pushedDays", label: "按最近推送收窄", type: "select", value: String(rules.pushedDays ?? 0), options: PUSHED_DAYS.map(([value, label]) => ({ value, label })) },
          { name: "public", label: "全部公开仓库", type: "switch", value: Boolean(rules.public) },
          { name: "private", label: "全部私有仓库", type: "switch", value: Boolean(rules.private) },
        ],
        [ui.action(GH_CALL.rules, "保存")],
        true,
      ),
    ]),
    ui.section(typeof repos === "string" ? "仓库" : `仓库 · 放行 ${allowed} / ${repos.length}`, [...list, ui.actions([ui.action(GH_CALL.fresh, "刷新列表", { icon: "refresh-cw" })])]),
    ...(st.agents.length
      ? [
          ui.section("能用它的云 Agent", [
            ui.text("声明了依赖的插件 Agent 默认打开, 其他默认关。", { tone: "muted", size: "s" }),
            ui.list(
              st.agents.map((g) => switchRow(g.keyId, g.name, `${g.channel}${g.dep ? ", 插件声明了依赖" : ""}`, g.allowed, GH_CALL.agent, { keyId: g.keyId }, ["可用", "不可用"])),
            ),
          ]),
        ]
      : []),
    ...(st.ops.length
      ? [
          ui.section("最近操作", [
            ui.list(
              st.ops.slice(0, OPS_SHOWN).map((o, i) => ({
                id: String(i),
                title: `${o.by} ${o.op} ${o.repo.split("/")[1] ?? o.repo}${o.issue ? `#${o.issue}` : ""}`,
                value: o.ok ? "成功" : "失败",
                ...(o.ok ? {} : { tone: "danger" as const, ...(o.note ? { note: o.note } : {}) }),
                facts: [{ label: "时间", time: ui.time(o.ts, "datetime") }],
              })),
            ),
          ]),
        ]
      : []),
    ui.section("危险操作", [
      ui.actions([ui.action(GH_CALL.revoke, "撤销授权", { tone: "danger", icon: "trash-2", confirm: "撤销 GitHub 授权? 服务端删掉令牌, 依赖它的插件 Agent 不能再操作 GitHub。" })]),
    ]),
  ];
}

/** 整个授权界面; fresh: 绕过仓库列表缓存。数据变了由 pdata_sync 叫重取 (refresh.data), 不定时拉。 */
export async function renderGh(hub: GhHub, uid: string, ctx: PluginContext, fresh = false, dev?: GhDevice): Promise<PluginView> {
  const core = ctx.core();
  const svc = hub.of(uid);
  const st = statusOf(core, hub, svc);
  const auth = st.auth;
  if (!auth) return ui.view(authorize(st.device, dev), { refresh: { data: true } });
  const repos = await svc.repos(fresh).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  return ui.view(authed({ ...st, auth }, repos), { refresh: { data: true } });
}

/** 动作: 全走 GhService 原有方法 (与 REST 接口同一份逻辑), 写成功后推 pdata_sync。 */
export async function actGh(hub: GhHub, uid: string, call: string, args: ViewArgs, ctx: PluginContext): Promise<ViewReply | void> {
  const core = ctx.core();
  const svc = hub.of(uid);
  const rules = svc.store.rules();
  switch (call) {
    case GH_CALL.device:
      return { view: await renderGh(hub, uid, ctx, false, await svc.startDevice()) };
    case GH_CALL.poll: {
      const r = await svc.pollDevice(str(args.id));
      if (r.status === "pending") return { toast: "GitHub 上还没点 Authorize, 点完再按一次" };
      if (r.status === "done") {
        changed(core, uid);
        return { view: await renderGh(hub, uid, ctx, true), toast: `已授权 ${r.auth?.login ?? "GitHub"}` };
      }
      return { view: await renderGh(hub, uid, ctx), toast: r.status === "denied" ? "你在 GitHub 上拒绝了授权" : "码已过期, 重新获取" };
    }
    case GH_CALL.token: {
      const token = str(args.token).trim();
      if (token.length <= TOKEN_MIN) throw new ApiFail(400, "bad_request", "令牌太短, 完整粘贴 github_pat_ 开头的整段");
      const a = await svc.setPat(token);
      changed(core, uid);
      return { view: await renderGh(hub, uid, ctx, true), toast: `已授权 ${a.login}` };
    }
    case GH_CALL.rules: {
      const days = Number(args.pushedDays) || undefined;
      const next = parseGhRules({ ...rules, pushedDays: days, public: on(args.public), private: on(args.private) });
      if (typeof next === "string") throw new ApiFail(400, "bad_request", next);
      svc.store.setRules(next);
      return void changed(core, uid);
    }
    case GH_CALL.repo: {
      const repo = str(args.repo);
      const ok = rules.repos ?? [];
      const deny = rules.deny ?? [];
      const allow = on(args.on);
      svc.store.setRules({ ...rules, repos: allow ? [...ok.filter((x) => x !== repo), repo] : ok.filter((x) => x !== repo), deny: allow ? deny.filter((x) => x !== repo) : [...deny.filter((x) => x !== repo), repo] });
      return void changed(core, uid);
    }
    case GH_CALL.agent:
      svc.store.setGrant(str(args.keyId), on(args.on));
      return void changed(core, uid);
    case GH_CALL.fresh:
      return { view: await renderGh(hub, uid, ctx, true) };
    case GH_CALL.revoke:
      svc.revoke();
      changed(core, uid);
      return { toast: "已撤销 GitHub 授权" };
  }
  throw new ApiFail(400, "bad_request", `没有动作 ${call}`);
}
