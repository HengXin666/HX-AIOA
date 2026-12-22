// hxaioa edit / ctx edit (#1033 片6): 改自己发过的消息正文, 原地改不换 seq; 群密钥与外接令牌同等能力
// 接口 (protocol/src/v1/edit.ts, 服务端 server/src/edit.ts):
//   PUT /api/v1/events/seq/:seq/edit       { text }   群密钥 (hxaioa edit)
//   PUT /api/v1/ctx/events/seq/:seq/edit   { text }   外接令牌 (hxaioa ctx edit)
//   回改好的整条消息, 带 edited { at, count, history }; 只能改自己的 (403), 谁能改由服务端切点 message.edit 定
import { readFileSync } from "node:fs";
import { ApiError } from "./http.mjs";

export const pathEdit = (seq) => `/api/v1/events/seq/${seq}/edit`;
export const pathCtxEdit = (seq) => `/api/v1/ctx/events/seq/${seq}/edit`;
const HINT = "用法: hxaioa edit <seq> <文字|-> [--json] (群密钥) | hxaioa ctx edit <seq> <文字|-> [--json] (外接令牌)";
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);

function seqOf(seq) {
  const n = Number.parseInt(String(seq ?? "").replace(/^#/, ""), 10);
  if (!Number.isInteger(n) || n <= 0 || !/^#?\d+$/.test(String(seq))) throw new ApiError(0, `缺少消息 seq\n${HINT}`);
  return n;
}

function textOf(text) {
  const t = text === "-" ? readFileSync(0, "utf8") : text;
  if (typeof t !== "string" || !t.trim()) throw new ApiError(0, `缺少新正文\n${HINT}`);
  return t;
}

/** 给人读: "已改 #42 (第 2 次编辑)" 加新正文。 */
export function editedText(seq, ev) {
  const text = ev?.data?.summary || ev?.data?.title || "";
  const n = ev?.edited?.count;
  return `已改 #${seq}${n ? ` (第 ${n} 次编辑)` : " (和原文一样, 没改)"}${text ? `\n${text}` : ""}`;
}

/** path: pathEdit 或 pathCtxEdit; call 可换成假的做单测。 */
export async function edit(call, cfg, v, [seq, text], path) {
  const n = seqOf(seq);
  const r = await call(cfg, "PUT", path(n), { text: textOf(text) });
  out(v.json ? JSON.stringify(r ?? {}, null, 2) : editedText(n, r));
}

export const EDIT_USAGE = "  hxaioa ctx edit <seq> <文字|->     改自己发过的消息 (seq 不变, 带 已编辑 标记); 只能改自己的";
