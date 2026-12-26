import { MENTION_REASON, QUERY_BEFORE, QUERY_LIMIT, QUERY_STREAM, QUERY_UNREAD_AFTER, quotaLowText, quotaStuckText, quotaSwitchText, quotaTaskLine, registerNoticeText, type CtxChatBot, type ProjectsView, type TaskSnapshot } from "@hx-aioa/protocol";
import { useTheme } from "@hx/ui/theme";
import { KitToaster } from "../kit/feedback";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { Sidebar, SidebarFooter, SidebarProvider } from "@hx/ui/ui/sidebar";
import { AgentBoardItem } from "../shell/AgentBoard";
import { lazy, Suspense, useEffect, useState } from "react";
import { appearance } from "../../core/appearance";
import { refresh } from "../../core/auth";
import { chats } from "../../core/chats";
import { faces } from "../../core/faces";
import { feed } from "../../core/feed";
import { STORAGE_REFRESH } from "../../core/constants";
import { link } from "../../core/link";
import { presence } from "../../core/presence";
import { liveTurns } from "../../core/live-turns";
import { projects } from "../../core/projects";
import { MOCK_BOTS, MOCK_PROJECTS } from "../../core/projects-mock";
import { Conversation } from "../Conversation";
import { InspectorPane } from "../Inspector";
import InfoPage from "../chat/info/InfoPage";
import { parseInfo } from "../chat/info/model";
import { installUploadMock, mockFileCreate } from "./upload-mock";
import { TOPIC_AGENT, topicFlood, topicScenario } from "./topic-mock";
import { topics } from "../../core/topics";
import { topicOpenKey } from "../../core/topic-model";
import { setRailTab } from "../chat/topic/parts";
import { TopicView } from "../chat/topic/TopicView";
import { sendersRoute } from "../chat/senders-mock";
import { KitImagePicker } from "../kit/image-picker";
import PROGRESS_FX from "../../../../../protocol/fixtures/progress-card/faces.json";
import CARD_FX from "../../../../../protocol/fixtures/msg-card/cards.json";
import CARD_IMG from "../../../../../protocol/fixtures/msg-card/orange-cat.png?url";
import TURN_FX from "../../../../../protocol/fixtures/msg-card/turns.json";

