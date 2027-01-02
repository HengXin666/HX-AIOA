import { AGENT_INIT_DELTA_PRE, AGENT_INIT_VERSION, type CtxGrant, type PromptId } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { agentBook, say } from "../prompts/book";
import { scopeText } from "./access";
import { toldVersion } from "./forward-told";
import { adapterFor, workspacesFor } from "./grant-points";

// #2061 (议题 #28376 P0 派活初始化恢复): 经网关送到上游对话的每一句活, 那个对话没收过初始化说明 (agent-init) 就先带上原文, 不转述, 不省略
const INIT: PromptId = "agent-init";
const DELTA: PromptId = "agent-init-delta";
const HARK_GUIDE: PromptId = "agent-hark-guide";
const KB_GUIDE: PromptId = "agent-kb-guide";
const READ = "read";
const SEND = "send";
export const INIT_GAP = "\n\n";
// 只给了 Agent 没有账号与对话时 (发到它当前的对话) 记成这个键
export const CURRENT_SESSION = "@current";
const INITS_MAX = 64;
// AIOA 的对外地址: 最近一次 /ctx/* 或接入请求的地址, 补发初始化说明里的服务地址 (只在内存)
export const initOrigin = { base: "" };

/**
 * 初始化说明原文 (提示词 agent-init, 提示词页可改): hxoa 会话派活与经网关送活共用这一份渲染, 两条路发出去的字一样。
 * workspaces 是工作区一段 (会话派活铸绑定, 送活只列不铸 #854), 不含任何令牌。
 */
export async function agentInitText(core: Core, g: CtxGrant, base: string, workspaces: string): Promise<string> {
  const { adapter, book, kbGuide, harkGuide } = await guides(core, g);
  const manual = adapter.manualSession(g.target);
  const send = g.perms.includes(SEND);
  return say(book, INIT, { name: g.name, base, scope: scopeText(core, g.scope), workspaces, send: send && !manual ? SEND : "", archive: send && manual ? "1" : "", kbGuide, harkGuide });
}

async function guides(core: Core, g: CtxGrant) {
  const adapter = await adapterFor(core, g.product);
  const book = agentBook(core.prompts, g); // 按厂商取 (#2049)
  const kbGuide = g.perms.includes(READ) ? say(book, KB_GUIDE) : "";
  return { adapter, book, kbGuide, harkGuide: await adapter.guide(() => say(book, HARK_GUIDE)) };
}

/**
 * 增量说明 (agent-init-delta): 只带会话第 from 版之后变了的那几条 (#2403), 不重注整份。第 2 到 9 版那几条只给版本低于 9 的 (pre9);
 * 第 9 版起的会话只补 Hark 指南那段 (第 10 版改写, Hark 类不给)。没有要补的 (Hark 类的第 9 版会话) 给空, 什么都不发。
 * hxoa 会话派活与经网关送活共用这一份。
 */
export async function deltaText(core: Core, g: CtxGrant, from: number, to: number): Promise<string> {
  const { book, kbGuide, harkGuide } = await guides(core, g);
  const pre9 = from < AGENT_INIT_DELTA_PRE ? "1" : "";
  if (!pre9 && !harkGuide) return "";
  return say(book, DELTA, { name: g.name, from: String(from), to: String(to), pre9, kbGuide, harkGuide });
}

/** 收过旧版初始化的上游对话补一次增量 (agent-init-delta, #2350); 新开的, 没收过的 (送原文) 与已是最新版的给空。 */
export async function deltaLead(core: Core, g: CtxGrant, key: string): Promise<string> {
  const from = toldVersion(g, key);
  if (!key || !inited(g, key) || from >= AGENT_INIT_VERSION) return "";
  return deltaText(core, g, from, AGENT_INIT_VERSION);
}

/** 经网关送活前补的初始化说明: 服务地址取最近一次 /ctx/* 或接入请求的地址。 */
export const initText = async (core: Core, g: CtxGrant, channel?: string): Promise<string> => agentInitText(core, g, initOrigin.base, await workspacesFor(core, { grant: g, ...(channel ? { channel } : {}) }));

/** 这个上游对话收过初始化没有: 记在 inits; 还没有 inits 的老令牌, 接入说明直送到的那个对话 (delivered + 接入目标) 算收过。 */
export function inited(g: CtxGrant, key: string): boolean {
  if (g.inits) return g.inits.includes(key);
  return !!g.delivered && key === (g.target?.projectId ?? CURRENT_SESSION);
}

/** 记下这个对话已收过初始化 (接入说明直送, 重置, 或送活时补发)。 */
export function markInited(core: Core, gid: string, key: string): void {
  const cur = core.ctx.store.grant(gid);
  if (!cur || cur.inits?.includes(key)) return;
  core.ctx.store.update({ ...cur, inits: [...(cur.inits ?? []), key].slice(-INITS_MAX) });
}

type To = { accountId?: string; projectId?: string };
/** 上游对话的键: 有对话用它, 只给账号是新开 (空), 都没有是 Agent 当前对话。 */
export const keyOf = (to: To): string => to.projectId ?? (to.accountId ? "" : CURRENT_SESSION);
/** 发出去之后送到的对话的键: 网关回了对话就用它。 */
export const sentKey = (projectId: string | undefined, accountId?: string): string => projectId ?? (accountId ? "" : CURRENT_SESSION);

/** 送活前要不要先带初始化说明: 新开的对话, 或这个对话没收过; 要就给原文, 不要给空。 */
export const initLead = async (core: Core, g: CtxGrant, to: To, channel?: string): Promise<string> => {
  const key = keyOf(to);
  return !key || !inited(g, key) ? initText(core, g, channel) : "";
};

/** 初始化说明原文 + 空行 + 这句活; 没有初始化说明时只有这句。 */
export const withInit = (lead: string, text: string): string => (lead ? `${lead}${INIT_GAP}${text}` : text);

/** 带过初始化说明发出去之后, 记下送到的对话。 */
export function noteInited(core: Core, gid: string, lead: string, projectId: string | undefined, accountId?: string): void {
  const key = sentKey(projectId, accountId);
  if (lead && key) markInited(core, gid, key);
}
