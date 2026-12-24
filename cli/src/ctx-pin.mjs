// hxaioa ctx pin / unpin / pins (#1033 片7): 群内消息置顶, 与群置顶偏好 (把整个群钉在列表顶) 无关; 用外接令牌
// 接口见 protocol/src/v1/msg-pin.ts (服务端 server/src/msg-pin/api.ts):
//   PUT    /api/v1/ctx/msg-pins/:seq   置顶, 回 { room, seq, pinned, changed, pins }
//   DELETE /api/v1/ctx/msg-pins/:seq   取消, 同上
//   GET    /api/v1/ctx/msg-pins?room=  列表, 回 { room, pins: [{ seq, by: { id, name }, at, msg: { from, text, ts } }] }
// 谁能置顶 (群主 / 管理员, send 权限) 由服务端切点 msg.pin.allow 定, 这里只照回包打印, 403 原样报出
import { ago } from "./format.mjs";
import { ApiError } from "./http.mjs";
import { PATH_CTX_MSG_PINS as PATH_PINS } from "./paths.gen.mjs";

// 来源 protocol/src/v1/msg-pin.ts PATH_CTX_MSG_PINS / PATH_CTX_MSG_PIN
export { PATH_PINS };
export const pathPin = (seq) => `${PATH_PINS}/${seq}`;
const HINT = "用法: hxaioa ctx pin <seq> | ctx unpin <seq> | ctx pins <群> [--json]";
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);

function seqOf(seq) {
  const s = String(seq ?? "");
  if (!/^#?\d+$/.test(s) || Number(s.replace(/^#/, "")) <= 0) throw new ApiError(0, `缺少消息 seq\n${HINT}`);
  return Number(s.replace(/^#/, ""));
}

/** 给人读: 每条一行 "#12 张三: 正文  (主人 置顶, 3 分钟前)"; 没有就直说。me: 自己的 ctx id, 写成 "我"。 */
export function pinsText(room, raw, me) {
  const pins = (Array.isArray(raw) ? raw : []).filter((p) => Number.isInteger(p?.seq));
  if (!pins.length) return `${room} 还没有置顶消息`;
  const by = (u) => (me && (u?.id === me || u?.id === `ctx:${me}`) ? "我" : u?.name || u?.id || "?");
  const line = (p) => `#${p.seq} ${p.msg?.from ?? ""}: ${p.msg?.text ?? ""}  (${by(p.by)} 置顶, ${ago(p.at)})`;
  return [`${room} 的置顶消息 (新的在前):`, ...pins.map(line)].join("\n");
}

async function setPin(call, cfg, v, seq, on, me) {
  const n = seqOf(seq);
  const r = await call(cfg, on ? "PUT" : "DELETE", pathPin(n));
  if (v.json) return out(JSON.stringify(r ?? {}, null, 2));
  const head = on ? (r?.changed === false ? `#${n} 本来就在置顶里` : `已置顶 #${n}`) : r?.changed === false ? `#${n} 本来就没有置顶` : `已取消置顶 #${n}`;
  out(`${head}\n${pinsText(r?.room ?? "", r?.pins, me)}`);
}

export const pin = (call, cfg, v, [seq], me) => setPin(call, cfg, v, seq, true, me);
export const unpin = (call, cfg, v, [seq], me) => setPin(call, cfg, v, seq, false, me);

export async function pins(call, cfg, v, [room], me) {
  if (!room) throw new ApiError(0, `缺少 群\n${HINT}`);
  const r = await call(cfg, "GET", `${PATH_PINS}?${new URLSearchParams({ room })}`);
  out(v.json ? JSON.stringify(r ?? {}, null, 2) : pinsText(r?.room ?? room, r?.pins, me));
}

export const PIN_USAGE = `  hxaioa ctx pin <seq> | unpin <seq>  群内消息置顶 / 取消 (不是把群钉在列表顶); 谁能置顶由服务端按群角色定, 被拒时原样打印原因
  hxaioa ctx pins <群>                 本群置顶的消息, 新的在前`;