// 只在 vite dev 且地址带 ?chatmock 时由 main.tsx 加载: 不登录, 用内存假数据看群聊页 (截图自检, 与 ?camock 的云 Agent 对话对照), 生产包里剔除
// 场景 (#351): 外接机器人回帖 (外接标记), 人引用机器人, 页头 "在听" 与 "在读", 状态行 "处理中"; 加 &join 时本群在未加入的项目里 (输入框 "发言即加入")
// 群信息 (#412): &rail 右栏 (成员, 群公告, 群文件), &info 群信息页, &info=<子页> 子页 (settings, files, members ...)
// 只有自己的群 (#864): &solo 群资料不给成员数与身份, 看右栏照样分页签
// 附件 (#416): &upload 时上传与发送走假服务端 (upload-mock.ts), 文件名带 slow 卡在中途, 带 fail 传到一半失败
// 大图与卡片 (#416): &media 再来一张图和一张 HTML 卡片, 查看大图可左右翻; &picks 多一个日报群, 消息菜单有 "精选"
// 搜索 (#416): &palette 打开 Ctrl+K 面板 (消息组搜已加载的消息), &info=search 群内查找记录
// 邮件设置 (#416): &mail 本群当邮件会话, &info=mail 看显示偏好与自动转发规则
// 全局入口 (#1064): &global 左边侧栏左下角的 "N 个 Agent 工作中", 点开与输入框左上胶囊同一个弹层
// 进度卡 (#636): &progress 四张派活进度卡; &work (#779) 外接 Agent 带在做的进度卡, 看工作中胶囊弹层与右栏 Agent 行; &hxoa (#807) 没有卡, 只有 hxoa 心跳拼的此刻进度
// 聚合卡片 (#685): &card 云 Agent 通知群里三张完成推送卡片 (正在回复, 回完, 分段的一段对话 #861), 与安卓 MsgCardShotTest 同一份样例 protocol/fixtures/msg-card
// 回合卡 (#687): &turn 群里 @ 桥接的 Hark 后转回的三张回合卡 (工作中, 已完成, 出错), 样例 protocol/fixtures/msg-card/turns.json; &turn&live (#22166) 工作中那张在消息里只有首段 (首段插的那一行), 之后的段由 GET .../turns 补回原地盖上 (插件后端的进行中卡, 刷新与休眠后应看到同一张);
//   &chat 首段之后林插一句 (卡停在它前面), &wake 打开时还没拉回, 1.5 秒后连上补的 turn 帧到 (DO 醒来)
// 议题 (#832, 样图 docs/design/mockups/topic.html): &topic=1 群流里的议题卡 (收进的两条折在卡底) 与结论卡, &topic=2 加右栏 议题 页签,
//   &flood=<页数> 再来几页大多发进议题的消息 (#16995 往上翻); &topic=3 议题内页 (钉着的议题卡, 改卡记录, 发到议题), &topic=4 输入框里 @小明的助手 且记住了开成议题 (起点线与勾选, 去掉一条闲聊); 假接口在 topic-mock.ts
// 未读 (#399): &unread=<n> 后面再聊 n 条且都没读 (停在 "以下为新消息"), n 超过一页 (50) 时停在底部给 "n+ 条未读"; &incoming=<n> 打开后往上翻, 再来 n 条新消息
const CommandPalette = lazy(() => import("../CommandPalette"));
const NOW = Date.now();
const MAIL_RULES = [{ id: "r1", on: true, domain: "github.com", subject: "CI", channel: "dev-room", keep: true }, { id: "r2", on: false, from: "billing@example.com", channel: "dev-room", keep: false }];
const MIN = 60_000;
const CH = "dev-room";
// &as=member: 我是子号且只是群成员 (删除只删本机, 撤回只限自己 2 分钟内)
const AS_MEMBER = new URLSearchParams(location.search).get("as") === "member";
const ME = { id: "u1", name: "hx", display: "HX", role: AS_MEMBER ? "member" : "owner" };
const JOIN = new URLSearchParams(location.search).has("join");
const src = (id: string, name: string, type?: string) => ({ id, name, ...(type ? { type } : {}) });
const byOf = (id: string) => (id.startsWith("user:") ? { by: id.slice(5) } : {});
let seq = 100;
const ev = (who: { id: string; name: string }, title: string, at: number, extra: Record<string, unknown> = {}) => ({
  id: `e${++seq}`,
  seq,
  ts: NOW - at * MIN,
  kind: "event",
  channel: CH,
  priority: "happening",
  source: who,
  ...byOf(who.id),
  data: { title, severity: "info" },
  ...extra,
});
const me = src("user:u1", "HX");
const lin = src("user:u2", "林");
const bot = src("agent:k1", "构建机器人");
const xm = src("user:u_xm", "小明");
const helper = src(MOCK_BOTS[0]!.id, MOCK_BOTS[0]!.name, "ctx");
const MESSAGES = [
  ev(lin, "今晚把云 Agent 页对齐群聊吧", 40),
  ev(me, "好, 我先把消息行和输入框抽成公共组件", 30),
  ev(bot, "构建 #258 通过 · 用时 3 分 12 秒\nhttps://github.com/HengXin666/HX-AIOA/actions", 20),
  ev(lin, "@小明的助手 帮忙看下构建为什么慢了一分钟", 12, { mentions: [MOCK_BOTS[0]!.id] }),
  ev(helper, "看过了: 依赖缓存键带了时间戳, 每次都没命中。改成按 lockfile 算就好。", 10, { reply: { seq: 104, id: "e104", src: "林", text: "@小明的助手 帮忙看下构建为什么慢了一分钟" } }),
  ev(me, "@小明的助手 那顺手提个 PR", 8, { mentions: [MOCK_BOTS[0]!.id], reply: { seq: 105, id: "e105", src: "小明的助手", text: "看过了: 依赖缓存键带了时间戳" } }),
  ev(lin, "@HX 截图发群里看看", 6, { mentions: ["u1"] }),
  ev(lin, "", 5, { data: { title: "构建日志贴这了", severity: "info", file: { id: "f1", name: "build-258.log", size: 48_213, mime: "text/plain" } } }),
  ev(me, "", 4, { data: { title: "右栏截图", severity: "info", file: { id: "f2", name: "群聊右栏-1440.png", size: 312_480, mime: "image/png" } } }),
  ev(xm, "", 3, { data: { title: "回归清单, 发版前跑一遍", severity: "info", file: { id: "f3", name: "发版回归清单.pdf", size: 1_204_224, mime: "application/pdf" } } }),
];
// &md: Agent 发的 Markdown (#416), 我刚发的一条在撤回窗口内
if (new URLSearchParams(location.search).has("md")) {
  MESSAGES.push(
    ev(helper, "## 构建变慢\n原因: **缓存键**带了时间戳, ~~每次~~都没命中。\n\n1. 改成按 `package-lock.json` 算\n2. 去掉 `--no-cache`\n\n```ts\nconst key = hash(lockfile);\n```\n\n> 详见 [PR #258](https://github.com/HengXin666/HX-AIOA/pull/258) @HX", 3),
    ev(me, "- 好\n- 我来合 @林", 0.5),
  );
}
const Q = new URLSearchParams(location.search);
// &look=multica: 消息行用时间线排法 (外观 → 聊天样式); 不带是默认的 QQ 气泡 (#803)
if (Q.get("look") === "multica") appearance.set({ chat: "multica" });
const CARD_HTML = "<div style='padding:12px'><h3>构建 #259 周报</h3><p>通过 41 次, 失败 3 次, 平均 2 分 05 秒。</p><ol>" + Array.from({ length: 14 }, (_, i) => `<li>第 ${i + 1} 项: 回归用例全部通过</li>`).join("") + "</ol></div>";
if (Q.has("media")) {
  MESSAGES.push(
    ev(xm, "", 2, { data: { title: "发版页截图", severity: "info", file: { id: "f5", name: "发版页-1440.png", size: 201_004, mime: "image/png" } } }),
    ev(bot, "构建周报", 1, { data: { title: "构建周报", severity: "info", html: CARD_HTML } }),
  );
}
// 群相册 (#691): &album 再来几张图 (配 &info=album 看网格, &info 看群文件与群相册两行)
const ALBUM_HUES = ["%23e0a33a", "%2322c55e", "%23ef4444", "%23a855f7", "%2306b6d4", "%23f97316"];
if (Q.has("album")) MESSAGES.push(...ALBUM_HUES.map((_, i) => ev([lin, xm, me][i % 3]!, "", 2 - i * 0.2, { data: { title: "截图", severity: "info", file: { id: `p${i}`, name: `截图-${i + 1}.png`, size: 180_000 + i * 1000, mime: "image/png" } } })));
const TOPIC = Number(Q.get("topic")) || 0;
const TOPICS = TOPIC ? topicScenario({ ev, ch: CH, now: NOW, me, lin, xm, helper, fresh: TOPIC === 4 }) : null;
if (TOPICS) MESSAGES.push(...(TOPICS.messages as typeof MESSAGES));
// 自助接入 (#877 #892 盲审): &register 小明的助手凭带 可自助接入群 的令牌接进一个云 Agent, 群里以它的身份说一句 (切点 agent.register.notice 的 core 文案)
if (Q.has("register")) {
  const writer = { id: "ctx:ctx_writer", name: "写手", type: "ctx", kind: "cloud-user" };
  MESSAGES.push(ev(me, "@小明的助手 写文档那块交给一个新的云 Agent, 你帮它接进来", 1.2, { mentions: [MOCK_BOTS[0]!.id] }), ev(writer, registerNoticeText("写手", MOCK_BOTS[0]!.name, { project: "HX-AIOA", purpose: "写代码", account: "主账号" }), 0.8));
}
// 额度预警与同组切换 (#894): &quota 群里三种系统提示行 (切点 agent.quota.low / agent.quota.switch 的 core 文案), 同撤回那行居中灰字
if (Q.has("quota")) {
  const line = (text: string, at: number) => ev(src("system:quota", "额度提醒"), text, at, { data: { title: text, severity: "normal", systemLine: true } });
  MESSAGES.push(line(quotaLowText("小明的助手", "今日额度", 92), 1.5), line(quotaSwitchText("小明的助手", "写手"), 1), line(quotaStuckText("写手", quotaTaskLine("@写手 跑一遍单测")), 0.5));
}
// 知识库引用 (#953 第三切片): &kb 一条带引用的 Agent 回复, 同群议题画成可点的引用, 越权的只一行 "另有 N 条引用不可见"
if (Q.has("kb")) {
  const bot = { id: MOCK_BOTS[0]!.id, name: MOCK_BOTS[0]!.name, type: "ctx", kind: "cloud-user" };
  const text = `按 [kb:topic:1] 的结论, 桥接不注入; 精选 [kb:pick:${CH}/101]; 另见 [kb:topic:9] 与 [kb:handoff:ctx_x]`;
  const kb = [
    { source: "topic", ref: "1", ok: true, title: "桥接 502 排查", room: CH, topic: 1 },
    { source: "topic", ref: "9", ok: false },
    { source: "handoff", ref: "ctx_x", ok: false },
    { source: "pick", ref: `${CH}/101`, ok: true, title: "新桥接建对话只等 20 秒, 改 60 秒", room: CH, seq: 101 },
  ];
  MESSAGES.push(ev(bot, text, 0.4, { data: { title: text, severity: "info", kb } }));
}
if (TOPIC === 2) setRailTab("topics");
if (TOPIC === 4) {
  localStorage.setItem(topicOpenKey("u1", CH), "1");
  localStorage.setItem(`aioa.draft.${CH}`, `@${MOCK_BOTS[0]!.name} 查清登录页为什么白屏, 引用里两条是现象`);
}
// &progress (#636): 派活进度卡, 同安卓截图的三张样例
if (Q.has("progress")) {
  // 与安卓 ProgressCardShotTest 同一份样例 protocol/fixtures/progress-card/faces.json, 同样三张: Codex 上一步与最近动作 (#861), Claude Code 卡点, Hark 对话里派的
  const who = { Codex: src("ctx:g-codex", "Codex", "ctx"), "Claude Code": src("ctx:g-claude", "Claude Code", "ctx"), Hark: src("ctx:g-hark", "Hark", "ctx") } as Record<string, { id: string; name: string }>;
  const fx = (name: string) => (PROGRESS_FX as { name: string; card: { agent: string; at: number } }[]).find((x) => x.name === name)!.card;
  const card = (name: string, at: number) => {
    const c = fx(name);
    const d = NOW - at * MIN - c.at;
    const shifted = JSON.parse(JSON.stringify(c), (k, v) => (k === "at" && typeof v === "number" ? v + d : v));
    return ev(who[c.agent]!, "", at, { data: { title: "进度卡", severity: "info", progress: shifted } });
  };
  MESSAGES.push(card("上一步与最近动作", 2.5), card("卡点与检查点不同", 1.5), card("Hark 对话里派的", 1));
}
// &card (#685): 云 Agent 的完成推送卡片, Hub 代理的图片由下面的 fetch 回样例图
if (Q.has("card")) {
  const ca = src("system:cloud-agent", "云 Agent");
  const open = { to: "plugin", plugin: "hengxin666.cloud-agent", path: ["gw1", "a1", "p1"] };
  for (const [i, x] of (CARD_FX as { title: string; summary: string; card: unknown }[]).entries()) MESSAGES.push(ev(ca, x.title, 2 - i, { data: { title: x.title, summary: x.summary, severity: "info", card: x.card, open } }));
}
const TURN_STRETCH = 6;
const LIVE: { key: string; ev: Record<string, unknown> }[] = [];
const TURN_STAMPS = new Set(["at", "upd", "liveAt"]);
const TURN_AGO: [string, number][] = [["done", 40], ["error", 20], ["going", 8.5]];
if (Q.has("turn")) {
  // 来源带服务端盖上的种类, 身份标写 "云 Agent"
  const hark = { ...src("ctx:ctx_hark", "Hark", "ctx"), kind: "cloud-user" };
  // 样例的时间是一次真实回合 (秒级), 截图前搬到 "现在" 附近并拉开 TURN_STRETCH 倍, 让消息头, 卡里每段, 抽屉同一个钟 (同安卓 MsgCardShotTest turnAt):
  // 卡开张 = 消息时间, 已完成 40 分钟前, 出错 20 分钟前, 工作中 8.5 分钟前 (它的动态落在 "刚刚", 每段是 "N 分钟前")
  const fx = TURN_FX as { name: string; quote: string; card: { face: { title: string; at: number } } }[];
  for (const [name, ago] of TURN_AGO) {
    const x = fx.find((f) => f.name === name)!;
    const open = NOW - ago * MIN;
    const card = JSON.parse(JSON.stringify(x.card), (k, v) => (TURN_STAMPS.has(k) && typeof v === "number" ? open + (v - x.card.face.at) * TURN_STRETCH : v));
    // &ins: 工作中那张卡在第一段回复后插一条主人的补充 (#805)
    if (name === "going" && Q.has("ins")) card.parts.splice(1, 0, { type: "note", tone: "info", text: "顺便把飞牛那张换成深色模式的截图", ins: 99, by: "HX", at: open + 2 * MIN });
    const reply = { seq: 0, id: `e-turn-${x.name}`, src: "HX", text: `@Hark ${x.quote}` };
    if (name !== "going" || !Q.has("live")) MESSAGES.push(ev(hark, x.card.face.title, ago, { data: { title: x.card.face.title, severity: "info", card }, reply }));
    else {
      // &live (#22166 主人定 "首段插 1 行把位置定住"): 群流里是首段那一刻插进 ev 的那一行 (只有第一段), 之后的段与动态在插件后端, 由 GET .../turns (或连上时的 turn 帧) 补回, 原地盖在这一行上
      const k = `bridge:${x.name}`;
      const first = { ...card, parts: card.parts.slice(0, 1), face: { ...card.face, live: undefined } };
      const row = ev(hark, x.card.face.title, ago, { data: { title: x.card.face.title, severity: "info", card: first }, reply, dedupeKey: k });
      MESSAGES.push(row);
      LIVE.push({ key: `${hark.id}|${k}`, ev: { ...row, data: { title: x.card.face.title, severity: "info", card } } });
    }
  }
  // &chat: 回合进行中 (首段之后) 林插了一句, 看回合卡的位置 (core 与插件都停在首段那一刻, 插话在它后面)
  if (Q.has("chat")) MESSAGES.push(ev(lin, "我先插一句: 截图要深色的", 5));
}
// &wake[=毫秒] (#22166 DO 休眠醒来): 打开时 GET .../turns 还是空 (醒来前), 过一会 (默认 1.5 秒) 服务端连上补的整份 turn 帧到 (醒来从插件后端拉回)
const WAKE = Q.has("wake");
const WAKE_MS = Number(Q.get("wake")) || 1500;
let woke = !WAKE;
// &turn 的执行记录 (#712): 网关里这个对话, 接入人私下说的在前 (抽屉只看这一回合, 它们不显示), 最后一条还在跑
const REC_MEDIA = "/api/v1/cloud-agent/gateways/gw1/media?accountId=acc_h&ref=harkatt%3A%2F%2F";
const TURN_RECORD = {
  agent: "Hark",
  owner: "HX",
  items: [
    { id: "r0", role: "user", text: "先帮我把 NAS 调研的大纲列一下", at: NOW - 40 * MIN },
    { id: "r1", role: "assistant", text: "大纲: 1. 首页布局 2. 应用管理 3. 存储视图", at: NOW - 39 * MIN, media: [{ kind: "image", name: "outline.png", url: `${REC_MEDIA}outline` }] },
    // 与工作中那张卡同一个钟: @ 在卡开张前半分钟, 首段 6.5 分钟前, 动态 30 秒前
    { id: "r2", role: "user", text: "HX 在群「AIOA 开发群」说: 调研群晖 DSM, 飞牛 fnOS, Unraid 三家 NAS 的首页布局", at: NOW - 9 * MIN, mine: true },
    { id: "r3", role: "assistant", text: "收到, 开始做。", at: NOW - 6.5 * MIN, mine: true, steps: [{ name: "web_search", status: "done", summary: "群晖 DSM 7 桌面 · 8 条结果" }] },
    // 记录里的图 (生成的截图) 与附件: 卡上已存成群文件的认名字用群文件, 其余走网关代理地址
    { id: "r3b", role: "assistant", text: "先放两张桌面截图, 草稿附上。", at: NOW - 3 * MIN, mine: true, media: [{ kind: "image", name: "nas3-dsm.jpg", url: `${REC_MEDIA}dsm` }, { kind: "image", name: "nas3-fnos.jpg", url: `${REC_MEDIA}fnos` }, { kind: "file", name: "NAS 首页调研草稿.md", url: `${REC_MEDIA}draft`, mime: "text/markdown", size: 5120 }] },
    { id: "r4", role: "assistant", text: "", at: NOW - 0.5 * MIN, mine: true, steps: [{ name: "generate_image", status: "running" }], live: "正在执行 generate_image" },
  ],
};
// &conv (#861, 同安卓 BridgeThreadShotTest): 我 @ 桥接的 Grok (带一张截图), 中间林说了别的, Grok 分段回复 (一条带图), 林引用它的回复补充, 我引用林的补充再补充:
// 根留在原位, 补充与回复挂在根下, 默认只露最新一条; &conv=open 展开, &conv=menu 展开后右键串里林那条, &conv=jump 点最新一条的引用跳到收着的那条;
// &conv=multi 一条 @ Grok 和 Codex, 根只出现一次, 各挂一串
const CONV = Q.get("conv");
if (CONV !== null) {
  const grok = src("ctx:ctx_grok", "Grok", "ctx");
  const codex = src("ctx:ctx_codex", "Codex", "ctx");
  const G = ["ctx:ctx_grok"];
  const ref = (m: { seq: number; id: string; data: { title: string } }, who: string) => ({ reply: { seq: m.seq, id: m.id, src: who, text: m.data.title } });
  const pic = (title: string, id: string, name: string) => ({ data: { title, severity: "info", file: { id, name, size: 182_000, mime: "image/png" } } });
  if (CONV === "multi") {
    const ask = ev(me, "@Grok @Codex 帮看下 #661 的截图哪里不对", 3, { mentions: ["ctx:ctx_grok", "ctx:ctx_codex"] });
    const g1 = ev(grok, "配色对比度不够, 次要文字看不清。", 2.6, ref(ask, "HX"));
    const c1 = ev(codex, "输入栏底色发灰, 占位字也淡。", 2.4, ref(ask, "HX"));
    MESSAGES.push(ask, ev(lin, "我先去吃饭", 2.5), g1, c1, ev(grok, "我出一版对比度调高的。", 2.2));
  } else {
    const ask = ev(me, "@Grok 帮我看下内联对话为什么不折叠", 3, { mentions: G, ...pic("@Grok 帮我看下内联对话为什么不折叠", "p0", "折叠前.png") });
    const r1 = ev(grok, "看了: 整轮回复被合成了一条, 卡片也没有分段。", 2.6, ref(ask, "HX"));
    const r2 = ev(grok, "我把每条回复拆成一条普通消息, 默认只露最新一条, 点开看全部。", 2.4, pic("我把每条回复拆成一条普通消息, 默认只露最新一条, 点开看全部。", "p1", "改后.png"));
    const s1 = ev(lin, "@Grok 顺便把回复者的头像也带上", 2.2, { mentions: G, ...ref(r2, "Grok") });
    const s2 = ev(me, "@Grok 引用引用也要算补充", 2, { mentions: G, ...ref(s1, "林") });
    const r3 = ev(grok, "好, 每条都带头像与菜单; 引用链最多沿 20 层找回这一回合。", 1.6, ref(s2, "HX"));
    MESSAGES.push(ask, ev(lin, "我先去开会, 回来看", 2.8), r1, r2, s1, s2, r3);
  }
}
// &mention (#661 #672, 同安卓 MentionShotTest; #1295 排第 7 的 NeKo-PM 以前要输前缀才露出来): 我接入的 Grok 与 Hark 接了网关账号, 是桥接 (#861: Grok 网关连通是待命, Hark 网关被拦是离线并写原因) (进候选, @ 经网关转给它, 回复发回群); Claude Code (小明, 离线) 与 Codex (小红) 收 @; 我接入还没接入成功的 Gemini;
// 我 @ 它们的消息下面有投递状态 (Grok 已送达, Codex 读不到这条, Claude Code 等它来取), 点开是临时对话
const MENTION = Q.has("mention");
const GROK_TARGET = { gateway: "abcd1234", agentId: "a_grok", accountId: "acc_g", projectId: "p_g" };
const CLOUD_BOTS: typeof MOCK_BOTS = [
  { id: "ctx:ctx_grok", name: "Grok", label: "Grok", kind: "cloud-user", face: { product: "grok" }, product: "grok", issuer: { id: "u1", name: "HX" }, canMention: true, joined: true, mode: "bridge", target: GROK_TARGET, reach: { ok: true, at: NOW } },
  { id: "ctx:ctx_hark", name: "Hark", label: "Hark", kind: "cloud-user", face: { product: "hark" }, product: "hark", issuer: { id: "u_lin", name: "林" }, canMention: true, joined: true, mode: "bridge", target: { ...GROK_TARGET, agentId: "a_hark" }, reach: { ok: false, at: NOW, reason: "出口被上游拦了 (403)" } },
  { id: "ctx:ctx_claude", name: "Claude Code", label: "Claude Code", kind: "local", face: { product: "claude" }, product: "claude", issuer: { id: "u_xm", name: "小明" }, canMention: true, joined: true, mode: "readwrite" },
  { id: "ctx:ctx_codex", name: "Codex", label: "Codex", kind: "local", face: { product: "codex" }, product: "codex", issuer: { id: "u_xh", name: "小红" }, canMention: true, joined: true, mode: "readwrite" },
  { id: "ctx:ctx_gemini", name: "Gemini", label: "Gemini", kind: "local", face: {}, product: "gemini", issuer: { id: "u1", name: "HX" }, canMention: false, joined: false },
];
// &work (#779): 两个外接 Agent 带服务端给的进度卡: 小明的助手在做 (在线状态里也在干活, 有 PR), 小红的 Codex 卡住等你看 (不在在线状态里, 靠卡进胶囊)
const WORK_CARDS: Record<string, CtxChatBot["card"]> = {
  [MOCK_BOTS[0]!.id]: { issue: 779, title: "胶囊与右栏显示 Agent 在做的活", url: "https://github.com/HengXin666/HX-AIOA/issues/779", agent: MOCK_BOTS[0]!.name, state: "working", origin: "group", step: { done: 3, total: 5, title: "两端渲染" }, ckpt: { phase: "impl", text: "胶囊弹层接上进度条", at: NOW - 2 * MIN }, pr: { number: 780, url: "https://github.com/HengXin666/HX-AIOA/pull/780" }, at: NOW - 2 * MIN },
  [MOCK_BOTS[1]!.id]: { issue: 612, title: "工作区映射 P11 进度卡", url: "https://github.com/HengXin666/HX-AIOA/issues/612", agent: MOCK_BOTS[1]!.name, state: "blocked", origin: "group", step: { done: 1, total: 4 }, blocker: "等你定右栏的配色", at: NOW - 6 * MIN },
};
// &hxoa (#807): 两个外接 Agent 都没有进度卡, 服务端从 hxoa 心跳拼了此刻进度: 小明的助手分支认得出 #807, 小红的 Codex 认不出 issue (不在在线状态里, 靠进度进胶囊)
const HXOA_PROGRESS: Record<string, CtxChatBot["progress"]> = {
  [MOCK_BOTS[0]!.id]: { issue: 807, state: "working", step: { done: 2, total: 5, title: "两端渲染", items: ["读协议与切点", "服务端拼无卡进度", "两端渲染", "截图对照", "开 PR"] }, ckpt: { phase: "impl", text: "右栏次行接上无卡进度", at: NOW - MIN }, branch: "hxoa/aioa-807-progress", at: NOW - MIN },
  [MOCK_BOTS[1]!.id]: { state: "working", step: { done: 3, total: 7, title: "跑单测" }, ckpt: { phase: "test", text: "hxoa-dispatch 9 条全过", at: NOW - 3 * MIN }, branch: "hxoa/codex-9a14e957", at: NOW - 3 * MIN },
};
// 议题里接的 Agent (#844, &topic 时): 只在它的议题里进 @ 候选, 议题卡 参与 一行有它
const TOPIC_BOT: CtxChatBot[] = TOPICS ? [{ id: TOPIC_AGENT.id, name: TOPIC_AGENT.name, label: TOPIC_AGENT.name, kind: "local", face: { product: "codex" }, product: "codex", issuer: { id: "u1", name: "HX" }, canMention: true, joined: true, mode: "readwrite", topic: TOPICS.open }] : [];
// &global (#1064): 左边画侧栏左下角的全局 "N 个 Agent 工作中" 入口, 在线状态里的 Agent 带工作状态, 对照输入框左上胶囊
const GLOBAL = Q.has("global");
const BOTS = [...(MENTION ? [...CLOUD_BOTS, MOCK_BOTS[0]!, { id: "ctx:ctx_neko", name: "NeKo-PM", label: "NeKo-PM", kind: "local", face: {}, issuer: { id: "u1", name: "HX" }, canMention: true, joined: true, mode: "readwrite" }] : Q.has("work") ? MOCK_BOTS.map((b) => ({ ...b, card: WORK_CARDS[b.id] })) : Q.has("hxoa") ? MOCK_BOTS.map((b) => ({ ...b, progress: HXOA_PROGRESS[b.id] })) : MOCK_BOTS), ...TOPIC_BOT];
if (MENTION) {
  MESSAGES.push(
    ev(me, "@Grok @Codex 帮看下 #661 的截图, 侧栏的 Agent 状态对不对", 2, { mentions: ["ctx:ctx_grok", "ctx:ctx_codex"] }),
    ev(src("ctx:ctx_grok", "Grok", "ctx"), "看了, 侧栏的状态都对, 间距的细节我在对话里跟你说。", 1.5, { reply: { seq: 0, id: "e-grok", src: "HX", text: "@Grok @Codex 帮看下 #661 的截图, 侧栏的 Agent 状态对不对" } }),
    ev(me, "@Claude Code 再跑一遍 e2e", 1, { mentions: ["ctx:ctx_claude"] }),
    ev(me, "@Hark 登录页报错帮看下原因", 0.8, { mentions: ["ctx:ctx_hark"] }),
    ev(src("ctx:ctx_hark", "Hark", "ctx"), "看了, 是登录接口返回 401 时没清旧令牌, 改 auth.ts 里的重试即可。", 0.5, { reply: { seq: 0, id: "e-hark", src: "HX", text: "@Hark 登录页报错帮看下原因" } }),
    // #752: 定时巡群 构建机器人 接了网关账号, @ 它马上转进它建定时任务的对话, 记为已处理 (已送达)
    ev(me, "@构建机器人 今晚的构建先跑一遍", 0.3, { mentions: ["agent:k1"] }),
  );
}
const DELIVERY: Record<string, { id: string; name: string; state: string; reason?: string }[]> = {
  "e-grok": [
    { id: "ctx:ctx_grok", name: "Grok", state: "replied", reason: MENTION_REASON.replied },
    { id: "ctx:ctx_codex", name: "Codex", state: "failed", reason: MENTION_REASON.missed },
  ],
  "e-wait": [{ id: "ctx:ctx_claude", name: "Claude Code", state: "waiting", reason: MENTION_REASON.waiting }],
  "e-hark": [{ id: "ctx:ctx_hark", name: "Hark", state: "replied", reason: MENTION_REASON.replied }],
  "e-patrol": [{ id: "agent:k1", name: "构建机器人", state: "delivered" }],
  // &conv: 根下挂着谁的回复, 谁就是已回复 (没有 "送达失败" 底下却有回复的自相矛盾)
  "e-conv": [
    { id: "ctx:ctx_grok", name: "Grok", state: "replied", reason: MENTION_REASON.replied },
    ...(CONV === "multi" ? [{ id: "ctx:ctx_codex", name: "Codex", state: "replied", reason: MENTION_REASON.replied }] : []),
  ],
};
const GROK_MSGS = [
  { id: "h1", role: "user", text: "你以 \"Grok\" 的身份帮我做事: 需求只来自我在这个对话里说的话, 怎么做按你自己的判断。我给你接上持久的工具: …", blocks: [], createdAt: NOW - 30 * MIN },
  { id: "h2", role: "assistant", text: "接好了: hxaioa 已登录。群里 @ 我的会转到这里, 我的回复会发回群; 要单独交代的直接在这里跟我说。", blocks: [], createdAt: NOW - 29 * MIN },
  { id: "h3", role: "user", text: "HX 在群「AIOA 开发群」说: @Codex 帮看下 #661 的截图, 侧栏的 Agent 状态对不对", blocks: [], createdAt: NOW - 2 * MIN },
  { id: "h4", role: "assistant", text: "看了, 侧栏的状态都对, 间距的细节我在对话里跟你说。", blocks: [], createdAt: NOW - 1.5 * MIN },
];
// 假的云 Agent 网关: 临时对话里嵌的对话组件要读账号, 会话, 消息
function caRoute(path: string): unknown {
  const p = path.replace(/^.*\/cloud-agent/, "");
  if (p.endsWith("/accounts")) return { groups: [], accounts: [{ id: "acc_g", email: "grok@example.com", name: "Grok 主力号", status: "online", groupId: "ungrouped" }] };
  // 同 Hark 的今日与周期额度 (#688): 今日明早 0 点刷新, 周期 17 天后
  if (p.endsWith("/quota")) return { accountId: "acc_g", meters: [{ id: "daily", label: "今日额度", used: 300_000, limit: 1_000_000, unit: "token", percent: 30, resetAt: new Date(new Date(NOW).setHours(24, 0, 0, 0)).getTime() }, { id: "pool", label: "周期额度", used: 7_400_000, limit: 10_000_000, unit: "token", percent: 74, resetAt: NOW + 17 * 86_400_000 }] };
  if (p.endsWith("/runs")) return { runs: [] };
  if (p.endsWith("/projects")) return { projects: [{ id: "p_g", kind: "project", title: "接入 Grok", activityAt: NOW - 29 * MIN }] };
  if (p.includes("/messages")) return { messages: GROK_MSGS };
  return { ok: true };
}
// 表情反应 (#999 片2): &react 几条消息下带表情条 (我贴过的高亮, 人多的写 "等 n 人"), 贴 / 取消走假接口; 加 &react=live 打开后 2 秒 "别人" 推送贴了一个
if (Q.has("react")) {
  const u = (id: string, name: string) => ({ id, name });
  const crowd = Array.from({ length: 12 }, (_, i) => u(`u_c${i}`, `群友${i + 1}`));
  const put = (i: number, reactions: unknown) => Object.assign(MESSAGES[i]!, { reactions });
  put(0, [{ emoji: "👍", users: [u("u1", "HX"), u("u_xm", "小明")] }, { emoji: "🎉", users: [u("u_xm", "小明")] }]);
  put(2, [{ emoji: "❤️", users: crowd }, { emoji: "👀", users: [u("u2", "林")] }]);
  put(4, [{ emoji: "🙏", users: [u("u1", "HX")] }, { emoji: "😂", users: [u("u2", "林"), u("u_xm", "小明"), u("u_c1", "群友2")] }]);
}
const UNREAD = Number(Q.get("unread")) || 0;
const INCOMING = Number(Q.get("incoming")) || 0;
const LINES = ["缓存键改完了, 构建回到两分钟", "云 Agent 页的引用条也对齐了吗", "对齐了, 截图在 PR 里", "安卓那边下周跟", "侧栏树的更多展开再看一眼", "今晚合吧", "我先跑一遍 e2e", "e2e 过了", "好"];
const chatter = (n: number, at: number) => Array.from({ length: n }, (_, i) => ev([lin, xm, me][i % 3]!, LINES[i % LINES.length]!, at - (i * at) / Math.max(n, 1)));
const EXTRA = UNREAD || INCOMING ? chatter(Math.max(UNREAD, 0) + 12, 5) : [];
MESSAGES.push(...EXTRA, ...(topicFlood(Number(Q.get("flood")) || 0, ev, [lin, xm, me]) as typeof MESSAGES));
// 打开前读到倒数第 UNREAD 条之前
const READ = UNREAD ? MESSAGES[MESSAGES.length - 1 - UNREAD]!.seq : 999;
const UPLOAD = Q.has("upload");
// 群聊右栏截图那张图: 假的下载地址给一张 SVG
const SHOT_SVG = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300"><rect width="480" height="300" fill="#1e2433"/><rect x="24" y="24" width="120" height="252" rx="10" fill="#2b3245"/><rect x="164" y="24" width="292" height="40" rx="10" fill="#36405a"/><rect x="164" y="80" width="220" height="28" rx="8" fill="#4a6cf7"/><rect x="164" y="120" width="260" height="28" rx="8" fill="#36405a"/></svg>')}`;
if (UPLOAD) {
  MESSAGES.push(ev(lin, "[文件] 接口说明.pdf", 2, { data: { title: "[文件] 接口说明.pdf", severity: "info", file: { id: "f4", name: "接口说明.pdf", size: 734_003, mime: "application/pdf" } } }));
  installUploadMock((f, file) => ev(me, f.body.kind === "text" ? f.body.text : "", 0, { cid: f.cid, data: { title: f.body.kind === "text" ? f.body.text : "", severity: "info", ...(file ? { file } : {}) } }));
}
const MEMBERS = [
  ["u1", "HX"],
  ["u2", "林"],
  ["u_xm", "小明"],
  ["u_xh", "小红"],
  ["u_zy", "张宇"],
].map(([id, display], i) => ({ id, name: id, display, role: i === 0 ? "owner" : "member", joined: NOW }));
const NOTICE = "周五 20:00 发版, 发版前把 PR 合进 main。\n回归清单在群文件里, 跑完在群里回一句。\n有阻塞直接 @HX。";
const RAIL = Q.has("rail") || TOPIC === 2;
const INFO = Q.has("info") ? parseInfo([CH, "info", Q.get("info") ?? ""]) : null;
const WS_MEMBERS: Record<string, string[]> = { "w:novice": ["u1", "u2", "u_xm", "u_xh"], "w:hxoa": ["u1", "u2", "u_xm"] };
// &join: 本群放进 "测试组" (我没加入, 服务端不给 role)
const VIEW: ProjectsView = JOIN
  ? { ...MOCK_PROJECTS, projects: MOCK_PROJECTS.projects.map((p) => (p.id === "j:qa" ? { ...p, chats: [...p.chats, { channel: CH, ord: 9 }] } : p)) }
  : { ...MOCK_PROJECTS, projects: MOCK_PROJECTS.projects.map((p) => (p.id === "j:dev" ? { ...p, chats: [...p.chats, { channel: CH, ord: 9 }] } : p)) };

