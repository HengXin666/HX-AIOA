import { topicCardKey, topicEndKey, type ThreadEntry, type ThreadView, type Topic, type TopicEdit, type TopicPatch } from "@hx-aioa/protocol";
import { topicRefs } from "../../core/topic-refs";

// 议题 (#832) 的截图假数据, 给 ?chatmock&topic=1..4 用 (同样图 docs/design/mockups/topic.html 四帧):
// 群流里一张进行中的议题卡 (开议题时收进两条群消息, 折在卡底), 一个已结的议题 (原卡 + 结论卡); 议题里三条消息 (带 topic, 群流不显示) 与两条改卡记录
type Who = { id: string; name: string };
type Ev = (who: Who, title: string, at: number, extra?: Record<string, unknown>) => { id: string; seq: number; ts: number; [k: string]: unknown };
const MIN = 60_000;
// 接在 登录页白屏 议题里的 Agent (#844)
export const TOPIC_AGENT = { id: "ctx:ctx_topic", name: "白屏排查" };

// fresh (&topic=4): 还没开 "登录页白屏", 两条现象与闲聊都在群流里, 等 @ 时开成议题
export function topicScenario({ ev, ch, now, me, lin, xm, helper, fresh }: { ev: Ev; ch: string; now: number; me: Who; lin: Who; xm: Who; helper: Who; fresh?: boolean }) {
  const xh = { id: "user:u_xh", name: "小红" };
  const issue = "https://github.com/HengXin666/HX-AIOA/issues/831";
  // 已结的议题: 结论消息作为新消息顶一次, 卡结单时原地重发换到结论之后的 seq (#904); 群流只画卡这一张 (#1086)
  const doneCard = ev(xm, "议题: 构建变慢", 2.9);
  const done: Topic = {
    id: doneCard.seq, room: ch, title: "构建变慢一分钟", status: "done",
    card: { goal: "找出构建变慢的原因", now: "缓存键改按 lockfile 算", conclusion: "缓存键带了时间戳, 改按 lockfile 算后回到 2 分钟", refs: [] },
    links: [], by: "u2", at: now - 50 * MIN, last: now - 0.6 * MIN, count: 4, collected: [],
    people: [{ id: "user:u2", name: "林" }, { id: helper.id, name: helper.name, agent: true }],
  };
  Object.assign(doneCard, { dedupeKey: topicCardKey(done.id), data: { title: "议题: 构建变慢一分钟", severity: "info", topic: done } });
  const r1 = ev(xh, "登录页又白屏了, 刷新两次才好", 2.8);
  const r2 = ev(xh, "", 2.7, { data: { title: "上周的白屏截图", severity: "info", file: { id: "f2", name: "白屏-1440.png", size: 312_480, mime: "image/png" } } });
  const chit = ev(lin, "晚上吃什么, 楼下那家还开着吗", 2.6);
  const card = ev(xm, "议题: 登录页白屏", 2.5);
  const open: Topic = {
    id: card.seq, room: ch, title: "登录页白屏", status: "open",
    card: {
      goal: "找到登录页白屏的原因并修掉, 刷新不再需要",
      now: "原因已定位: Service Worker 缓存了旧 index.html, 新版资源 404。修复由小明的助手进行中",
      story: "小红两次反馈刷新才好; 上周也出现过, 当时以为是网络。",
      refs: [r1.seq, r2.seq],
    },
    links: [{ kind: "issue", url: issue, title: "登录页白屏" }],
    by: "u_xm", at: now - 2.5 * MIN, last: now - 0.4 * MIN, count: 5, collected: [r1.seq, r2.seq],
    people: [{ id: "user:u_xm", name: "小明" }, { id: "user:u_xh", name: "小红" }, { id: helper.id, name: helper.name, agent: true }, { id: "user:u1", name: "HX" }, { ...TOPIC_AGENT, agent: true }],
  };
  // 线上的卡 (#864): &sys 卡由系统 "议题" 发 (快照带服务端算的参与者); &nopeople 再去掉快照里的参与者 (#864 之前的服务端)
  const q = new URLSearchParams(location.search);
  const sys = q.has("sys") || q.has("nopeople");
  // &tree (#2543): 议题挂了看板四行子项与一个待评审的关卡, 展开议题卡看 关卡 / 子项 两行
  if (q.has("tree")) localStorage.setItem("aioa.topic.pin.open", "1");
  if (q.has("tree"))
    Object.assign(open, {
      gate: { kind: "review", state: "pending" },
      children: [
        { id: "repro", title: "复现白屏", state: "done", who: "小红" },
        { id: "fix", title: "SW 缓存改按构建号", state: "doing", who: helper.name, issue: 831, after: ["repro"] },
        { id: "test", title: "回归登录页", state: "open", after: ["fix"] },
        { id: "doc", title: "写进发版清单", state: "hold" },
      ],
    } satisfies Pick<Topic, "gate" | "children">);
  Object.assign(card, { dedupeKey: topicCardKey(open.id), data: { title: "议题: 登录页白屏", severity: "info", topic: q.has("nopeople") ? { ...open, people: undefined } : open }, ...(sys ? { source: { id: "system:topic", name: "议题" } } : {}) });
  // 议题里的消息: 带 topic, 群流不显示
  const inside = [
    ev(xm, `派活给 @${helper.name} 查清为什么登录页白屏; 输入: 引用里两条; 算完: 给出原因和修复 PR`, 2.4, { topic: open.id, mentions: [helper.id] }),
    ev(helper, "原因: Service Worker 缓存了旧 index.html, 新版资源 404。已更新议题卡, 接着提修复 PR。", 1.2, { topic: open.id }),
    ev(me, "修的时候顺手把 SW 的版本号改成跟构建号走", 0.4, { topic: open.id }),
  ];
  // &ins (#29821): 助手那条是回合卡, 我那句补充插进了卡 (note.ins 指向它): 议题页只在卡里画一次, 原位不留
  if (q.has("ins")) {
    const [, reply, sup] = inside as [unknown, { ts: number; data: Record<string, unknown> }, { seq: number; ts: number; title?: string }];
    const text = "修的时候顺手把 SW 的版本号改成跟构建号走";
    const card = {
      state: "going",
      face: { title: "查登录页白屏的原因并提修复 PR", state: { label: "工作中", tone: "primary" }, series: 1, at: reply.ts, upd: now - 0.2 * MIN, live: "正在执行 git push", liveAt: now - 0.1 * MIN, facts: [{ label: "文字", value: "1 段" }] },
      parts: [
        { type: "markdown", text: "原因: Service Worker 缓存了旧 index.html, 新版资源 404。已更新议题卡, 接着提修复 PR。", at: reply.ts },
        { type: "note", tone: "info", text, ins: sup.seq, by: "HX", uid: "u1", at: sup.ts },
      ],
    };
    Object.assign(reply, { source: { ...helper, mode: "bridge" }, data: { ...reply.data, card } });
    Object.assign(sup, { mentions: [helper.id] });
  }
  const after = ev(lin, "收到, 我晚点看", 0.8);
  const end = ev(lin, "结论: 构建变慢一分钟", 0.6, { dedupeKey: topicEndKey(done.id), data: { title: "结论: 构建变慢一分钟", severity: "info", topic: done } });
  Object.assign(doneCard, { seq: ev(xm, "", 0.6).seq, ts: end.ts });
  const topics = new Map((fresh ? [done] : [open, done]).map((t) => [t.id, t]));
  let edits: TopicEdit[] = [
    { id: 1, topic: open.id, by: "u_xm", name: "小明", at: now - 2.3 * MIN, field: "goal", before: "查登录页白屏", after: open.card.goal },
    { id: 2, topic: open.id, by: helper.id, name: helper.name, at: now - 1.2 * MIN, field: "now", before: null, after: open.card.now ?? null },
  ];
  // &accept (#2548): 评审线程 t7 (小明的助手 → Hark) 通过, 评审包没列验收, 议题卡上没过的三条标通过并记 谁 / 何时 / 来自 t7 的 #3; 两端截图同一组 (安卓 TopicAcceptShotTest)
  const accept = q.has("accept") && !fresh;
  const packet = { goal: "评审登录页白屏的修复", acceptance: [], done_so_far: "SW 版本号跟构建号走, PR 已提", decisions: [], open_questions: [], artifacts: [], constraints: [], grants: [] };
  const review: ThreadView = { id: "t7", topic: open.id, mode: "review", from: helper.id, to: "ctx:ctx_hark", state: "accepted", seq: 3, round: 1, hop: 1, packet, at: now - 6 * MIN, last: now - 3 * MIN, fromName: helper.name, toName: "Hark" };
  const reviewLog: ThreadEntry[] = [
    { kind: "request", packet, thread: "t7", seq: 1, from: helper.id, at: now - 6 * MIN },
    { kind: "ack", restate: "我来评审, 验收按议题卡上还没过的几条", thread: "t7", seq: 2, from: "ctx:ctx_hark", at: now - 5 * MIN },
    { kind: "accept", re: 1, thread: "t7", seq: 3, from: "ctx:ctx_hark", at: now - 3 * MIN },
  ];
  if (accept) {
    const via = { thread: "t7", seq: 3, name: "Hark" };
    open.acceptance = [
      { id: "a1", text: "给出根因与复现步骤", passes: "yes", by: "ctx:ctx_hark", at: now - 3 * MIN, via },
      { id: "a2", text: "附一条能跑的命令与退出码", passes: "yes", by: "ctx:ctx_hark", at: now - 3 * MIN, via },
      { id: "a3", text: "两端截图", passes: "yes", by: "HX", at: now - 40 * MIN },
      { id: "a4", text: "单测覆盖", passes: "yes", by: "ctx:ctx_hark", at: now - 3 * MIN, via },
    ];
  }
  const saved = (t: Topic) => (topics.set(t.id, t), { topic: t, edits });
  const base = `/chats/${ch}/`;
  function route(path: string, init?: RequestInit): unknown {
    const i = path.indexOf(base);
    if (i < 0) return undefined;
    const rest = path.slice(i + base.length);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    // 默认起点是最近一个 5 分钟空档后的第一条; 截图里演示用户去掉了一条闲聊
    if (rest === "topic-anchor") return { anchor: r1.seq, seqs: [r1.seq, r2.seq, after.seq] };
    if (accept && rest === `topics/${open.id}/threads`) return { threads: [review], escalations: [] };
    if (accept && rest === "threads/t7") return { thread: review, entries: reviewLog };
    if (rest === "topics") {
      if (init?.method === "POST") {
        const t: Topic = { id: 900, room: ch, title: String(body.title), status: "open", card: { goal: String(body.goal ?? body.title), refs: [] }, links: (body.links as Topic["links"]) ?? [], by: "u1", at: Date.now(), last: Date.now(), count: 0, collected: (body.seqs as number[]) ?? [] };
        return saved(t);
      }
      return { topics: [...topics.values()].sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || b.last - a.last), hidden: 0 };
    }
    const m = /^topics\/(\d+)(\/close|\/edits(?:\/(\d+)\/revert)?)?$/.exec(rest);
    const t = m && topics.get(Number(m[1]));
    if (!m || !t) return undefined;
    if (m[2] === "/close") return saved({ ...t, status: "done", card: { ...t.card, conclusion: String(body.conclusion) } });
    if (m[3]) {
      const e = edits.find((x) => x.id === Number(m[3]))!;
      const back: TopicEdit = { ...e, id: edits.length + 1, by: "u1", name: "HX", at: Date.now(), before: e.after, after: e.before, reverted: e.id };
      edits = [...edits, back];
      return saved({ ...t, card: { ...t.card, [e.field]: e.before ?? undefined } });
    }
    if (m[2] === "/edits") return { edits };
    if (init?.method === "PATCH") {
      const p = body as TopicPatch;
      return saved({ ...t, ...(p.title ? { title: p.title } : {}), card: { ...t.card, ...Object.fromEntries(Object.entries(p).filter(([k]) => k !== "title" && k !== "links").map(([k, v]) => [k, v ?? undefined])) } });
    }
    return { topic: t, messages: t.id === open.id ? inside : [], head: end.seq };
  }
  // 改卡后刷新 (#1622): &topicedit=before 改前服务端删插换新 seq, 卡跳到群流最底下; &topicedit=after 卡留原位, 内容读时叠上改后的
  const mode = q.get("topicedit");
  if (mode && !fresh) {
    const t2: Topic = { ...open, title: "登录页白屏: SW 缓存旧 index.html" };
    const data = { title: `议题: ${t2.title}`, severity: "info", topic: t2 };
    topics.set(t2.id, t2);
    if (mode === "before") {
      const moved = Object.assign(ev(xm, "", 0.1), { dedupeKey: topicCardKey(open.id), data, ...(sys ? { source: card.source } : {}) });
      return { messages: [doneCard, r1, r2, chit, ...inside, after, end, moved], route, open: open.id, issue };
    }
    Object.assign(card, { data });
  }
  return { messages: fresh ? [doneCard, r1, r2, chit, after, end] : [doneCard, r1, r2, chit, card, ...inside, after, end], route, open: open.id, issue };
}

