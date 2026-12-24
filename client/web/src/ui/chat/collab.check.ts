// 群内 Agent 协作纯逻辑自测 (#351): node --import tsx client/web/src/ui/chat/collab.check.ts (不进应用包)
import { MENTION_REASON, ctxAgentMode, ctxBotMentionable, ctxBotTag, pollListening, type CtxAgentMode, type CtxGrantTarget, type CtxPerm } from "@hx-aioa/protocol";
import { MOCK_BOTS } from "../../core/projects-mock";
import { readersLine, typingLine, workRail } from "./bot-presence";
import { AGENTS_LABEL, flatten, groupCandidates, MEMBERS_LABEL, type Candidate } from "./mention-groups";
import { backspaceTag, quoteMention, sentMentions, skipTag, snapCaret, swapQuoteTag, tagRanges, typedQuery, typedTags } from "./quote-mention";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const ME = "u_hx";
const agents = [{ keyId: "k1", sourceId: "agent:k1" }];
const msg = (id: string, name: string, by?: string) => ({ source: { id, name }, ...(by ? { by } : {}) });

// 引用即 @
ok(quoteMention(msg("user:u_xm", "小明", "u_xm"), ME, agents)?.id === "u_xm", "引用人带他的账号 id");
ok(quoteMention(msg("user:u_hx", "恒心", ME), ME, agents) === null, "引用自己不带");
ok(quoteMention(msg("ctx:ctx_xm01", "小明的助手"), ME, agents)?.id === "ctx:ctx_xm01", "人引用外接机器人带 ctx:<id>");
ok(quoteMention(msg("ctx:ctx_xm01", "小明的助手"), ME, agents)?.tag === "@小明的助手", "机器人名字用服务端给的来源名");
ok(quoteMention(msg("agent:k1", "构建机器人"), ME, agents)?.id === "agent:k1", "定时巡群的云 Agent带 agent:<keyId>");
ok(quoteMention(msg("probe:x", "主机探针"), ME, agents) === null, "插件与探针等来源不带");
// 引用即补充 (#861): 沿引用链找到 @ 过的桥接 Agent, 引用引用也不断
const CHAIN: Record<number, { from: string; mentions?: string[]; replySeq?: number }> = {
  1: { from: "user:u_hx", mentions: ["ctx:hk"] },
  2: { from: "ctx:hk", replySeq: 1 },
  3: { from: "user:u_xm", replySeq: 2 },
  4: { from: "user:u_hx", replySeq: 3 },
  8: { from: "user:u_a", replySeq: 9 },
  9: { from: "user:u_b", replySeq: 8 },
};
const chain = { get: (s: number) => CHAIN[s], name: (id: string) => (id === "ctx:hk" ? "Hark" : undefined) };
const qc = (seq: number, id: string, name: string, by?: string) => quoteMention({ seq, ...msg(id, name, by) }, ME, agents, chain);
ok(qc(1, "user:u_hx", "恒心", ME)?.id === "ctx:hk", "单层: 引用我 @ 它的那条带它");
ok(qc(4, "user:u_hx", "恒心", ME)?.tag === "@Hark", "多层: 引用引用我补充的那条也带它");
ok(qc(3, "user:u_xm", "小明", "u_xm")?.id === "ctx:hk", "引用别人的补充带它, 不带那人");
ok(qc(2, "ctx:hk", "Hark 2")?.tag === "@Hark 2", "引用它的回复用消息上的来源名");
ok(qc(8, "user:u_a", "阿", "u_a")?.id === "u_a", "成环不卡死, 照旧带那人");