// &tasks=<n> (#416 P0-5): 本群 n 个等你确认的任务 (0 = 只有运行中的), 一个运行中, 一个在别的群 (不该出现); 点键的帧记在 window.__acts, 0.4 秒后回执并把任务记为完成
const TASKS = Q.has("tasks") ? Math.max(0, Number(Q.get("tasks")) || 0) : -1;
const task = (id: string, p: Partial<TaskSnapshot>): TaskSnapshot => ({ id, agent: "构建机器人", title: id, state: "waiting", created: NOW - 9 * MIN, updated: NOW - MIN, ...p });
const WAITING: TaskSnapshot[] = [
  task("t-rm", { title: "清理旧构建产物", summary: "磁盘只剩 2 GB, 删掉 30 天前的构建目录", subject: "build-server", prompt: { id: "p", question: "rm -rf /srv/builds/2026-10-*", options: [{ id: "once", label: "批准一次", style: "primary" }, { id: "reject", label: "拒绝" }, { id: "session", label: "本会话都允许" }, { id: "always", label: "一直允许", style: "danger" }], danger: true }, updated: NOW - 2 * MIN }),
  task("t-pr", { agent: MOCK_BOTS[0]!.name, title: "提交 PR: 缓存键改按 lockfile", prompt: { id: "p", question: "推送分支 fix/cache-key 并开 PR?", options: [] }, updated: NOW - 4 * MIN }),
  task("t-dep", { title: "升级依赖", prompt: { id: "p", question: "把 vite 从 6.0 升到 6.2?", options: [{ id: "approve", label: "升级" }, { id: "reject", label: "先不" }] }, updated: NOW - 6 * MIN }),
  task("t-old", { title: "发版通知", prompt: { id: "p", question: "群发发版通知?", options: [], expired: true }, updated: NOW - 8 * MIN }),
];
const MOCK_TASKS: [TaskSnapshot, string][] = TASKS < 0 ? [] : [
  ...WAITING.slice(0, TASKS).map((t): [TaskSnapshot, string] => [t, CH]),
  [task("t-run", { state: "running", title: "跑回归测试", step: "e2e 3/5: 群聊页", progress: 0.6 }), CH],
  [task("t-else", { title: "别的群的任务", prompt: { id: "p", question: "不该出现", options: [] } }), "other-room"],
];
const taskEv = ([t, channel]: [TaskSnapshot, string]) => ({ id: `task:${t.id}`, seq: 0, ts: t.updated, kind: "task", channel, priority: t.state === "waiting" ? "need_me" : "happening", source: src(`agent:${t.agent}`, t.agent, "agent"), data: t });
function mockTasks(): void {
  if (TASKS < 0) return;
  const w = window as unknown as { __acts: unknown[] };
  w.__acts = [];
  const write = link.write.bind(link);
  link.write = (frame: object) => {
    const f = frame as { t?: string; aid?: string; taskId?: string; kind?: string };
    if (f.t !== "act") return write(frame);
    w.__acts.push(frame);
    setTimeout(() => {
      link.frames.emit({ t: "act_ok", aid: f.aid, state: "ok" });
      const t = MOCK_TASKS.find(([x]) => x.id === f.taskId)?.[0];
      if (t) link.frames.emit({ t: "task", task: { ...t, state: f.kind === "reject" ? "cancelled" : "done", updated: Date.now() } });
    }, 400);
    return true;
  };
  link.frames.emit({ t: "overview", overview: { generatedAt: NOW, tasks: MOCK_TASKS.map(([t]) => t), layers: { need_me: MOCK_TASKS.map((x) => ({ ev: taskEv(x), count: 1, ids: [`task:${x[0].id}`] })) } } });
}

