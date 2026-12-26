import TURN_FX from "../../../../../protocol/fixtures/msg-card/turns.json";

// 回合卡 (#687) 的截图假数据, 给 ?chatmock&turn 用: 群里 @ 桥接的 Hark 后转回的三张回合卡 (工作中, 已完成, 出错), 样例 protocol/fixtures/msg-card/turns.json;
//   &turn&live (#22166) 工作中那张在消息里只有首段 (首段插的那一行), 之后的段由 GET .../turns 补回原地盖上 (插件后端的进行中卡, 刷新与休眠后应看到同一张);
//   &chat 首段之后林插一句 (卡停在它前面), &wake[=毫秒] 打开时还没拉回, 过一会 (默认 1.5 秒) 连上补的 turn 帧到 (DO 醒来); &ins 工作中那张第一段后插一条主人的补充 (#805)
type Who = { id: string; name: string };
type Ev = (who: Who, title: string, at: number, extra?: Record<string, unknown>) => { id: string; seq: number; ts: number; [k: string]: unknown };
type Live = { key: string; ev: Record<string, unknown> };
const MIN = 60_000;
const TURN_STRETCH = 6;
const TURN_STAMPS = new Set(["at", "upd", "liveAt"]);
const TURN_AGO: [string, number][] = [["done", 40], ["error", 20], ["going", 8.5]];

export function turnScenario({ q, ev, now, lin }: { q: URLSearchParams; ev: Ev; now: number; lin: Who }) {
  const messages: ReturnType<Ev>[] = [];
  const live: Live[] = [];
  if (q.has("turn")) {
    // 来源带服务端盖上的种类, 身份标写 "云 Agent"
    const hark = { id: "ctx:ctx_hark", name: "Hark", type: "ctx", kind: "cloud-user" };
    // 样例的时间是一次真实回合 (秒级), 截图前搬到 "现在" 附近并拉开 TURN_STRETCH 倍, 让消息头, 卡里每段, 抽屉同一个钟 (同安卓 MsgCardShotTest turnAt):
    // 卡开张 = 消息时间, 已完成 40 分钟前, 出错 20 分钟前, 工作中 8.5 分钟前 (它的动态落在 "刚刚", 每段是 "N 分钟前")
    const fx = TURN_FX as { name: string; quote: string; card: { face: { title: string; at: number } } }[];
    for (const [name, ago] of TURN_AGO) {
      const x = fx.find((f) => f.name === name)!;
      const open = now - ago * MIN;
      const card = JSON.parse(JSON.stringify(x.card), (k, v) => (TURN_STAMPS.has(k) && typeof v === "number" ? open + (v - x.card.face.at) * TURN_STRETCH : v));
      if (name === "going" && q.has("ins")) card.parts.splice(1, 0, { type: "note", tone: "info", text: "顺便把飞牛那张换成深色模式的截图", ins: 99, by: "HX", at: open + 2 * MIN });
      const reply = { seq: 0, id: `e-turn-${x.name}`, src: "HX", text: `@Hark ${x.quote}` };
      if (name !== "going" || !q.has("live")) messages.push(ev(hark, x.card.face.title, ago, { data: { title: x.card.face.title, severity: "info", card }, reply }));
      else {
        // &live (#22166 主人定 "首段插 1 行把位置定住"): 群流里是首段那一刻插进 ev 的那一行 (只有第一段), 之后的段与动态在插件后端, 由 GET .../turns (或连上时的 turn 帧) 补回, 原地盖在这一行上
        const k = `bridge:${x.name}`;
        const first = { ...card, parts: card.parts.slice(0, 1), face: { ...card.face, live: undefined } };
        const row = ev(hark, x.card.face.title, ago, { data: { title: x.card.face.title, severity: "info", card: first }, reply, dedupeKey: k });
        messages.push(row);
        live.push({ key: `${hark.id}|${k}`, ev: { ...row, data: { title: x.card.face.title, severity: "info", card } } });
      }
    }
    // &chat: 回合进行中 (首段之后) 林插了一句, 看回合卡的位置 (core 与插件都停在首段那一刻, 插话在它后面)
    if (q.has("chat")) messages.push(ev(lin, "我先插一句: 截图要深色的", 5));
  }
  const wakeMs = Number(q.get("wake")) || 1500;
  let woke = !q.has("wake");
  const record = turnRecord(now);
  return {
    messages,
    /** 假接口里回合的两条: 执行记录 (.../turns/...) 与进行中的卡 (.../turns, 醒来前是空); 别的路径回 undefined。 */
    route: (path: string) => (path.includes("/turns/") ? record : path.endsWith("/turns") ? { turns: woke ? live : [] } : undefined),
    /** &wake: 过 wakeMs 后服务端连上补的整份 turn 帧到。 */
    wake: (emit: (turns: Live[]) => void) => {
      if (!q.has("wake")) return;
      setTimeout(() => {
        woke = true;
        emit(live);
      }, wakeMs);
    },
  };
}

// &turn 的执行记录 (#712): 网关里这个对话, 接入人私下说的在前 (抽屉只看这一回合, 它们不显示), 最后一条还在跑
const REC_MEDIA = "/api/v1/cloud-agent/gateways/gw1/media?accountId=acc_h&ref=harkatt%3A%2F%2F";
const turnRecord = (now: number) => ({
  agent: "Hark",
  owner: "HX",
  items: [
    { id: "r0", role: "user", text: "先帮我把 NAS 调研的大纲列一下", at: now - 40 * MIN },
    { id: "r1", role: "assistant", text: "大纲: 1. 首页布局 2. 应用管理 3. 存储视图", at: now - 39 * MIN, media: [{ kind: "image", name: "outline.png", url: `${REC_MEDIA}outline` }] },
    // 与工作中那张卡同一个钟: @ 在卡开张前半分钟, 首段 6.5 分钟前, 动态 30 秒前
    { id: "r2", role: "user", text: "HX 在群「AIOA 开发群」说: 调研群晖 DSM, 飞牛 fnOS, Unraid 三家 NAS 的首页布局", at: now - 9 * MIN, mine: true },
    { id: "r3", role: "assistant", text: "收到, 开始做。", at: now - 6.5 * MIN, mine: true, steps: [{ name: "web_search", status: "done", summary: "群晖 DSM 7 桌面 · 8 条结果" }] },
    // 记录里的图 (生成的截图) 与附件: 卡上已存成群文件的认名字用群文件, 其余走网关代理地址
    { id: "r3b", role: "assistant", text: "先放两张桌面截图, 草稿附上。", at: now - 3 * MIN, mine: true, media: [{ kind: "image", name: "nas3-dsm.jpg", url: `${REC_MEDIA}dsm` }, { kind: "image", name: "nas3-fnos.jpg", url: `${REC_MEDIA}fnos` }, { kind: "file", name: "NAS 首页调研草稿.md", url: `${REC_MEDIA}draft`, mime: "text/markdown", size: 5120 }] },
    { id: "r4", role: "assistant", text: "", at: now - 0.5 * MIN, mine: true, steps: [{ name: "generate_image", status: "running" }], live: "正在执行 generate_image" },
  ],
});
