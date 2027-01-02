// #2340 一件事一张卡 的分组与状态: node --import tsx client/web/src/ui/chat/onecard/model.check.ts (不进应用包)
// 样例 sample.json 是群 100008 线上 2026-12-29 的真实片段 (说明见文件头)
import { topicStream } from "../../../core/topic-model";
import type { Message } from "../../../core/chats";
import { relinkFailText, RELINK_WHY, type MentionDelivery, type PresenceEntry, type Topic } from "@hx-aioa/protocol";
import FX from "./sample.json";
import { CARD_STATE_TEXT, cardView, latestCards, oneCardRows, plainError, topicState, type OneRow } from "./model";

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

// 4B 探针那件: 投递失败 (上游 mid-reply) 但它后来回了, 不出错; 没被 @ 的总监回了也算一行;
// 13:00 4B @前端开发-信息流UI核验 (离卡里最后一条 12:42 只 18 分, 4B 在卡上) 接力进这张卡, 13:03 4B 等你贴门禁 -> 4B 等你确认
const a = view(34416);
ok(a.lines.map((l) => `${l.name}:${l.state}:${l.via}`).join(",") === "4B-Muse之王:wait:ask,前端开发-信息流UI核验:done:hand,NekoPM总监:done:follow", `被 @ 的在前, 接力的, 跟进的 (${a.lines.map((l) => `${l.name}:${l.state}:${l.via}`)})`);
ok(!a.error, "投递失败但后来回了, 不出错");
// 二版: 对话按时间全画出来, 最后一条回复就是结论; 系统噪音另算
ok(a.convo.map((c) => c.seq).join(",") === "34419,34420,34421,34428,34434,34442,34445,34446", `对话按时间: 回复, 主人的补充, 接力 (${a.convo.map((c) => c.seq)})`);
ok(a.convo.find((c) => c.seq === 34421)?.human && a.convo.find((c) => c.seq === 34421)?.add, "主人的补充在对话里, 靠右标 补充");
ok(a.convo.find((c) => c.seq === 34420)?.id === "ctx:ctx_1225c0adba98ad3d" && a.convo.find((c) => c.seq === 34419)?.id === "ctx:ctx_93e415fec16ac870", "多位 Agent 的回复各是各的说话人");
const full = (seq: number) => all.find((m) => m.seq === seq)!;
const fullText = (seq: number) => { const d = (full(seq) as { data: { summary?: string; title?: string } }).data; return (d.summary ?? d.title ?? "").trim(); };
ok(a.convo.find((c) => c.seq === 34434)?.blocks.some((b) => b.t === "md" && b.text === fullText(34434)), "回复原样全文, 不截一句");
ok(a.system.some((p) => p.kind === "delivery" && p.text.startsWith("回到一半断了, 已自动重试")), "mid-reply 英文报错写成人话, 收进系统");
ok(!a.system.some((p) => /mid-reply|gateway/i.test(p.text)), "系统里不出现上游英文原文");
ok(!a.convo.some((c) => a.system.some((p) => p.seq !== undefined && p.seq === c.seq)), "一条消息要么是对话要么是系统, 不两处画");

// 出错: 4B 派活, 续9 网关没送到 (presence 也是出错) -> 头行 出错 pill + 一行人话 + 再 @; 出错回执进系统, 不进对话
const e = view(34563);
const e9 = e.lines.find((l) => l.name === "产品调研-B站常驻续9");
ok(e9?.state === "error" && e.error?.text === "网关没送到" && e.error.id === "ctx:ctx_1f26236b4e2561ba", "出错一行写人话, 再 @ 指它");
ok(e.system.some((p) => p.kind === "error" && p.seq === 34564) && !e.convo.some((c) => c.seq === 34564), "出错回执是系统噪音");
ok(e.convo.find((c) => c.seq === 34565)?.who === "4B-Muse之王", "4B 换人那句是对话");

// 等你确认: 4B 跟进那句 "全绿等你贴门禁和定 S1/S6", 主人还没回 -> 头行 4B · 等你确认 (就是它那条气泡, 不另画卡点); 它之前问的那句主人已补充回答
const w = a;
ok(w.lines.filter((l) => l.state === "wait").map((l) => l.name).join() === "4B-Muse之王", "等你确认 pill 只挂在 4B 那行");
ok(w.lines.find((l) => l.name === "前端开发-信息流UI核验")?.state === "done", "被 @ 的那位已回复");
ok(w.convo.some((c) => c.seq === 34446 && c.blocks.some((b) => b.t === "md" && /等你贴门禁/.test(b.text))), "等你的那句就是对话里 4B 的气泡");

