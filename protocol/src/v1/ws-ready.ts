import { PATH_CTX_WORKSPACES } from "./plugin-hxoa-pick";

// 能不能干活的工作区判据 (#2024, 群议题 #27878, 复盘 docs/features/workspace-ready.md): 一个接入现在能不能连上工作区并拉到代码, 只问 wsBlockOf;
// 人员池, 选人闸门, 自动换人, CLI 换人, 桥接状态, 在干活计数, 两端右栏都调它, 不另从令牌字段或回复字眼推

// Agent 报到后自己跑 hxaioa workspaces selfcheck (逐个工作区真登录, 读一行 AGENTS.md, git ls-remote origin) 回报的结果; ws 是过了的工作区名, why 是没过的原因
export type CtxWsCheck = { ok: boolean; at: number; why?: string; ws?: string[] };
export type CtxWsCheckReq = { ok: boolean; why?: string; ws?: string[] };
export const PATH_CTX_WS_CHECK = `${PATH_CTX_WORKSPACES}/check`;
export const WS_CHECK_WHY_MAX = 200;
export const WS_CHECK_WS_MAX = 16;

export const WS_BLOCK_HEAD = "工作区不通";
export const WS_BLOCK_UNBOUND = "接入时没带工作区";
export const WS_BLOCK_FAILED = "自检没过";
// 一键修复: 群资料里 Agent 行的 "取消并重新接入", 命令行同一件事
export const WS_FIX_LABEL = "取消并重新接入";
export const wsFixCmd = (grantId: string) => `hxaioa ctx reconnect ${grantId}`;
// 取消重开后的那句 (#27878 扫同类入口): 带上工作区只是令牌字段, 报到自检过了才算能干活, 两端都不说成 "能用了"; 安卓 CtxGroup.kt 照抄同一句
export const WS_RECONNECT_PENDING = "已重新接入并带上工作区, 等它报到自检过了才算能干活";
export const WS_RECONNECT_NO_WS = "已重新接入, 但没带上工作区, 不会被派活";

/**
 * 唯一判据: 有自检结果按自检 (真连过, 压过一切推断); 没自检时接入没带工作区算不通; 带了工作区还没自检的 (报到前与存量) 不拦, 报到后的自检定案。
 * 回复里说 "工作区没开" 不算证据 (#27878 实测误判), 只有自检能判它不通。给原因或 undefined (能用)。
 */
export function wsBlockOf(g: { workspace?: boolean; wsCheck?: CtxWsCheck | null }): string | undefined {
  const c = g.wsCheck;
  if (c) return c.ok ? undefined : `${WS_BLOCK_HEAD}: ${c.why || WS_BLOCK_FAILED}`;
  return g.workspace ? undefined : `${WS_BLOCK_HEAD}: ${WS_BLOCK_UNBOUND}`;
}

/** 不通时带一键修复的整句: 桥接状态原因, CLI 一行, 在读名单 CtxChatBot.ws (两端右栏照 ctxOnlineOf 画成离线带原因, 能用时不给)。 */
export const wsBlockLine = (block: string, grantId?: string) => `${block}; 一键修复: ${WS_FIX_LABEL}${grantId ? ` (${wsFixCmd(grantId)})` : ""}`;

type Obj = Record<string, unknown>;
/** 自检回报的入参; 错误给一句话。 */
export function parseCtxWsCheck(v: unknown): CtxWsCheckReq | string {
  if (!v || typeof v !== "object" || Array.isArray(v)) return "请求体要是 JSON 对象";
  const o = v as Obj;
  if (typeof o.ok !== "boolean") return "ok 要是 true / false";
  const why = typeof o.why === "string" ? o.why.replace(/\s+/g, " ").trim().slice(0, WS_CHECK_WHY_MAX) : "";
  if (!o.ok && !why) return "没过时要写 why";
  const ws = Array.isArray(o.ws) ? o.ws.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, WS_CHECK_WS_MAX).map((x) => x.trim().slice(0, 64)) : [];
  return { ok: o.ok, ...(why ? { why } : {}), ...(ws.length ? { ws } : {}) };
}
