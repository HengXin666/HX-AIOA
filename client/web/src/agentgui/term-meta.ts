// Agent 自己跑的命令 (codex-acp: content 里 {type:"terminal", terminalId} 只是占位, 终端不是客户端建的), 输出在 tool_call_update 的 _meta 里流过来:
// terminal_output_delta / terminal_output 是增量, terminal_exit 带退出码。对齐 t3code applyAcpAgentTerminalUpdate (只留尾部, 有上限)
export type TermExit = { exitCode: number | null; signal: string | null };
export type TermMeta = { out: string; exit?: TermExit };

const TERM_OUT_MAX = 256 * 1024;

const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** 把一条更新的 _meta 并进已有的终端输出; 没有终端相关字段时返回 null (调用方保持原样) */
export function termMeta(prev: TermMeta | undefined, meta: unknown): TermMeta | null {
  const m = rec(meta);
  if (!m) return null;
  const delta = rec(m.terminal_output_delta) ?? rec(m.terminal_output);
  const exit = rec(m.terminal_exit);
  if (!delta && !exit) return null;
  let out = prev?.out ?? "";
  if (typeof delta?.data === "string") out = (out + delta.data).slice(-TERM_OUT_MAX);
  const code = exit?.exit_code;
  const sig = exit?.signal;
  return { out, exit: exit ? { exitCode: typeof code === "number" ? code : null, signal: typeof sig === "string" ? sig : null } : prev?.exit };
}