// @ 链 (二版): 22:36 主人 @4B 那件, 4B 转派 前端开发-探针样式 (23:06 / 23:09 / 23:11), 网关出错, 总监再说一次, 23:23 它回 -> 都在这张卡里, 不单独成行
const ch = card(34602)!;
const chain = [34619, 34620, 34621, 34622, 34623, 34628];
ok(chain.every((s) => ch.folded.some((m) => m.seq === s)), "@ 链收进同一张卡");
ok(!out.some((r) => (r.kind === "msg" && chain.includes(r.m.seq)) || (r.kind === "card" && chain.includes(r.g.anchor.seq))), "@ 链不漏到群流里单独一行 / 一张卡");
const c2 = view(34602);
ok(c2.lines.map((l) => `${l.name}:${l.via}`).join(",") === "4B-Muse之王:ask,前端开发-探针样式:hand,NekoPM总监:follow", `头行: 被 @ 的, 转派的 (接力), 跟进的 (${c2.lines.map((l) => `${l.name}:${l.via}`)})`);
const said = (seq: number) => c2.convo.find((c) => c.seq === seq);
ok(said(34619)?.id === "ctx:ctx_93e415fec16ac870" && said(34628)?.id === "ctx:ctx_228fb1605f0b7f2e" && said(34628)?.who === "前端开发-探针样式", "转派与回复各用说话人自己的头像与名字");
ok(said(34619)?.blocks.some((b) => b.t === "md" && b.text.startsWith("@前端开发-探针样式")) && said(34619)?.to.length === 0, "@ 目标写在正文里的, 正文画成提及");
ok(said(34628)?.to.map((t) => t.name).join() === "4B-Muse之王", "正文没写 @ 的 (回给 4B), 另画 @ 胶囊");
ok(!said(34621) && c2.system.some((p) => p.seq === 34621 && p.kind === "error"), "转派中途网关出错进系统");
ok(c2.convo.map((c) => c.seq).join(",") === "34603,34604,34619,34620,34622,34623,34628", `对话按时间 (${c2.convo.map((c) => c.seq)})`);
ok(c2.conv?.seq === 34628 && c2.conv.conv.grant === "ctx_228fb1605f0b7f2e", "看完整对话 打开最新那条回合卡盖的会话");
ok(!c2.lines.some((l) => l.state === "wait"), "派活里转述的 \"等 Heng_Xin 点头\" 不算等你");
// @ 链时间窗按卡里最后一条 (同安卓), 不按说话人自己上次出声: 4B 13:00 离它自己 12:17 已 43 分, 但离卡里 12:42 只 18 分 -> 并进探针那张
ok(["34442", "34445", "34446"].every((s) => card(34416)!.folded.some((m) => String(m.seq) === s)) && !card(34442), "13:00 派活, 13:02 回复, 13:03 4B 都并进 12:14 探针卡");
ok(!out.some((r) => r.kind === "msg" && [34442, 34445, 34446].includes(r.m.seq)), "接力三条不在群流单独一行");
ok(view(34416).convo.find((c) => c.seq === 34445)?.who === "前端开发-信息流UI核验", "13:02 的回复是它自己的气泡");
// 离卡里最后一条超过 30 分的派活自成一张卡: 把 13:00 那三条挪到 12:42 + 31 分之后
{
  const last = all.find((m) => m.seq === 34434)!.ts;
  const shift = last + 31 * 60_000 - all.find((m) => m.seq === 34442)!.ts;
  const moved = all.map((m) => ([34442, 34445, 34446].includes(m.seq) ? { ...m, ts: m.ts + shift } : m));
  const o2 = oneCardRows(topicStream(moved).map((r) => r.m), moved, { working });
  const g2 = o2.find((r): r is Extract<OneRow, { kind: "card" }> => r.kind === "card" && r.g.anchor.seq === 34442)?.g;
  ok(g2?.folded.map((m) => m.seq).join() === "34445,34446", "离卡里最后一条超过 30 分, 不并进旧卡");
}

