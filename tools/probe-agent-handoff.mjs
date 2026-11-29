// 会话中途换 Agent (对齐 t3code 的 ProviderSwitch + ContextHandoff): 同一个会话、同一份日志,
// 关掉旧 Agent 进程, 在同一目录起新 Agent; 下一条消息前面带上之前的对话记录, 让新 Agent 接着做
import { M, U, DIR_IN, DIR_OUT, JSONRPC } from "./probe-agent-const.mjs";

// 日志里的交接标记: 时间线据此显示 "已从 A 换到 B"
export const HANDOFF = "_hx/handoff";
// 带给新 Agent 的记录上限 (字符): 超出时丢最早的
const BUDGET = 40_000;
const ONE_MAX = 4_000;
const CUT = "…";

const clip = (s, n) => (s.length > n ? s.slice(0, n) + CUT : s);
const textOf = (blocks) =>
  (Array.isArray(blocks) ? blocks : [])
    .filter((b) => b?.type === "text" && !b._meta?.hxHandoff)
    .map((b) => b.text)
    .join("\n")
    .trim();

// 从日志取出交接点之前的对话: 用户消息, 插话, Agent 回复, 用过的工具
export function history(entries, untilSeq) {
  const out = [];
  let reply = null;
  const flush = () => {
    if (reply && reply.trim()) out.push(`[Agent]\n${clip(reply.trim(), ONE_MAX)}`);
    reply = null;
  };
  for (const { e } of entries) {
    if (!e || e.seq >= untilSeq) break;
    const m = e.m ?? {};
    if (e.dir === DIR_OUT && m.method === M.prompt) {
      flush();
      const t = textOf(m.params?.prompt);
      if (t) out.push(`[用户]\n${clip(t, ONE_MAX)}`);
    } else if (e.dir === DIR_OUT && m.method === "_session/steering") {
      const t = textOf(m.params?.prompt);
      if (t) out.push(`[用户插话]\n${clip(t, ONE_MAX)}`);
    } else if (e.dir === DIR_OUT && m.method === HANDOFF) {
      flush();
      out.push(`[切换] 从 ${m.params?.from ?? "?"} 换到 ${m.params?.to ?? "?"}`);
    } else if (e.dir === DIR_IN && m.method === M.update) {
      const u = m.params?.update ?? {};
      if (u.sessionUpdate === U.message && u.content?.type === "text") reply = (reply ?? "") + u.content.text;
      else if (u.sessionUpdate === U.tool && u.title) reply = `${reply ?? ""}\n(用了工具: ${u.title})\n`;
    }
  }
  flush();
  const kept = [];
  let size = 0;
  for (let i = out.length - 1; i >= 0; i--) {
    size += out[i].length;
    if (size > BUDGET) break;
    kept.unshift(out[i]);
  }
  return { text: kept.join("\n\n"), omitted: out.length - kept.length, total: out.length };
}

// 下一条消息前加一块交接上下文 (_meta.hxHandoff, 时间线不显示它)
export function withHandoff(s, blocks) {
  const h = s.info.handoff;
  delete s.info.handoff;
  s.set({});
  const { text, omitted, total } = history(s.log.read(0, s.log.size), h.seq);
  if (!total) return blocks;
  const head = [
    `[HX-AIOA 交接] 这段对话之前由 ${h.from} 进行, 现在换成你在同一个项目目录里接着做。`,
    "下面是之前的对话记录, 当作已经发生过的上下文; 不要重复已经完成的工作, 需要时自己去读文件确认现状。",
    omitted ? `(较早的 ${omitted} 条记录已省略)` : "",
    "记录结束后才是用户这次的新消息。",
  ].filter(Boolean);
  return [{ type: "text", text: `${head.join("\n")}\n\n${text}\n\n[记录结束]`, _meta: { hxHandoff: true } }, ...blocks];
}

// hx session/switch: { sid, instance, model?, mode?, config? }
export async function switchSession(ctx, s, p) {
  const inst = ctx.instance(p.instance);
  if (inst.id === s.info.instance) throw new Error("已经是这个 Agent");
  if (s.turn) throw new Error("这一轮还在进行, 等它结束或先打断再换 Agent");
  const old = { instance: s.info.instance, agent: s.info.agent, acpSid: s.info.acpSid, model: s.info.model, modes: s.info.modes };
  const from = old.agent || old.instance;
  if (s.live()) s.close();
  Object.assign(s.info, { instance: inst.id, agent: inst.name, acpSid: undefined, model: undefined, modes: undefined });
  try {
    await s.start(inst, { model: typeof p.model === "string" && p.model ? p.model : undefined, mode: p.mode, config: p.config });
  } catch (e) {
    // 新 Agent 起不来: 退回原来的 Agent (下次发消息照常恢复)
    if (s.live()) s.close();
    Object.assign(s.info, old);
    s.set({ err: undefined });
    ctx.persistIndex();
    throw e;
  }
  const e = s.record(DIR_OUT, { jsonrpc: JSONRPC, method: HANDOFF, params: { from, to: inst.name } });
  s.set({ handoff: { from, seq: e.seq } });
  ctx.persistIndex();
  return ctx.publicInfo(s.info);
}
