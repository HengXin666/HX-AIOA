// hxaioa ctx react / reactions (#999 片3): 给群消息贴表情 (学 Telegram 的消息反应, 表述 "收到"), 取消, 看谁贴了; 用外接令牌
// 接口同 #999 片1 定稿 (#1014) 的外接令牌版 (protocol/src/v1/reaction.ts PATH_CTX_EVENT_REACTIONS, 服务端 server/src/reactions.ts):
//   PUT    /api/v1/ctx/events/seq/:seq/reactions  { emoji }   贴, 回 { seq, reactions }
//   DELETE /api/v1/ctx/events/seq/:seq/reactions?emoji=       取消, 回 { seq, reactions }
//   GET    /api/v1/ctx/events/seq/:seq/reactions              查, 回 { seq, reactions }
//   reactions: [{ emoji, users: [{ id, name }] }], 自己是 ctx:<令牌 id>; 能不能贴 (send 权限, 群在令牌范围里) 由服务端定
import { ApiError } from "./http.mjs";

// 来源 protocol/src/v1/reaction.ts PATH_CTX_EVENT_REACTIONS / QUERY_EMOJI (/api/v1/events 只认账号与接入 key, 外接令牌走 ctx 版)
export const pathReact = (seq) => `/api/v1/ctx/events/seq/${seq}/reactions`;
// 表述 "收到" 默认贴这个
export const DEFAULT_EMOJI = "👍";
const HINT = `用法: hxaioa ctx react <seq> [表情, 默认 ${DEFAULT_EMOJI}] [--off] [--json] | hxaioa ctx reactions <seq> [--json]`;
// 一行里最多列几个名字, 多的写 "等 n 人"
const MAX_NAMES = 10;
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);

function seqOf(seq) {
  const n = Number.parseInt(String(seq ?? "").replace(/^#/, ""), 10);
  if (!Number.isInteger(n) || n <= 0 || !/^#?\d+$/.test(String(seq))) throw new ApiError(0, `缺少消息 seq\n${HINT}`);
  return n;
}

/** 服务端给的反应: 丢掉没有表情或没人的, 名字缺了用 id 顶。 */
export function reactRows(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => ({ emoji: typeof r?.emoji === "string" ? r.emoji : "", users: (Array.isArray(r?.users) ? r.users : []).filter((u) => u && typeof u.id === "string").map((u) => ({ id: u.id, name: u.name || u.id })) }))
    .filter((r) => r.emoji && r.users.length);
}

/** 给人读: 每种表情一行 "👍 3  小明, 小红, Codex"; 没有就直说。me: 自己的 ctx id, 写成 "我"。 */
export function reactText(seq, raw, me) {
  const rows = reactRows(raw);
  if (!rows.length) return `#${seq} 还没有人贴表情`;
  const line = (r) => {
    const names = r.users.slice(0, MAX_NAMES).map((u) => (me && (u.id === me || u.id === `ctx:${me}`) ? "我" : u.name));
    return `${r.emoji} ${r.users.length}  ${names.join(", ")}${r.users.length > MAX_NAMES ? ` 等 ${r.users.length} 人` : ""}`;
  };
  return [`#${seq} 的表情:`, ...rows.map(line)].join("\n");
}

/** cfg: 已登录的令牌档 (ready(p)); me: 自己的 ctx id (登录时存的); call 可换成假的做单测。 */
export async function react(call, cfg, v, [seq, emoji], me) {
  const n = seqOf(seq);
  const e = String(emoji ?? DEFAULT_EMOJI).trim() || DEFAULT_EMOJI;
  const r = v.off ? await call(cfg, "DELETE", `${pathReact(n)}?${new URLSearchParams({ emoji: e })}`) : await call(cfg, "PUT", pathReact(n), { emoji: e });
  if (v.json) return out(JSON.stringify(r ?? {}, null, 2));
  out(`${v.off ? `已取消 #${n} 上的 ${e}` : `已给 #${n} 贴 ${e}`}${r?.reactions ? `\n${reactText(n, r.reactions, me)}` : ""}`);
}

export async function reactions(call, cfg, v, [seq], me) {
  const n = seqOf(seq);
  const r = await call(cfg, "GET", pathReact(n));
  out(v.json ? JSON.stringify(r ?? {}, null, 2) : reactText(n, r?.reactions, me));
}

export const REACT_USAGE = `  hxaioa ctx react <seq> [表情] [--off]   给消息贴表情 (默认 ${DEFAULT_EMOJI}, 表述 "收到"), --off 取消; 打印这条现在谁贴了什么
  hxaioa ctx reactions <seq>           看这条消息谁贴了什么表情`;
