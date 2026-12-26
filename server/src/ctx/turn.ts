import { CTX_OP_KIND, ctxDisplay, type CtxTurnResult } from "@hx-aioa/protocol";
import { json } from "../http";
import { groupOf } from "../store";
import { CTX_REPLY_SCAN } from "./constants";
import { opOf } from "./op-state";
import { gone, guardedReader, noteRead, relayRoomHeader } from "./read";
import type { CtxReq } from "./route";
import { streamOp } from "./stream";
import { CtxReader } from "./view";

const WHAT_TURN = "回合结果";

/**
 * 回合结果 (#1117, GET /ctx/turn/{seq}): ctx sub 落定后取它这一回合的回复。
 * 收得到这一回合的操作状态 (群可读, 过切点 ctx.stream.op), 就读得到被派活 Agent 在那条 @ 下的回复, 不受议题范围限制 (只这些回复, 议题里别的消息照旧读不到); 令牌的过滤器照样作用。
 */
export async function turnResult(c: CtxReq): Promise<Response> {
  const seq = Number(c.params[0]);
  const ev = Number.isSafeInteger(seq) && seq > 0 ? await c.core.store.bySeq(seq) : null;
  const room = ev ? groupOf(ev) : null;
  const rows = room ? c.core.ctx.store.bridgesAt(room, seq) : [];
  if (!room || !rows.length) throw gone();
  const rd = await guardedReader(c);
  if (!rd.sees(room)) throw gone();
  const agents: CtxTurnResult["agents"] = [];
  for (const b of rows) {
    const g = c.core.ctx.store.grant(b.gid);
    if (!g || agents.some((a) => a.id === g.id)) continue;
    const r = await streamOp(c.core, { grant: c.grant, filter: { kinds: [CTX_OP_KIND] }, op: opOf(g, b, "done") });
    if (r.deliver) agents.push({ id: g.id, name: g.name });
  }
  if (!agents.length) throw gone();
  noteRead(rd, room, WHAT_TURN);
  const open = new CtxReader(c.core, c.grant, rd.guard, null);
  const from = new Set(agents.map((a) => `ctx:${a.id}`));
  const replies = (await open.all((await c.core.store.inChannel(room, seq, CTX_REPLY_SCAN)).filter((x) => x.reply?.seq === seq))).filter((m) => from.has(m.from));
  return relayRoomHeader(rd, json({ seq, room, agents, replies: ctxDisplay(replies, open.names) } satisfies CtxTurnResult), room);
}