function route(url: URL, init?: RequestInit): unknown {
  const path = url.pathname;
  if (path.endsWith("/auth/refresh")) return { access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: ME };
  if (path.endsWith("/chats")) return { chats: [...(Q.has("picks") ? [{ channel: "dev-daily", title: "AIOA 日报", members: 1, role: "owner", digest: "daily", updated: NOW - 60 * MIN }] : []), { channel: CH, title: "AIOA 开发群", ...(Q.has("solo") ? {} : { members: 5, role: AS_MEMBER ? "member" : "owner" }), notice: NOTICE, read: READ, updated: NOW, ...(TOPIC ? { repo: "https://github.com/HengXin666/HX-AIOA" } : {}), ...(Q.has("mail") ? { view: "mail" } : {}), agents: [{ keyId: "k1", sourceId: "agent:k1", name: "构建机器人", reads: [CH], created: NOW - 3 * 86_400_000, joined: NOW - 3 * 86_400_000, active: NOW - 5 * MIN, ...(MENTION ? { target: GROK_TARGET } : {}) }] }] };
  const topicHit = TOPICS?.route(path, init);
  if (topicHit !== undefined) return topicHit;
  if (path.endsWith(`/chats/${CH}`) && init?.method === "PATCH") return { chat: { channel: CH, title: "AIOA 开发群", members: 5, role: "owner", updated: NOW, ...JSON.parse(String(init.body)) } };
  if (path.endsWith(`/chats/${CH}/ctx`)) return { bots: BOTS, polls: [{ name: "构建机器人", sourceId: "agent:k1", ...(MENTION ? { taskTitle: "每晚跑一遍构建并报结果" } : {}) }] };
  const status = /\/chats\/[^/]+\/mentions\/(\d+)$/.exec(path);
  if (status) {
    const m = MESSAGES.find((x) => x.seq === Number(status[1])) as { data: { title: string } } | undefined;
    return { items: DELIVERY[CONV !== null ? "e-conv" : m?.data.title.includes("@Grok") ? "e-grok" : m?.data.title.includes("@Hark") ? "e-hark" : m?.data.title.includes("@构建机器人") ? "e-patrol" : "e-wait"] ?? [] };
  }
  if (/\/events\/seq\/\d+\/reactions$/.test(path)) return {};
  if (path.includes("/cloud-agent")) return caRoute(path);
  if (path.includes("/messages")) {
    const [before, stream] = [Number(url.searchParams.get(QUERY_BEFORE)) || Number.MAX_SAFE_INTEGER, url.searchParams.get(QUERY_STREAM) === "1"]; // stream 同服务端 (#1326): 只回群流
    const older = MESSAGES.filter((m) => m.seq < before && !(stream && (m as { topic?: number }).topic !== undefined));
    const page = older.slice(-(Number(url.searchParams.get(QUERY_LIMIT)) || older.length));
    const after = url.searchParams.get(QUERY_UNREAD_AFTER);
    if (after === null) return { messages: page, head: seq };
    const bound = page[0]?.seq ?? before;
    const unreadBefore = MESSAGES.filter((m: { seq: number; by?: string; deleted?: unknown; topic?: number }) => !(stream && m.topic !== undefined) && m.seq > Number(after) && m.seq < bound && m.by !== ME.id && !m.deleted).length;
    return { messages: page, head: seq, unreadBefore };
  }
  const ws = /\/workspaces\/([^/]+)\/members$/.exec(path);
  if (ws) return { members: (WS_MEMBERS[decodeURIComponent(ws[1]!)] ?? []).map((member) => ({ member, role: "member", joined: NOW })) };
  if (path.includes("/members")) return { members: MEMBERS };
  if (/\/users\/[^/]+\/rooms$/.test(path)) return { channels: [CH, "dev-other"] };
  if (path.includes("/turns/")) return TURN_RECORD;
  if (path.endsWith("/turns")) return { turns: woke ? LIVE : [] };
  // &mention 同安卓 MentionShotTest: 在线的是我, 林, 小红; 小明 5 分钟前, 张宇 昨天
  if (path.endsWith("/presence")) return MENTION ? { online: ["u1", "u2", "u_xh"], seen: { u_xm: NOW - 5 * MIN, u_zy: NOW - 24 * 60 * MIN } } : { online: ["u2", "u_xm"], seen: { u_xh: NOW - 90 * MIN } };
  if (path.endsWith("/mail/prefs")) return { images: "known", known: ["github.com", "google.com", "apple.com"], senders: { "noreply@github.com": { images: "show" }, "news.example.com": { images: "block", style: "text" } } };
  if (path.endsWith("/mail/rules")) return { rules: init?.method === "PUT" ? JSON.parse(String(init.body)).rules : MAIL_RULES };
  const sender = sendersRoute(path, init);
  if (sender !== undefined) return sender;
  if (path.endsWith("/projects")) return VIEW;
  if (path.endsWith("/files/f2/link")) return { url: SHOT_SVG, expires: Date.now() + 3600_000 };
  if (path.endsWith("/files/f5/link")) return { url: SHOT_SVG.replace(/%234a6cf7/g, "%23e0a33a"), expires: Date.now() + 3600_000 };
  const pic = /\/files\/p(\d)\/link$/.exec(path);
  if (pic) return { url: SHOT_SVG.replace(/%234a6cf7/g, ALBUM_HUES[Number(pic[1])]!), expires: Date.now() + 3600_000 };
  throw Object.assign(new Error("not mocked"), { status: 404 });
}

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/")) return real(input, init);
  if (url.includes("/cloud-agent/gateways/") && url.includes("/media")) return real(CARD_IMG);
  if (UPLOAD && init?.method === "POST" && url.endsWith("/api/v1/files")) return Response.json(mockFileCreate(JSON.parse(String(init.body))));
  try {
    return Response.json(route(new URL(url, location.href), init));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 503 });
  }
};
localStorage.setItem(STORAGE_REFRESH, "mock");