// 输入框里的 @: 可见, 可删, 换引用时换掉
ok(swapQuoteTag("", null, "@小明的助手") === "@小明的助手 ", "引用时插到最前面");
ok(swapQuoteTag("看下这个", null, "@小明") === "@小明 看下这个", "已有文字时放在前面");
ok(swapQuoteTag("@小明 看下这个", "@小明", "@小红") === "@小红 看下这个", "换引用换掉自动带的那个");
ok(swapQuoteTag("@小明 看下这个", "@小明", null) === "看下这个", "取消引用去掉自动带的那个");
ok(swapQuoteTag("改过了 @小明", "@小明", null) === "改过了 @小明", "用户挪动过的不动");
ok(swapQuoteTag("@小明 你好", null, "@小明") === "@小明 你好", "已经 @ 了不重复");
ok(swapQuoteTag("@小明的助手 你好", null, "@小明") === "@小明 @小明的助手 你好", "名字前缀相同不算已有");

const picked = new Map([["@小明的助手", "ctx:ctx_xm01"], ["@小明", "u_xm"]]);
ok(sentMentions("@小明的助手 看下日志", picked).join() === "ctx:ctx_xm01", "只带留在文字里的; @小明 不被 @小明的助手 误中");
ok(sentMentions("看下日志", picked).length === 0, "删掉 @ 后发出的 mentions 不含它");
ok(sentMentions("@小明 @小明的助手", picked).length === 2, "两个都在就都带");

// 处理中与在读
ok(typingLine([{ id: "ctx:ctx_xm01", name: "小明的助手" }, { id: "user:u_xh", name: "小红" }]) === "小明的助手 工作中 · 小红 正在输入", "机器人写工作中, 人写正在输入");
// #681: 桥接 Agent 由服务端带 work; 出错与超时单独一段带原因, 到 due 还在工作中自己翻成超时
const hark = { id: "ctx:ctx_hk1", name: "Hark", work: { state: "working" as const, due: 1000 } };
ok(typingLine([hark, { id: "ctx:ctx_xm01", name: "小明的助手" }], 999) === "Hark, 小明的助手 工作中", "桥接与读写模式同一种写法");
ok(typingLine([hark], 1000) === `Hark 超时: ${MENTION_REASON.timeout}`, "到截止翻成超时");
ok(typingLine([{ id: "ctx:ctx_hk1", name: "Hark", work: { state: "failed", reason: "网关没送到" } }, { id: "user:u_xh", name: "小红" }], 0) === "Hark 出错: 网关没送到 · 小红 正在输入", "出错带原因");
ok(typingLine([{ id: "ctx:ctx_xm01", name: "小明的助手" }, hark], 1000) === `Hark 超时: ${MENTION_REASON.timeout} · 小明的助手 工作中`, "出错与超时排在工作中前面");
ok(typingLine([]) === "", "没人时为空");
// 工作轨 (#712): 工作中的 Agent 进轨, 文字是服务端给的动态; 状态行只留出错, 超时与人
const busy = { id: "ctx:ctx_hk1", name: "Hark", work: { state: "working" as const, live: "正在执行 web_search" } };
ok(JSON.stringify(workRail([busy, { id: "ctx:ctx_xm01", name: "小明的助手" }, { id: "user:u_xh", name: "小红" }], 0).map((r) => r.text)) === JSON.stringify(["Hark: 正在执行 web_search", "小明的助手 工作中"]), "轨上写它在做什么, 没有动态写工作中, 人不进轨");
ok(typingLine([busy, { id: "ctx:ctx_f", name: "坏的", work: { state: "failed", reason: "网关没送到" } }, { id: "user:u_xh", name: "小红" }], 0, true) === "坏的 出错: 网关没送到 · 小红 正在输入", "有轨时状态行不重复工作中");
ok(readersLine(MOCK_BOTS) === "小明的助手 (本地 Agent, 小明 接入), 小红的 Codex (本地 Agent, 小红 接入) 在读", "在读列全部本地 Agent, 带接入人 (#711 同安卓)");
ok(readersLine([]) === "" && readersLine(undefined) === "", "没有机器人不写");
ok(readersLine([{ ...MOCK_BOTS[0]!, topic: 3 }]) === "小明的助手 (议题 #3, 本地 Agent, 小明 接入) 在读", "议题范围的写出议题号 (#844)");

