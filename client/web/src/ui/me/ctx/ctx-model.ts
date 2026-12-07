import {
  CTX_SCOPE_KIND_LABEL,
  CTX_TTL_MAX_DAYS,
  applyCtxFilterAll,
  ctxRuleProblem,
  ctxTtlValid,
  domainTarget,
  isCtxRule,
  type CtxFilter,
  type CtxGrant,
  type CtxGrantCreate,
  type CtxMatchKind,
  type CtxMention,
  type CtxMentionMode,
  type CtxMsg,
  type CtxPerm,
  type CtxProduct,
  type CtxRuleAction,
  type CtxRuleDraft,
  type CtxScope,
  type CtxScopeKind,
  type ProjectsView,
} from "@hx-aioa/protocol";

// 外接令牌页 (#350) 的纯逻辑: 范围选项, 颁发草稿校验, 谁能 @ 与过滤器规则的文案, 过滤预览; 不碰浏览器
export const NAME_MAX = 32;
export const PERM_LABEL: Record<CtxPerm, string> = { read: "读取", listen: "监听", send: "回帖" };
export const PERM_HINT: Record<CtxPerm, string> = { read: "查上下文, 搜索", listen: "被 @ 时唤醒", send: "以机器人身份回帖" };
export const SCOPE_KIND_LABEL = CTX_SCOPE_KIND_LABEL;
export const MENTION_LABEL: Record<CtxMentionMode, string> = { self: "仅自己", all: "所有人", list: "指定成员" };
export const MENTION_HINT: Record<CtxMentionMode, string> = { self: "只有我 @ 它才触发", all: "看得到群的人都能 @", list: "名单里的人与我" };
export const ACTION_LABEL: Record<CtxRuleAction, string> = { drop: "丢弃", mask: "屏蔽正文", redact: "打码片段", alias: "换名字" };
export const KIND_LABEL: Record<CtxMatchKind, string> = { text: "文字", file: "图片与文件", card: "卡片", bundle: "合并转发" };
export const SEND_JOIN_HINT = "发到公开项目的群会让你自动加入该项目。";

export type ScopeOption = { key: string; kind: CtxScopeKind; label: string; hint?: string; scope: CtxScope };
export type ChatRef = { channel: string; title?: string };

/** 群名: 会话里有就用标题, 没有给 channel。 */
export const roomTitle = (list: readonly ChatRef[], channel: string): string => list.find((c) => c.channel === channel)?.title || channel;

export const scopeKey = (s: CtxScope): string => (s.kind === "room" ? `room:${s.channel}` : `${s.kind}:${s.id}`);

/** 范围菜单的四档: 只列下发视图里看得到的工作区 / 项目 / 域与我的会话; 内置私聊项目与待审批的不列。 */
export function scopeOptions(view: ProjectsView, chats: readonly ChatRef[]): Record<CtxScopeKind, ScopeOption[]> {
  const wsName = new Map(view.workspaces.map((w) => [w.id, w.name]));
  const live = view.projects.filter((p) => !p.builtin && p.status === "active");
  const projOf = new Map<string, string>();
  for (const p of view.projects) for (const c of p.chats) projOf.set(c.channel, p.builtin ? "私聊" : p.name);
  const opt = (kind: CtxScopeKind, scope: CtxScope, label: string, hint?: string): ScopeOption => ({ key: scopeKey(scope), kind, label, scope, ...(hint ? { hint } : {}) });
  return {
    workspace: view.workspaces.filter((w) => w.member).map((w) => opt("workspace", { kind: "workspace", id: w.id as `w:${string}` }, w.name)),
    project: live.map((p) => opt("project", { kind: "project", id: p.id as `j:${string}` }, p.name, wsName.get(p.workspace))),
    domain: live.flatMap((p) => p.domains.map((d) => opt("domain", { kind: "domain", id: domainTarget(d.id) as `d:${string}` }, d.name, p.name))),
    room: chats.map((c) => opt("room", { kind: "room", channel: c.channel }, c.title || c.channel, projOf.get(c.channel))),
  };
}