// 往上翻到中段再来几条: 右下出 "n 条新消息"; 开发模式下效果会跑两遍, 只来一次
let came = false;
function incoming(): void {
  if (came) return;
  came = true;
  document.getElementById(`m-${MESSAGES[4]!.seq}`)?.scrollIntoView({ block: "center" });
  setTimeout(() => {
    for (let i = 0; i < INCOMING; i++) link.frames.emit({ t: "ev", ev: ev(lin, `新消息 ${i + 1}`, 0) });
  }, 300);
}

// &conv=open / menu / jump (#861): 列表画好后点开串, 右键串里林那条, 或点最新一条的引用 (跳到收着的那条, 展开并亮一下)
// 开发模式下效果会跑两遍, 只点一次
let shotDone = false;
function convShot(tries = 20): void {
  if (shotDone) return;
  // 群流的第一页还没画出来就等一会儿再点
  if (!document.querySelector("[data-conv-toggle]")) return void (tries > 0 && setTimeout(() => convShot(tries - 1), 500));
  shotDone = true;
  const q = <T extends Element>(sel: string) => document.querySelector<T>(sel);
  if (CONV === "jump") return void [...document.querySelectorAll<HTMLElement>(".aioa-msg-quote button")].at(-1)?.click();
  if (CONV !== "open" && CONV !== "menu") return;
  q<HTMLElement>("[data-conv-toggle]")?.click();
  if (CONV === "menu")
    setTimeout(() => {
      const el = [...document.querySelectorAll<HTMLElement>(".aioa-msg")].find((m) => m.textContent?.includes("顺便把回复者的头像"));
      const r = el?.getBoundingClientRect();
      el?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: (r?.left ?? 0) + 200, clientY: (r?.top ?? 0) + 30 }));
    }, 400);
}