// @ 选择器分组
const u = (id: string, name: string): Candidate => ({ id, name, kind: "user" });
const users = [u("u_xm", "小明"), u("u_xh", "小红"), u("u_zy", "张宇")];
const head: Candidate[] = [{ id: "all", name: "全体", kind: "all" }, { id: "agent:k1", name: "构建机器人", kind: "agent" }];
const bots: Candidate[] = MOCK_BOTS.filter((b) => ctxBotMentionable(b)).map((b) => ({ id: b.id, name: b.name, kind: "bot" }));
// #661: 只列本群, 三段 全体 / Agent / 群成员, 不按工作区分, 同一个人只出现一次
const g = groupCandidates({ head, bots, users: [...users, u("u_xm", "小明")] }, "");
ok(AGENTS_LABEL === "Agent", "Agent 段不叫云 Agent: 本地 Agent 也在这段");
ok(g.map((x) => x.label).join() === `,${AGENTS_LABEL},${MEMBERS_LABEL}`, "组顺序: 全体, Agent, 群成员; 没有工作区段");
ok(g[0]!.items.map((c) => c.id).join() === "all", "全体单独在最上面, 不和 Agent 混");
ok(g[1]!.items.map((c) => c.name).join() === "构建机器人,小明的助手", "已接入的 Agent 一段, 本地 Agent 只有可 @ 的");
ok(flatten(g).filter((x) => x.c.id === "u_xm").length === 1, "重复的成员只出现一次");
ok(new Set(flatten(g).map((x) => x.key)).size === flatten(g).length, "键唯一");
ok(g.at(-1)!.items.map((c) => c.id).join() === "u_xm,u_xh,u_zy", "群成员就是传进来的本群成员");
ok(!flatten(g).some((x) => x.c.id === "u_out"), "群外的人不在候选");
// #1295: 不输前缀列全名单, 不截断 (以前每组只出 6 个, 第 7 个起要输前缀才露出来)
const many = Array.from({ length: 40 }, (_, i) => ({ id: `ctx:b${i}`, name: i === 39 ? "NeKo-PM" : `B${i}`, kind: "bot" as const }));
const crowd = groupCandidates({ head, bots: many, users: Array.from({ length: 120 }, (_, i) => u(`u_${i}`, `人${i}`)) }, "");
ok(crowd[1]!.items.some((c) => c.name === "NeKo-PM") && crowd[1]!.items.length === 41, "不输前缀 Agent 段列全部, 排在后面的也在");
ok(crowd.at(-1)!.items.length === 120, "群成员不截断, 滚动看完");
const q = groupCandidates({ head, bots, users }, "小明");
ok(q.map((x) => x.label).join() === `${AGENTS_LABEL},${MEMBERS_LABEL}`, "过滤后空组去掉");

// @ 候选与右栏同一批 (#661): 右栏列全部, 只读与未接入另标; 候选只取收 @ 的
const bot = (joined: boolean, canMention: boolean, mode?: CtxAgentMode) => ({ joined, canMention, ...(mode ? { mode } : {}) });
ok(ctxBotMentionable(bot(true, true)) && ctxBotTag(bot(true, true)) === "读写", "收 @ 的进候选, 右栏标读写");
ok(ctxBotMentionable(bot(true, true, "bridge")) && ctxBotTag(bot(true, true, "bridge")) === "桥接", "网关接入的进候选, 标桥接不标只读 (#672)");
const grant = (perms: CtxPerm[], target?: CtxGrantTarget) => ({ perms, triggers: ["mention" as const], ...(target ? { target } : {}) });
ok(ctxAgentMode(grant(["read"], { gateway: "g", agentId: "a" })) === "bridge" && ctxAgentMode(grant(["read", "listen", "send"])) === "readwrite" && ctxAgentMode(grant(["read"])) === "readonly", "三种模式按接入方式推断, 旧网关令牌就是桥接");
ok(!ctxBotMentionable(bot(true, false)) && ctxBotTag(bot(true, false)) === "只读", "只读的不进候选, 右栏标只读");
ok(!ctxBotMentionable(bot(false, true)) && ctxBotTag(bot(false, true)) === "未接入", "没接入的不进候选, 右栏标未接入");
ok(MOCK_BOTS.filter((b) => ctxBotMentionable(b)).length + MOCK_BOTS.filter((b) => b.joined && ctxBotTag(b) === "只读").length === MOCK_BOTS.length, "右栏 = 候选 + 只读, 不漏人");
ok(pollListening({ name: "构建机器人" }, [{ name: "构建机器人" }]) && !pollListening({ name: "构建机器人" }, [{ name: "Claude Code" }]), "定时巡群按名字认在听");