/** 令牌行上的范围: "项目 产品组"; 现在看不到的给原 id。 */
export function scopeLabel(scope: CtxScope, options: Record<CtxScopeKind, ScopeOption[]>): string {
  const hit = options[scope.kind].find((o) => o.key === scopeKey(scope));
  const name = hit ? (hit.hint && scope.kind === "domain" ? `${hit.hint} / ${hit.label}` : hit.label) : scope.kind === "room" ? scope.channel : scope.id;
  return `${SCOPE_KIND_LABEL[scope.kind]} ${name}`;
}

const NAMES_SHOWN = 2;
/** 谁能 @ 的一句话: 指定成员列前两个名字。 */
export function mentionLabel(m: CtxMention | undefined, nameOf: (uid: string) => string): string {
  const mode = m?.mode ?? "self";
  if (mode !== "list") return MENTION_LABEL[mode];
  const users = m?.users ?? [];
  const names = users.slice(0, NAMES_SHOWN).map(nameOf).join(", ");
  return `${MENTION_LABEL.list} ${names}${users.length > NAMES_SHOWN ? ` 等 ${users.length} 人` : ""}`;
}

export const mentionOf = (mode: CtxMentionMode, users: readonly string[]): CtxMention => (mode === "list" ? { mode, users: [...users] } : { mode });

export const isExpired = (g: Pick<CtxGrant, "expires">, now: number): boolean => g.expires <= now;

/** 有效的在前 (按到期先后), 过期的垫底。 */
export function sortGrants(grants: readonly CtxGrant[], now: number): CtxGrant[] {
  return [...grants].sort((a, b) => Number(isExpired(a, now)) - Number(isExpired(b, now)) || a.expires - b.expires);
}

// 颁发第一步的产品卡片 (#413): 名字也用来认品牌头像, 其他 Agent 认不出就是中性人形
export const PRODUCT_INFO: Record<CtxProduct, { title: string; hint: string }> = {
  claude: { title: "Claude Code", hint: "Anthropic 的命令行编程 Agent" },
  codex: { title: "Codex", hint: "OpenAI 的命令行编程 Agent" },
  dsh: { title: "DSH", hint: "DeepSeek Harness" },
  omp: { title: "OMP", hint: "oh-my-pi, pi 的分支" },
  hark: { title: "Hark", hint: "云端助理, 按定时查有没有人 @" },
  other: { title: "其他 Agent", hint: "能跑命令行的任意 Agent" },
};

export type IssueDraft = { product: CtxProduct | null; name: string; scope: CtxScope | null; perms: readonly CtxPerm[]; mode: CtxMentionMode; users: readonly string[]; filter: string; ttl: string };
export const EMPTY_DRAFT: IssueDraft = { product: null, name: "", scope: null, perms: ["read", "listen", "send"], mode: "self", users: [], filter: "", ttl: "" };
export type IssueCheck = { ok: true; req: CtxGrantCreate } | { ok: false; field: "product" | "name" | "scope" | "perms" | "mention" | "ttl"; error: string };
// 收在 "更多选项" 里的字段, 出错时要展开
export type IssueField = Extract<IssueCheck, { ok: false }>["field"];
export const FOLDED_FIELDS: readonly IssueField[] = ["mention", "ttl"];

/** 选产品: 名称还空着或还是上一个产品的名字时跟着换成产品名, 主人自己改过的不动。 */
export function pickProduct(d: IssueDraft, product: CtxProduct): IssueDraft {
  const name = d.name.trim();
  const auto = !name || (d.product !== null && name === PRODUCT_INFO[d.product].title);
  return { ...d, product, name: auto && product !== "other" ? PRODUCT_INFO[product].title : auto ? "" : d.name };
}

export const TTL_ERROR = `有效期 1 到 ${CTX_TTL_MAX_DAYS} 天`;
/** 有效期输入框的文字转天数 (颁发与主人的默认有效期同用), 不是 1 到 365 的整数给 null。 */
export function parseTtl(text: string): number | null {
  const t = text.trim();
  const days = t ? Number(t) : Number.NaN;
  return ctxTtlValid(days) ? days : null;
}