// 补充插进回合卡 (note.ins): 包括功能 收进 dstatus 那张卡
ok(card(34602)?.folded.some((m) => m.seq === 34603), "插进回合卡的补充收进同一张卡");
ok(c2.convo.filter((c) => c.human && /包括功能/.test(c.blocks.map((b) => (b.t === "md" ? b.text : "")).join())).length === 1, "插进回合卡的补充只画一次 (原消息在卡里, 卡上的 note 不再画)");

// 进行中只跟 presence 且只在该 Agent 最新一张卡上 (状态单一来源, 同底部胶囊)
const r = view(34629);
ok(r.lines[0]?.state === "run" && r.lines[0].live?.startsWith("正在逐个派活"), "最新一张卡跟 presence: 进行中 + 此刻在做");
ok(a.lines[0]?.state === "wait" && !a.lines[0].live, "4B 更早的卡不跟 presence, 停在当时的结果");
const runIds = new Set(out.flatMap((x) => (x.kind === "card" ? cardView(x.g, dl(x.g.anchor.seq), typing, (id) => latest.get(id) === x.g.anchor.seq, now).lines.filter((l) => l.state === "run").map((l) => l.id) : [])));
const presRun = new Set(typing.filter((t) => t.work?.state === "working").map((t) => t.id));
ok([...runIds].every((id) => presRun.has(id)), "卡上 进行中 的都在底部 工作中 里");

// #2403 回合三态: 在线状态说问不清忙闲 (work.unsure) 写 确认中 (仍在跑, 不读成 已回复); 声明等人 (turn blocked) 写 等你确认; 推来的帧没了才落回消息推断
{
  const g = card(34629)!;
  const who = g.agents[0]!.id;
  const self = typing.find((t) => t.id === who)!;
  const with_ = (work: NonNullable<PresenceEntry["work"]>) => cardView(g, dl(g.anchor.seq), [{ ...self, work }], () => true, now).lines[0]!;
  const unsure = with_({ state: "working", turn: "replying", unsure: true, at: now });
  ok(unsure.state === "check" && CARD_STATE_TEXT[unsure.state] === "确认中", "问不清: 头行 确认中");
  ok(/31 分钟/.test(unsure.live ?? ""), "确认中 悬停说明最迟何时落定");
  ok(with_({ state: "working", turn: "blocked", at: now }).state === "wait", "声明等人: 等你确认");
  ok(with_({ state: "working", turn: "replying", at: now }).state === "run", "没问不清: 进行中");
  ok(with_({ state: "working", turn: "working", due: now - 1, at: now }).state === "error", "等回调过了截止: 本机翻超时");
}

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
// #2415: 接入失效且自动重接没成, 出错一行写清是重接没成并带上那条投递 (卡上给 重接 按钮, 不是 再 @)
ok(plainError(relinkFailText("小享", "网关没送到 [建对话] (502 upstream timeout)")) === "接入失效, 自动重接没成: 网关没送到", "重接没成写人话");
ok(plainError(relinkFailText("小享", RELINK_WHY.account)) === `接入失效, 自动重接没成: ${RELINK_WHY.account}`, "重接没成的中文原因原样");
{
  const anchor = out.flatMap((r) => (r.kind === "card" ? [r.g.anchor] : []))[0]!;
  const a = { id: "ctx:ctx_xx", name: "服务端开发-小享", via: "ask" as const };
  const g = { anchor, agents: [a], folded: [] };
  const rl: MentionDelivery = { id: a.id, name: a.name, state: "failed", reason: relinkFailText(a.name, "网关没送到 (502)"), retry: "relink" };
  const v = cardView(g, [rl], [], () => false, now);
  ok(v.error?.relink?.retry === "relink" && v.error.text.startsWith("接入失效, 自动重接没成"), `重接没成的卡给 重接: ${JSON.stringify(v.error)}`);
  ok(!cardView(g, [{ ...rl, retry: undefined }], [], () => false, now).error?.relink, "普通送达失败仍是 再 @");
  ok(v.system.some((e) => e.text.endsWith("可点重接")), "系统一栏写可点重接");
}
console.log(`onecard model.check 通过 ${n} 项 (群流 ${rows.length} 行 -> ${out.length} 行)`);