// @ 实体 (#661): 含空格的名字整段算一个, 退格整删, 光标进不去, 手打也认
const tags = ["@Hark", "@Hark 2"];
ok(JSON.stringify(tagRanges("@Hark 2 看下", tags)) === JSON.stringify([{ start: 0, end: 7, tag: "@Hark 2" }]), "长名字先占");
ok(JSON.stringify(backspaceTag("问 @Hark 2 ", 10, tags)) === JSON.stringify({ text: "问 ", caret: 2 }), "实体后的空格后退格整段删");
ok(JSON.stringify(backspaceTag("问 @Hark 2", 9, tags)) === JSON.stringify({ text: "问 ", caret: 2 }), "紧跟实体退格整段删");
ok(backspaceTag("问 @Hark 2 好", 12, tags) === null, "别处退格交给输入框");
ok(snapCaret("@Hark 2 看", 3, tags) === 7, "光标落进实体挪到末尾");
ok(skipTag("问 @Hark 2 好", 9, tags, -1) === 2, "实体右边按左键跳到 @ 前面 (#1065)");
ok(skipTag("问 @Hark 2 好", 2, tags, 1) === 9, "实体左边按右键跳到实体后面");
ok(skipTag("问 @Hark 2 好", 10, tags, -1) === null, "实体后的空格照常左移");
ok(skipTag("问 @Hark 2 好", 1, tags, 1) === null, "普通文字照常右移");
ok(skipTag("问 @Hark 2 好", 9, [], -1) === null, "不是实体的 @ 照常移动");
ok(typedTags("@Claude Code 看下 @Hark", [{ id: "ctx:c", name: "Claude Code" }, { id: "ctx:h", name: "Hark" }]).get("@Claude Code") === "ctx:c", "手打含空格的名字也认");
ok(typedQuery("问 @Hark ", ["Hark 2", "Codex"]) === "Hark ", "候选名以它开头时可以带空格");
ok(typedQuery("问 @Hark 看", ["Hark 2"]) === null, "对不上候选就收起");
ok(typedQuery("问 @Co", ["Codex"]) === "Co", "普通的照旧");
ok(typedQuery("你好@", []) === "", "紧跟中文也弹 (#801)");
ok(typedQuery("@小明 和@Co", ["Codex"]) === "Co", "连续 @ 第二个人 (#801)");
ok(typedQuery("你好，@", []) === "", "紧跟标点也弹 (#801)");
ok(typedQuery("问＠", []) === "", "全角 ＠ 也弹 (#801)");
ok(typedQuery("发到 a@b", []) === null, "邮箱不弹 (#801)");
// 议题范围 (#844): 只进它那个议题的候选, 群流与别的议题不列; 群级的照旧哪里都列
const inTopic = { ...bot(true, true), topic: 7 };
ok(!ctxBotMentionable(inTopic) && ctxBotMentionable(inTopic, 7) && !ctxBotMentionable(inTopic, 8), "议题 Agent 只在它的议题里进候选");
ok(ctxBotMentionable(bot(true, true), 7), "群级 Agent 在议题里照旧进候选");

console.log(`collab.check: ${n} 条通过`);