/** 颁发前在页内拦住服务端必拒的输入; 有效期留空用服务端默认。 */
export function checkIssue(d: IssueDraft): IssueCheck {
  if (!d.product) return { ok: false, field: "product", error: "选一个要接入的产品" };
  const name = d.name.trim();
  if (!name || [...name].length > NAME_MAX) return { ok: false, field: "name", error: `名称 1 到 ${NAME_MAX} 个字` };
  if (!d.scope) return { ok: false, field: "scope", error: "选一个范围" };
  if (!d.perms.length) return { ok: false, field: "perms", error: "至少选一项权限" };
  if (d.mode === "list" && !d.users.length) return { ok: false, field: "mention", error: "指定成员至少选一个人" };
  const ttl = d.ttl.trim();
  const days = parseTtl(ttl);
  if (ttl && days === null) return { ok: false, field: "ttl", error: TTL_ERROR };
  const req: CtxGrantCreate = { name, scope: d.scope, perms: [...d.perms], triggers: ["mention"], mention: mentionOf(d.mode, d.users), product: d.product };
  if (d.filter) req.filter = d.filter;
  if (days !== null) req.ttlDays = days;
  return { ok: true, req };
}

/** 一条规则的一句话: "小明 在 需求评审 · 屏蔽正文"。 */
export function ruleSummary(r: CtxRuleDraft, nameOf: (id: string) => string, roomOf: (channel: string) => string): string {
  const w = r.when;
  const parts = [
    w.from?.length ? `来自 ${w.from.map(nameOf).join(", ")}` : "",
    w.rooms?.length ? `在 ${w.rooms.map(roomOf).join(", ")}` : "",
    w.kinds?.length ? `类型 ${w.kinds.map((k) => KIND_LABEL[k]).join(", ")}` : "",
    w.text !== undefined && w.text !== "" ? `正文匹配 /${w.text}/` : "",
  ].filter(Boolean);
  const what = r.do === "redact" ? `${ACTION_LABEL.redact} /${r.pattern}/` : r.do === "alias" ? `${ACTION_LABEL.alias}为 ${r.as}` : ACTION_LABEL[r.do];
  return `${parts.length ? parts.join(" ") : "全部消息"} · ${what}`;
}

// 新规则还没有条件, 填好之前存不了 (#398)
export const NEW_RULE: CtxRuleDraft = { when: {}, do: "mask" };

/** 编辑中的过滤器: 规则可以还没填完。 */
export type CtxFilterDraft = Omit<CtxFilter, "rules"> & { rules: CtxRuleDraft[] };

/** 只留填完的规则, 预览用; 保存前先过 ruleError。 */
export const readyFilter = (d: CtxFilterDraft): CtxFilter => ({ ...d, rules: d.rules.filter(isCtxRule) });

/** 换动作: 条件不变, 带上新动作的必填参数 (沿用旧值能沿用的)。 */
export function withAction(r: CtxRuleDraft, action: CtxRuleAction): CtxRuleDraft {
  const keep = r.do === "mask" || r.do === "redact" ? r.with : undefined;
  const w = keep !== undefined ? { with: keep } : {};
  if (action === "drop") return { when: r.when, do: "drop" };
  if (action === "mask") return { when: r.when, do: "mask", ...w };
  if (action === "redact") return { when: r.when, do: "redact", pattern: r.do === "redact" ? r.pattern : "", ...w };
  return { when: r.when, do: "alias", as: r.do === "alias" ? r.as : "" };
}

/** 规则没条件, 缺必填参数或正则写错就不能存, 与服务端同一套校验。 */
export const ruleError = (r: CtxRuleDraft): string => ctxRuleProblem(r);

export type PreviewRow = { before: CtxMsg; after: CtxMsg | null };

/** 预览: 同一批消息过协议的过滤器, 被 drop 的 after 为 null。 */
export function previewRows(msgs: readonly CtxMsg[], filter: CtxFilter | null): PreviewRow[] {
  const kept = new Map(applyCtxFilterAll([...msgs], filter).map((m) => [m.seq, m]));
  return msgs.map((m) => ({ before: m, after: kept.get(m.seq) ?? null }));
}

/** 过滤器还被哪些令牌引用 (删除前提示)。 */
export const filterUsers = (filterId: string, grants: readonly CtxGrant[]): CtxGrant[] => grants.filter((g) => g.filter === filterId);
