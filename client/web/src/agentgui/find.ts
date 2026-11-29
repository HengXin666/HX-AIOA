// 会话内查找, 提示词历史, 重新生成标题: 照 t3code threadFind.ts / composerPromptHistory.ts 的纯逻辑 (DOM 无关, find.check.ts 自测)
import type { HostConn } from "./conn";
import { HX_TIMEOUT_MS, isHandoffBlock } from "./constants";
import type { Turn } from "./reduce";
import type { ContentBlock } from "./types";

export const FIND_MAX = 200;
export const TITLE_MAX = 40;

// 不分大小写的出现位置 (不重叠), 查询为空时没有
export function findOccurrences(text: string, query: string): number[] {
  const q = query.toLowerCase();
  if (!q) return [];
  const t = text.toLowerCase();
  const out: number[] = [];
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) out.push(i);
  return out;
}

const clamp = (i: number, total: number): number => (total <= 0 || !Number.isFinite(i) || i < 0 ? 0 : Math.min(Math.trunc(i), total - 1));

// 上一处 / 下一处, 首尾循环
export function stepIndex(i: number, total: number, delta: number): number {
  if (total <= 0) return 0;
  return (((clamp(i, total) + delta) % total) + total) % total;
}

export function countLabel(i: number, total: number, query: string): string {
  if (!query) return "";
  return total <= 0 ? "无结果" : `第 ${clamp(i, total) + 1} / 共 ${total} 处`;
}

// 用户原话: 只取文字块, 不算换 Agent 时探针加的交接块
export function userText(blocks: ContentBlock[] | null | undefined): string {
  return (blocks ?? [])
    .filter((b) => b.type === "text" && !isHandoffBlock(b))
    .map((b) => b.text ?? "")
    .join("\n")
    .trim();
}

// 这个会话发过的话, 旧在前; 连着两条一样的只留一条
export function promptHistory(turns: Pick<Turn, "user">[]): string[] {
  const out: string[] = [];
  for (const t of turns) {
    const p = userText(t.user);
    if (p && out[out.length - 1] !== p) out.push(p);
  }
  return out;
}

export type HistoryPos = { index: number; recalled: string } | null;
export type HistoryStep = { pos: HistoryPos; text: string };

// 输入框空着按上翻到上一条, 再按继续往前; 下翻往后, 翻过最新一条回到空; 改过取回的内容就不再翻
export function stepHistory(dir: "back" | "forward", entries: string[], pos: HistoryPos, current: string): HistoryStep | null {
  const at = pos && pos.recalled === current && entries[pos.index] === current ? pos.index : -1;
  if (dir === "back") {
    if (at < 0 && current.length > 0) return null;
    const i = at < 0 ? entries.length - 1 : at - 1;
    const e = entries[i];
    return e === undefined ? null : { pos: { index: i, recalled: e }, text: e };
  }
  if (at < 0) return null;
  const e = entries[at + 1];
  return e === undefined ? { pos: null, text: "" } : { pos: { index: at + 1, recalled: e }, text: e };
}

// 第一条用户消息就地压成标题: 取第一个非空行, 压掉多余空白, 最多 TITLE_MAX 个字
export function titleFromPrompt(text: string): string {
  const line =
    text
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .find((l) => l.length > 0) ?? "";
  const chars = Array.from(line);
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join("").trimEnd()}…` : line;
}

export function firstPrompt(turns: Pick<Turn, "user">[]): string {
  for (const t of turns) {
    const p = userText(t.user);
    if (p) return p;
  }
  return "";
}

// 重新生成标题用: 第一条用户消息; 没载入的会话临时附着, 往前翻到会话开头 (最多 RETITLE_PAGES 页)
export const RETITLE_PAGES = 50;
export async function loadFirstPrompt(c: Pick<HostConn, "session" | "attach" | "older">, sid: string, timeout = HX_TIMEOUT_MS): Promise<string> {
  const s = c.session(sid);
  const detach = c.attach(sid);
  try {
    if (!s.snapshot().loaded) {
      await new Promise<void>((ok, bad) => {
        const timer = setTimeout(() => (off(), bad(new Error("载入会话超时"))), timeout);
        const off = s.changed.on(() => {
          if (!s.snapshot().loaded) return;
          clearTimeout(timer);
          off();
          ok();
        });
      });
    }
    for (let i = 0; s.snapshot().more; i++) {
      if (i >= RETITLE_PAGES) throw new Error("会话太长, 翻不到第一条消息");
      await c.older(sid);
    }
    return firstPrompt(s.snapshot().view.turns);
  } finally {
    detach();
  }
}