// 议题很多的群 (#16995): &flood=<页数> 最后再来这么多页消息, 每 10 条只有 1 条在群流 (其余发进议题), 看往上翻能一路翻到更早的
export function topicFlood(pages: number, ev: Ev, who: Who[]) {
  const n = pages * 50;
  return Array.from({ length: n }, (_, i) => (i % 10 ? ev(who[i % who.length]!, "议题里的讨论", 0.3 * (1 - i / n), { topic: 1 }) : ev(who[(i / 10) % who.length]!, `往前第 ${n / 10 - i / 10} 条群消息`, 0.3 * (1 - i / n))));
}

// &topicref: 正文里 议题#号 (#1782; #1838 用效果图同一批真实标题): 新增 / 改进 / 修复 / 调研 / 未分类 / 放弃, 看不到的号原样文字, 代码里与下级编号不认; 我那条在自己的气泡里
// &topicref=list (#2063, 议题 #28147): 等主人定清单改前 (光秃 #号 / 只写名称, 原样文字) 与改后 (名称 议题#N + 同行链接, 议题胶囊 + 外链胶囊)
export function topicRefScenario({ ev, ch, me, lin, helper, list }: { ev: Ev; ch: string; me: Who; lin: Who; helper: Who; list?: boolean }) {
  topicRefs.prime(
    [
      { id: 25914, room: ch, title: "议题引用胶囊优化·悬浮看标题状态·分类Tag自定义·不悬浮加载", status: "open" },
      { id: 24890, room: ch, title: "feat(topic): 议题引用聊天里可点击跳转+状态图标, 输入格式防冲突先出图例", status: "done" },
      { id: 23241, room: ch, title: "perf(ctx): 命令行等回复移到 VPS 读副本等, 不再每次连断主 DO", status: "open" },
      { id: 25102, room: ch, title: "fix(web): 群聊与云 Agent 消息单个换行被吞, 长消息挤成一段", status: "done" },
      { id: 25407, room: ch, title: "约束规章共享沉淀: 群绑定活规章 skill, 更新必重载, 版本回执 (调研+图例, 待点头实现)", status: "open" },
      { id: 25311, room: ch, title: "连不上工作区: 取消重开不再被议题/待命状态拦, 存量没带工作区的旧接入自动补接并标出", status: "done", tag: "体验" },
      { id: 25702, room: "g2", title: "hxoad 推送移出主 Hub: 推送效果都落在主 Hub, 方案待定", status: "dropped" },
    ],
    [99999],
  );
  if (list) {
    topicRefs.prime([{ id: 25784, room: ch, title: "更新页·查看更新动态设计图 (待点头)", status: "open" }, { id: 8710, room: ch, title: "bgm OAuth 注册", status: "open" }], []);
    return [
      ev(helper, "改前 · 等Heng_Xin不占人: 更新页设计图 #25784、bgm OAuth #8710、外链胶囊验收 https://github.com/HengXin666/HX-AIOA/pull/1992 、插件共享P4/P5", 2),
      ev(helper, "改后 · 等 Heng_Xin 定:\n- 更新页设计图 议题#25784 https://github.com/HengXin666/HX-AIOA/issues/2046\n- bgm OAuth 注册 议题#8710\n- 外链胶囊验收 议题#25914 https://github.com/HengXin666/HX-AIOA/pull/1992", 1),
    ];
  }
  return [
    ev(lin, "这个跟 议题#24890 是一回事, 先看完 议题#25914 的图再说", 3),
    ev(lin, "后端那边 议题#23241 还没合, 议题#25702 已经放弃了; 换行问题 议题#25102 修好了", 2.5),
    ev(helper, "不认的: #24924 是消息号, `议题#24890` 在代码里, 议题#24890.3 是下级编号, 议题#99999 你看不到; 议题#25311 已结", 1.5),
    ev(me, "收到, 我先接 议题#25407, 再看 议题#25914", 0.5),
  ];
}

// 外部链接胶囊的假数据 (#1852) 也从这里给群聊假数据入口
export { extLinkScenario } from "./extlink-mock";
