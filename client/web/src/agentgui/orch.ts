import { AG_ORCH_META, type AgOrchChild, type AgOrchList, type AgOrchStatus } from "@hx-aioa/protocol";
import type { Tool } from "./reduce";
import type { ContentBlock, SessionInfo } from "./types";

// 跨 CLI 编排 (#192, 对齐 t3code ProviderSubagentBar / ChildThreadApprovals / delegatedFrom) 的纯逻辑:
// 认出 spawn_agent 调用与回流消息, 子会话状态, 左栏把子会话挂到父会话下面
export const ORCH_SPAWN = "spawn_agent";
// 回流消息在时间线里的部件名 (HX-UI 工具视图按它注册)
export const ORCH_RESULT = "orch_result";
export const ORCH_LABEL: Record<AgOrchStatus, string> = { running: "运行中", waiting_approval: "等待审批", done: "完成", error: "出错", cancelled: "已停止" };
export const ORCH_DOT: Record<AgOrchStatus, "info" | "warning" | "success" | "destructive" | "muted"> = { running: "info", waiting_approval: "warning", done: "success", error: "destructive", cancelled: "muted" };
export const ORCH_ACTIVE: ReadonlySet<AgOrchStatus> = new Set<AgOrchStatus>(["running", "waiting_approval"]);
export const TXT_SUBAGENT = "子 Agent";
export const TXT_ORCH_RESULT = "子 Agent 结果";
export const TXT_SPAWNING = "派出中";

const SPAWN_RE = new RegExp(`(^|[^a-z])${ORCH_SPAWN}($|[^a-z_])`, "i");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** 这次调用是不是编排的 spawn_agent (Claude: mcp__hx-orch__spawn_agent, Codex: hx-orch.spawn_agent 一类) */
export const isSpawnTool = (t: Pick<Tool, "title" | "name">): boolean => SPAWN_RE.test(t.name ?? "") || SPAWN_RE.test(t.title ?? "");

export type SpawnInfo = { agent?: string; task?: string; title?: string; child?: string; err?: string };

// MCP 工具结果: structuredContent, 或 content 里的 JSON 文字 ({ id, status, ... })
function resultObj(raw: unknown, content: unknown): Record<string, unknown> {
  const r = obj(raw);
  if (typeof r.id === "string") return r;
  if (typeof obj(r.structuredContent).id === "string") return obj(r.structuredContent);
  const texts: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") return void texts.push(v);
    if (Array.isArray(v)) return v.forEach(walk);
    const o = obj(v);
    if (typeof o.text === "string") texts.push(o.text);
    if (o.content !== undefined) walk(o.content);
  };
  walk(raw);
  walk(content);
  for (const t of texts) {
    const i = t.indexOf("{");
    if (i < 0) continue;
    try {
      const j = obj(JSON.parse(t.slice(i, t.lastIndexOf("}") + 1)));
      if (typeof j.id === "string") return j;
    } catch {
      const m = /"id"\s*:\s*"([^"]+)"/.exec(t);
      if (m) return { id: m[1] };
    }
  }
  return {};
}

/** spawn_agent 调用的入参与派出的子会话 id */
export function spawnInfo(t: Pick<Tool, "rawInput" | "rawOutput" | "content" | "status">): SpawnInfo {
  const a = obj(t.rawInput);
  const r = resultObj(t.rawOutput, t.content);
  const out: SpawnInfo = { agent: str(a.agent), task: str(a.task), title: str(a.title), child: str(r.id) };
  if (t.status === "failed") out.err = str(obj(t.rawOutput).error) ?? str(r.err);
  return out;
}

/** 回流消息 (prompt 块 _meta.hxOrch = { children }) 带回的子会话 id; 不是回流消息返回 null */
export function orchMetaOf(blocks: readonly ContentBlock[]): string[] | null {
  for (const b of blocks) {
    const meta = obj((b as { _meta?: unknown })._meta);
    if (!(AG_ORCH_META in meta)) continue;
    const m = obj(meta[AG_ORCH_META]);
    return Array.isArray(m.children) ? m.children.map(String) : [];
  }
  return null;
}

// 探针写的开头 "[HX-AIOA 子 Agent 完成] ... 据此继续 ...:" 不显示, 只留各子 Agent 的结果
// 每个子 Agent 一段, 段首 "- Claude Code 子会话 <id> (<标题>) [done]" 改成加粗的 "Claude Code · 标题" (状态由卡片上的子 Agent 标签显示)
const ORCH_HEAD_RE = /^\[HX-AIOA[^\]]*\][^\n]*\n+/;
const ORCH_KID_RE = /^- (.+?) 子会话 \S+ \((.*)\) \[[a-z_]+\](.*)$/gm;
export const orchBody = (text: string): string =>
  text
    .replace(ORCH_HEAD_RE, "")
    .replace(ORCH_KID_RE, (_, agent: string, title: string, err: string) => `**${title ? `${agent} · ${title}` : agent}**${err.trim() ? ` (${err.trim()})` : ""}\n`)
    .trim();

/** 子会话当前状态: orch/list 的状态 (知道 已停止 / 出错) 优先, 再按会话自身状态细化 (等审批随会话实时变) */
export function childStatus(info: Pick<SessionInfo, "state" | "pending"> | undefined, listed?: AgOrchStatus): AgOrchStatus {
  if (info && (info.state === "waiting" || info.pending > 0)) return "waiting_approval";
  if (info && (info.state === "running" || info.state === "starting")) return "running";
  if (listed && listed !== "waiting_approval") return listed;
  if (info?.state === "error") return "error";
  if (info) return "done";
  return listed ?? "running";
}

export type OrchChild = { id: string; agent: string; title: string; status: AgOrchStatus; result?: string; err?: string; info?: SessionInfo };

/** 父会话 sid 派出的子会话: 会话表里 parent 指向它的, 并上 orch/list (探针重启后也认得); 按创建时间 */
export function childrenOf(sessions: readonly SessionInfo[], sid: string, list?: AgOrchList | null): OrchChild[] {
  const listed = new Map((list?.children ?? []).map((c): [string, AgOrchChild] => [c.id, c]));
  const ids = [...new Set([...sessions.filter((s) => s.parent?.sid === sid).map((s) => s.id), ...listed.keys()])];
  // 会话表里已没有的 (删了, 或探针重启后只剩 orch/list) 排在最后
  const at = (id: string) => sessions.find((s) => s.id === id)?.created ?? Number.MAX_SAFE_INTEGER;
  return ids
    .sort((a, b) => at(a) - at(b))
    .map((id) => {
      const info = sessions.find((s) => s.id === id);
      const l = listed.get(id);
      return { id, agent: info?.agent || l?.agent || TXT_SUBAGENT, title: info?.title || l?.title || "", status: childStatus(info, l?.status), result: l?.result, err: l?.err ?? info?.err, info };
    });
}

/** 一条 spawn_agent 调用对应哪个子会话: 结果里的 id, 否则按标题在父会话的子会话里认 */
export function spawnChild(s: SpawnInfo, kids: readonly OrchChild[]): OrchChild | undefined {
  if (s.child) return kids.find((k) => k.id === s.child);
  const want = s.title ?? s.task?.split("\n")[0];
  return want ? kids.find((k) => k.title && want.startsWith(k.title.replace(/…$/, ""))) : undefined;
}

/** 可派的 Agent 实例 id -> 显示名 */
export function agentName(id: string | undefined, list?: AgOrchList | null): string | undefined {
  if (!id) return undefined;
  return list?.agents.find((a) => a.id === id)?.name ?? id;
}
