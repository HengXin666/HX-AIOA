import TURN_FX from "../../../../../protocol/fixtures/msg-card/turns.json";
import { runScenario } from "./run-mock";

// 回合卡 (#687) 的截图假数据, 给 ?chatmock&turn 用: 群里 @ 桥接的 Hark 后转回的三张回合卡 (工作中, 已完成, 出错), 样例 protocol/fixtures/msg-card/turns.json;
//   &turn&live (#22166) 工作中那张在消息里只有首段 (首段插的那一行), 之后的段由 GET .../turns 补回原地盖上 (插件后端的进行中卡, 刷新与休眠后应看到同一张);
//   &chat 首段之后林插一句 (卡停在它前面), &wake[=毫秒] 打开时还没拉回, 过一会 (默认 1.5 秒) 连上补的 turn 帧到 (DO 醒来); &ins 工作中那张第一段后插一条主人的补充 (#805);
//   &ins=moved (#29821) 那条补充也是群流里的一条我的消息 (卡 ins 指向它): 只在卡里画, 原位不留, 气泡带头像; &near 工作中那张 2.8 分钟前开张, 配 &chat (林那句挪到 2 分钟前) 看卡移到近处的虚线
//   &mine (#2120 一) 卡上盖的是我接入的 Grok 那段 (配 &mention 出 Grok), 看对话 嵌那段并定位到这一回合送进的那句, 网关里的消息是 turnConvMsgs
//   &ask (#28146) 每张卡前是我 @Hark 的那条 (卡引用它): 只 @ 一个收进卡顶; &ask=multi 那条 @Hark @Grok, 留气泡
type Who = { id: string; name: string };
type Ev = (who: Who, title: string, at: number, extra?: Record<string, unknown>) => { id: string; seq: number; ts: number; [k: string]: unknown };
type Live = { key: string; ev: Record<string, unknown> };
const MIN = 60_000;
const TURN_STRETCH = 6;
const TURN_STAMPS = new Set(["at", "upd", "liveAt"]);
const TURN_AGO: [string, number][] = [["done", 40], ["error", 20], ["going", 8.5]];
const NEAR_AGO = 2.8;
const NEAR_CHAT_AGO = 2;

const MINE_CONV = { grant: "ctx_grok", gateway: "abcd1234", accountId: "acc_g", projectId: "p_g" };

/** &mine: 假网关里这段对话, 每张卡开张前 1.5 分钟是群里转进来的那句, 之后几段回复; 卡越早排越前, 打开最早那张要往上翻很远 */
export function turnConvMsgs(now: number) {
  const fx = TURN_FX as { name: string; quote: string }[];
  return TURN_AGO.flatMap(([name, ago], n) => {
    const t = now - ago * MIN;
    const quote = `第 ${n + 1} 件, ${fx.find((f) => f.name === name)!.quote}`;
    const say = (i: number, text: string) => ({ id: `${name}-${i}`, role: "assistant", text, blocks: [], createdAt: t + i * MIN });
    return [
      { id: `${name}-q`, role: "user", text: `HX 在群「AIOA 开发群」说: @Hark ${quote}`, blocks: [], createdAt: t - 1.5 * MIN },
      ...[0, 1, 2, 3].map((i) => say(i, `${["收到, 开始做", "先读相关代码与契约", "改完跑自测", "做完了, 结论和链接发回群"][i]}: ${quote}`)),
    ];
  });
}

export function turnScenario({ q, ev, now, lin, me }: { q: URLSearchParams; ev: Ev; now: number; lin: Who; me?: Who }) {
  const messages: ReturnType<Ev>[] = [];
  const live: Live[] = [];
  if (q.has("turn")) {
    // 来源带服务端盖上的种类, 身份标写 "云 Agent"
    const hark = { id: "ctx:ctx_hark", name: "Hark", type: "ctx", kind: "cloud-user" };
    // 样例的时间是一次真实回合 (秒级), 截图前搬到 "现在" 附近并拉开 TURN_STRETCH 倍, 让消息头, 卡里每段, 抽屉同一个钟 (同安卓 MsgCardShotTest turnAt):
    // 卡开张 = 消息时间, 已完成 40 分钟前, 出错 20 分钟前, 工作中 8.5 分钟前 (它的动态落在 "刚刚", 每段是 "N 分钟前")
    const fx = TURN_FX as { name: string; quote: string; card: { face: { title: string; at: number } } }[];
    for (const [name, base] of TURN_AGO) {
      const ago = name === "going" && q.has("near") ? NEAR_AGO : base;
      const x = fx.find((f) => f.name === name)!;
      const open = now - ago * MIN;
      const card = JSON.parse(JSON.stringify(x.card), (k, v) => (TURN_STAMPS.has(k) && typeof v === "number" ? open + (v - x.card.face.at) * TURN_STRETCH : v));
      // 服务端盖的会话 (#2120 一): 卡尾首行右端出 看对话
      card.face.conv = q.has("mine") ? MINE_CONV : { grant: "ctx_hark", gateway: "gw", accountId: "acc", projectId: "p1" };
      if (name === "going" && q.has("ins")) {
        const text = "顺便把飞牛那张换成深色模式的截图";
        const sup = q.get("ins") === "moved" && me ? ev(me, text, ago * 0.8, { mentions: [hark.id] }) : null;
        if (sup) messages.push(sup);
        card.parts.splice(1, 0, { type: "note", tone: "info", text, ins: sup?.seq ?? 99, by: "HX", ...(sup && me ? { uid: me.id.replace(/^user:/, "") } : {}), at: open + 2 * MIN });
      }
      const multi = q.get("ask") === "multi";
      const said = `${multi ? "@Hark @Grok" : "@Hark"} ${x.quote}`;
      const ask = q.has("ask") && me ? ev(me, said, ago + 0.5, { mentions: multi ? [hark.id, "ctx:ctx_grok"] : [hark.id] }) : null;
      if (ask) messages.push(ask);
      const reply = { seq: ask?.seq ?? 0, id: ask?.id ?? `e-turn-${x.name}`, src: "HX", text: said };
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
    if (q.has("chat")) messages.push(ev(lin, "我先插一句: 截图要深色的", q.has("near") ? NEAR_CHAT_AGO : 5));
  }
  // &run=<场景> 回合块与讨论块 (run-mock.ts)
  messages.push(...runScenario({ q, ev, now, lin, ...(me ? { me } : {}) }));
  const wakeMs = Number(q.get("wake")) || 1500;
  let woke = !q.has("wake");
  return {
    messages,
    /** 假接口里进行中的卡 (.../turns, 醒来前是空); 别的路径回 undefined。 */
    route: (path: string) => (path.endsWith("/turns") ? { turns: woke ? live : [] } : undefined),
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

