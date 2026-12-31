import { childOfBoardRow, gateOfReview, type CtxDispatchBridgeReq, type TodoItem, type Topic, type TopicChild, type TopicGate } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { linksTopicId } from "./match";
import { childWrite, gateSet, turnAttach } from "./points";

// 概念收敛的写入接线 (#2426 验收 3, 补缺口 #2495): 看板写入转写议题子项, 评审件流转写议题关卡, 派活带议题过 turn.attach;
// 议题行 body 里存 children / gate (旧端读不到照旧看卡上 "现在"); 转写是看板与评审件之后的一步, 被切点拒或议题不在只记日志, 不挡原路径
const topicsOf = (core: Core) => (core.chats as Partial<Core["chats"]> | undefined)?.topics;

/** 存议题的 children / gate (不进改卡记录, 不动群流里的卡), 推一次议题脏标记给在线的端与外接令牌。 */
function saveTopic(core: Core, t: Topic): void {
  topicsOf(core)?.put(t);
  core.ctx?.stream?.dirty("topics", { room: t.room, topic: t.id });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * 看板写入后转写 (#2426 "hxaioa ctx board 写入改成写议题子项, 旧接口保留一个版本做转写"): 写到的行按 topic 字段或标题里的 议题#N 落到议题,
 * 每个议题一次过 topic.child.write; after 只留同一议题里的子项 (指到别的议题的前置议题里画不出); 行换了议题的从原议题摘掉。返回改到的议题。
 */
export function boardToChildren(core: Core, by: string, written: readonly TodoItem[], rows: ReadonlyMap<string, TodoItem>, before: ReadonlyMap<string, TodoItem>): number[] {
  const topics = topicsOf(core);
  if (!topics || !written.length) return [];
  const exists = (id: number) => !!topics.get(id);
  const add = new Map<number, TopicChild[]>();
  const drop = new Map<number, string[]>();
  for (const row of written) {
    const c = childOfBoardRow(row, rows);
    if (!c) continue;
    const to = linksTopicId(row, exists);
    const prev = before.get(row.id);
    const from = prev ? linksTopicId(prev, exists) : null;
    if (from !== null && from !== to) drop.set(from, [...(drop.get(from) ?? []), c.id]);
    if (to !== null) add.set(to, [...(add.get(to) ?? []), c]);
  }
  const changed: number[] = [];
  for (const [id, gone] of drop) {
    const t = topics.get(id);
    if (!t?.children) continue;
    const children = t.children.filter((c) => !gone.includes(c.id)).map((c) => (c.after?.some((a) => gone.includes(a)) ? withAfter(c, c.after.filter((a) => !gone.includes(a))) : c));
    if (same(children, t.children)) continue;
    saveTopic(core, { ...t, children });
    changed.push(id);
  }
  for (const [id, batch] of add) {
    const t = topics.get(id);
    if (!t) continue;
    const cur = t.children ?? [];
    const known = new Set([...cur.map((c) => c.id), ...batch.map((c) => c.id)]);
    const inputs = batch.map((c) => (c.after ? withAfter(c, c.after.filter((a) => known.has(a))) : c));
    const out = childWrite(core, { topic: id, by, children: cur, inputs });
    if (out.deny) {
      console.warn(`看板行没转写进议题 #${id}:`, out.deny);
      continue;
    }
    if (same(out.children, cur)) continue;
    saveTopic(core, { ...t, children: out.children });
    if (!changed.includes(id)) changed.push(id);
  }
  return changed;
}

/** 看板写入方 (ctx board, 服务端写完成, 推进器, 回合落定跟随, 议题跟随) 写完都调这里: before 是写之前读到的行, written 是 upsert 写出的行。 */
export function boardWritten(core: Core, by: string, before: readonly TodoItem[], written: readonly TodoItem[]): number[] {
  const prev = new Map(before.map((t) => [t.id, t]));
  const rows = new Map(prev);
  for (const t of written) rows.set(t.id, t);
  return boardToChildren(core, by, written, rows, prev);
}

function withAfter(c: TopicChild, after: string[]): TopicChild {
  const { after: _, ...rest } = c;
  return after.length ? { ...rest, after } : rest;
}

/**
 * 评审件流转后写议题关卡 (#2426 "评审件变成议题的关卡字段, 点头动作写这个字段"): 评审件挂了议题才写; 待出图 / 待评审记待评审, 点头记已点头, 驳回记要改,
 * 每步过 topic.gate.set (点头与要改只归主人本人)。议题还没有关卡 (本功能上线前登记的评审件) 时先补一步待评审再走, 与评审件只能从待评审点头同口径。
 */
export function reviewToGate(core: Core, item: Pick<TodoItem, "topic" | "review">, by: string, main: boolean, now: number): TopicGate | null {
  const topics = topicsOf(core);
  if (!topics || !item.topic || !item.review) return null;
  const t = topics.get(item.topic);
  if (!t) return null;
  const next = gateOfReview(item.review).state;
  if (t.gate?.state === next) return t.gate;
  let gate = t.gate;
  if (next !== "pending" && gate?.state !== "pending") {
    const open = gateSet(core, { topic: t.id, by, main, now, ...(gate ? { gate } : {}), next: "pending" });
    if (open.deny) return (console.warn(`议题 #${t.id} 的关卡没写上:`, open.deny), null);
    gate = open.gate;
  }
  const out = gateSet(core, { topic: t.id, by, main, now, ...(gate ? { gate } : {}), next });
  if (out.deny || !out.gate) return (console.warn(`议题 #${t.id} 的关卡没写上:`, out.deny ?? "切点没给关卡"), null);
  saveTopic(core, { ...t, gate: out.gate });
  return out.gate;
}

/**
 * 派活挂议题 (#2426 "回合必须挂一个议题"): 带了议题的桥接派活过 turn.attach, 插件改挂到的议题须在本群才认, 不在就照原议题;
 * 没带议题的派活本步不自动开 "未归类" (会把接入范围从整群收窄到一个议题, 待主人在 #2426 定), 原样返回。
 */
export function attachTurn(core: Core, room: string, by: string, topic: number | undefined): number | undefined {
  const topics = topicsOf(core);
  if (!topics || !topic) return topic;
  // 带了议题时 core 不看 "未归类", 不为它列一遍本群议题
  const out = turnAttach(core, { room, by, topic });
  if (!out.topic || out.topic === topic) return topic;
  const t = topics.get(out.topic);
  if (t && t.room === room) return out.topic;
  console.warn(`turn.attach 改挂的议题 #${out.topic} 不在群 ${room}, 照原议题 #${topic}`);
  return topic;
}

/** 桥接派活的入参挂议题: 议题换了时接入范围 (取消重开带的旧范围) 跟着换。 */
export function attachBridge(core: Core, by: string, req: CtxDispatchBridgeReq): CtxDispatchBridgeReq {
  const topic = attachTurn(core, req.room, by, req.topic);
  if (topic === req.topic) return req;
  return { ...req, topic, ...(req.scope?.kind === "room" ? { scope: { ...req.scope, topic } } : {}) };
}
