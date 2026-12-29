// #2340 一件事一张卡 的分组与状态: node --import tsx client/web/src/ui/chat/onecard/model.check.ts (不进应用包)
// 样例 sample.json 是群 100008 线上 2026-12-29 的真实片段 (说明见文件头)
import { topicStream } from "../../../core/topic-model";
import type { Message } from "../../../core/chats";
import type { MentionDelivery, PresenceEntry, Topic } from "@hx-aioa/protocol";
import FX from "./sample.json";
import { cardView, latestCards, oneCardRows, plainError, topicState, type OneRow } from "./model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const all = FX.messages as unknown as Message[];
const rows = topicStream(all).map((r) => r.m);
const now = Math.max(...all.map((m) => m.ts)) + 60_000;
const typing = FX.presence.map((p) => ({ ...p, until: now + 600_000, work: { ...p.work, at: now - 30_000, due: now + 600_000 } })) as unknown as PresenceEntry[];
const working = new Set(typing.filter((t) => t.topic && t.work?.state === "working").map((t) => t.topic!));
const out = oneCardRows(rows, all, { working });
const card = (seq: number) => out.find((r): r is Extract<OneRow, { kind: "card" }> => r.kind === "card" && r.g.anchor.seq === seq)?.g;
const dl = (seq: number) => ((FX.deliveries as Record<string, MentionDelivery[]>)[String(seq)] ?? null);
const latest = latestCards(out);
const view = (seq: number) => cardView(card(seq)!, dl(seq), typing, (id) => latest.get(id) === seq, now);

// 改前: 群流按事件一条一行; 改后: 一件事一张卡
ok(rows.length > out.length, `改后行数变少 (${rows.length} -> ${out.length})`);
ok(!out.some((r) => r.kind === "msg" && r.m.seq === 34421), "补充 (引用锚的 @4B 是功能和样式) 收进卡, 不再单独一行");
ok(!out.some((r) => r.kind === "msg" && [34564, 34565, 34445, 34446, 34603, 34604, 34630].includes(r.m.seq)), "出错回执, 回复, 补充都收进各自的卡");

// 4B 探针那件: 投递失败 (上游 mid-reply) 但它后来回了 -> 已回复, 卡点不出现; 没被 @ 的总监回了也算一行
const a = view(34416);
ok(a.lines.map((l) => `${l.name}:${l.state}:${l.asked}`).join(",") === "4B-Muse之王:done:true,NekoPM总监:done:false", "被 @ 的在前, 跟进的在后, 都已回复");
ok(!a.block, "它问的那句 (还是三样式成品本身不对?) 主人已补充回答, 不再等你");
ok(a.process.some((p) => p.kind === "delivery" && p.text.startsWith("回到一半断了, 已自动重试")), "mid-reply 英文报错写成人话, 收进过程");
ok(!a.process.some((p) => /mid-reply|gateway/i.test(p.text)), "过程里不出现上游英文原文");
ok(a.process.some((p) => p.kind === "add" && p.seq === 34421), "主人的补充进过程");

// 出错: 4B 派活, 续9 网关没送到 (presence 也是出错) -> 出错 + 卡点 + 再 @
const e = view(34563);
const e9 = e.lines.find((l) => l.name === "产品调研-B站常驻续9");
ok(e9?.state === "error" && e9.summary === "网关没送到", "出错一行写人话");
ok(e.block?.tone === "error" && e.block.retry?.id === "ctx:ctx_1f26236b4e2561ba", "出错要人出手: 卡点带 再 @ 一次");

// 等你确认: 4B 跟进那句 "全绿等你贴门禁和定 S1/S6", 主人还没回
const w = view(34442);
ok(w.block?.tone === "wait" && /等你贴门禁/.test(w.block.text), `等你确认的卡点取那一句 (${w.block?.text})`);
ok(w.block?.who === "4B-Muse之王" && w.lines.every((l) => l.state === "done"), "等你 是派活的 4B 说的 (卡点写它), 被 @ 的那位已回复");

// 补充插进回合卡 (note.ins): 包括功能 收进 dstatus 那张卡
ok(card(34602)?.folded.some((m) => m.seq === 34603), "插进回合卡的补充收进同一张卡");

// 进行中只跟 presence 且只在该 Agent 最新一张卡上 (状态单一来源, 同底部胶囊)
const r = view(34629);
ok(r.lines[0]?.state === "run" && r.lines[0].summary.startsWith("正在逐个派活"), "最新一张卡跟 presence: 进行中 + 此刻在做");
ok(a.lines[0]?.state === "done", "4B 更早的卡不跟 presence, 停在当时的结果");
const runIds = new Set(out.flatMap((x) => (x.kind === "card" ? cardView(x.g, dl(x.g.anchor.seq), typing, (id) => latest.get(id) === x.g.anchor.seq, now).lines.filter((l) => l.state === "run").map((l) => l.id) : [])));
const presRun = new Set(typing.filter((t) => t.work?.state === "working").map((t) => t.id));
ok([...runIds].every((id) => presRun.has(id)), "卡上 进行中 的都在底部 工作中 里");

// 议题变化一行: 同一议题连着的两条并一行; 快照之间 等你确认 -> 在干; 结单 进行中 -> 已结
const deltas = out.flatMap((x) => (x.kind === "topic" ? [x.d] : []));
ok(deltas.filter((d) => d.topic.id === 34479).length === 1, "议题已结 + 改卡 只留一行");
ok(deltas.find((d) => d.topic.id === 34479)!.from === "进行中" && deltas.find((d) => d.topic.id === 34479)!.to === "已结", "结单写 进行中 -> 已结");
const probe = deltas.filter((d) => d.topic.id === 34257);
ok(probe[0]?.to === "等你确认" && probe[1]?.from === "等你确认" && probe[1]?.to === "在干", `探针议题 两次快照: ${probe.map((d) => `${d.from ?? ""}->${d.to}`).join(" ")}`);
ok(topicState({ ...(probe[1]!.topic as Topic), status: "dropped" }) === "已放弃", "放弃的议题");

ok(plainError("Muse gateway did not recover mid-reply") === "回到一半断了", "mid-reply");
ok(plainError("网关没送到 (云端 POST /accounts/x/projects/y), 请接入它的人看下网关后再 @") === "网关没送到", "带接口路径的原因去掉路径");
ok(plainError("它只读群消息, 不收 @") === "它只读群消息, 不收 @", "中文原因原样");
ok(plainError("ECONNRESET socket hang up") === "网关没送到" && plainError("weird upstream thing") === "上游出错", "纯英文不认识的给一句中文");
console.log(`onecard model.check 通过 ${n} 项 (群流 ${rows.length} 行 -> ${out.length} 行)`);