// &topicback (#1088): 地址 #topic 时换成议题内页, 去掉 #topic 回群流 (同 App 路由, 群流会话卸载再挂载), 核退出议题回到原位置
const inTopicNow = () => Q.has("topicback") && location.hash === "#topic";

export default function ChatHarness() {
  const [ready, setReady] = useState(false);
  const [inTopic, setInTopic] = useState(inTopicNow);
  useEffect(() => {
    const on = () => setInTopic(inTopicNow());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const { setMode, setAccent } = useTheme();
  // 截图默认暗色 ink (与 ?mock= 入口一致), &theme=light 看浅色
  useEffect(() => {
    setMode(Q.get("theme") === "light" ? "light" : "dark");
    setAccent("ink");
    // 同 ui/dev/harness.tsx: setMode / setAccent 每次换状态都是新函数, 放进依赖会无限重设主题
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const off = presence.attach();
    const offLive = liveTurns.attach();
    const offFeed = feed.attach();
    const offFaces = faces.attach();
    let offChats = () => undefined as void;
    let offTopics = () => undefined as void;
    void refresh()
      .then(() => {
        // 收 ev 帧 (&incoming 的新消息走真实的推送路径)
        offChats = chats.attach();
        offTopics = topics.attach();
        return chats.loadChats();
      })
      .then(() => {
        projects.receive({ t: "projects", full: VIEW });
        projects.enter(JOIN ? "j:qa" : "j:dev");
        // &react=live: 2 秒后 "林" 在 "@HX 截图发群里看看" 下贴了 👍 (推送帧)
        if (Q.get("react") === "live") {
          const m = MESSAGES[6]!;
          setTimeout(() => link.frames.emit({ t: "reaction", channel: CH, seq: m.seq, reactions: [{ emoji: "👍", users: [{ id: "u2", name: "林" }] }] }), 2000);
        }
        // 云 Agent 在听, 小明的助手被 @ 后处理中 (服务端 /ctx/working 走 typing, 120 秒后自己消失)
        link.frames.emit({ t: "presence", channel: CH, listening: [{ id: "agent:k1", name: "构建机器人" }, ...(MENTION ? [{ id: "ctx:ctx_grok", name: "Grok" }, { id: "ctx:ctx_codex", name: "Codex" }] : [])], typing: [{ id: MOCK_BOTS[0]!.id, name: MOCK_BOTS[0]!.name, until: Date.now() + 120_000, ...(GLOBAL ? { work: { state: "working" as const, live: "正在执行 pnpm typecheck" } } : {}) }, ...(GLOBAL && TOPICS ? [{ id: TOPIC_AGENT.id, name: TOPIC_AGENT.name, until: Date.now() + 120_000, work: { state: "working" as const, live: "正在读议题卡" } }] : []), ...(Q.has("turn") ? [{ id: "ctx:ctx_hark", name: "Hark", until: Date.now() + 120_000, work: { state: "working" as const, live: "正在执行 generate_image" } }] : [])] });
        mockTasks();
        setReady(true);
        if (INCOMING) setTimeout(incoming, 800);
        if (WAKE)
          setTimeout(() => {
            woke = true;
            link.frames.emit({ t: "turn", channel: CH, turns: LIVE, full: true });
          }, WAKE_MS);
        if (CONV) setTimeout(convShot, 1000);
      });
    return () => {
      off();
      offLive();
      offFeed();
      offFaces();
      offChats();
      offTopics();
    };
  }, []);
  return (
    <TooltipProvider>
    <KitImagePicker>
    <div className="flex h-dvh w-full">
      {ready && GLOBAL && (
        <SidebarProvider className="min-h-0 w-auto">
          <Sidebar collapsible="none" className="border-r">
            <SidebarFooter className="mt-auto">
              <AgentBoardItem />
            </SidebarFooter>
          </Sidebar>
        </SidebarProvider>
      )}
      <div className="flex min-w-0 flex-1 flex-col">{ready && (INFO ? <InfoPage channel={CH} page={INFO.page} /> : (TOPIC === 3 || inTopic) && TOPICS ? <TopicView channel={CH} id={TOPICS.open} /> : <Conversation channel={CH} narrow={false} pane={RAIL} onPane={() => undefined} />)}</div>
      {ready && RAIL && !INFO && <InspectorPane channel={CH} onClose={() => undefined} />}
      {ready && Q.has("palette") && (
        <Suspense fallback={null}>
          <CommandPalette open onOpenChange={() => undefined} />
        </Suspense>
      )}
      <KitToaster />
    </div>
    </KitImagePicker>
    </TooltipProvider>
  );
}
