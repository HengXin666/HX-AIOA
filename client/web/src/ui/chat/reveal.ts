import { useEffect, type RefObject } from "react";
import { PATH_EVENTS_BY_SEQS, QUERY_SEQS, type EventsBySeqs } from "@hx-aioa/protocol";
import { nav } from "../../app/router";
import { api } from "../../core/auth";
import { chats, groupOf, type Message } from "../../core/chats";
import { topics } from "../../core/topics";
import { kitToast } from "../kit";
import { goToMsg } from "./BridgeConv";
import { REVEAL_TEXT, revealStep, type Local, type Place } from "./reveal-model";

// 往前一次取多少条, 连取几次 (#2118): 不在本地的引用一般就在前几十条, 一次 100 条 (服务端默认页大小) 少来回; 10 次 (约 1000 条群流) 还没到就停下给 "继续加载"
const JUMP_PAGE = 100;
const JUMP_MAX = 10;
const TOAST_ID = "aioa-reveal";
const WAIT_MS = 250;

const where = new Map<number, Place | null>();

/** 服务端说原消息在哪 (GET /events/seq, 已按权限过滤, 撤回删除的不回); 只问一次 */
async function placeOf(seq: number): Promise<Place | null> {
  if (where.has(seq)) return where.get(seq)!;
  const r = await api<EventsBySeqs>(`${PATH_EVENTS_BY_SEQS}?${QUERY_SEQS}=${seq}`);
  const ev = r?.events.find((e) => e.seq === seq);
  const ch = ev ? groupOf(ev) : null;
  const at = ev && ch ? { channel: ch, ...(ev.topic !== undefined ? { topic: ev.topic } : {}) } : null;
  where.set(seq, at);
  return at;
}

function localOf(p: Place, seq: number): Local & { oldest: number | undefined } {
  if (p.topic !== undefined) {
    const d = topics.detail(p.topic);
    return { has: Boolean(d?.messages.some((m) => m.seq === seq)), more: d ? d.more : true, oldest: d?.messages[0]?.seq };
  }
  const t = chats.thread(p.channel);
  return { has: Boolean(t?.items.some((m) => m.seq === seq)), more: t ? !t.synced || t.more : true, oldest: t?.cursor ?? t?.items[0]?.seq };
}

const pageOf = (p: Place, oldest: number | undefined): Promise<void> =>
  p.topic !== undefined ? topics.open(p.channel, p.topic, oldest, JUMP_PAGE) : chats.loadThread(p.channel, JUMP_PAGE);

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 画完再找: 列表重排后 DOM 才有那条 */
async function flashSoon(seq: number): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    await frame();
    if (document.getElementById(`m-${seq}`)) return goToMsg(seq);
  }
  return goToMsg(seq);
}

/**
 * 切点 ui.chat.message.reveal 的 core (#2118): 跳到 seq 那条并高亮。在 DOM 里 (含收在桥接线程, 回合卡顶) 直接跳;
 * 否则问服务端它在哪: 别的群 / 议题里换过去 (那边打开后再走一次这里); 在这里就往前取页直到它到本地; 取不到给明确原因, 网络失败带重试, 翻页上限带继续加载。
 */
export async function revealMsg(here: Place, seq: number): Promise<void> {
  if (document.getElementById(`m-${seq}`) && goToMsg(seq)) return;
  if (localOf(here, seq).has && goToMsg(seq)) return;
  let at: Place | null;
  try {
    at = await placeOf(seq);
  } catch (e) {
    kitToast.error(`${REVEAL_TEXT.failed}: ${(e as Error).message}`, { id: TOAST_ID, retry: () => revealMsg(here, seq) });
    return;
  }
  for (let pages = 0; ; pages++) {
    const local = localOf(here, seq);
    const step = revealStep(here, at, local, pages, JUMP_MAX);
    if (step.kind === "go") {
      kitToast.dismiss(TOAST_ID);
      const to = step.to;
      return to.topic !== undefined ? nav("chat", to.channel, "topic", String(to.topic), String(seq)) : nav("chat", to.channel, String(seq));
    }
    if (step.kind === "flash") {
      kitToast.dismiss(TOAST_ID);
      if (!(await flashSoon(seq))) kitToast(REVEAL_TEXT.folded, { id: TOAST_ID });
      return;
    }
    if (step.kind === "gone") {
      kitToast(REVEAL_TEXT.gone, { id: TOAST_ID });
      return;
    }
    if (step.kind === "limit") {
      kitToast(REVEAL_TEXT.more, { id: TOAST_ID, action: { label: REVEAL_TEXT.again, onClick: () => void revealMsg(here, seq) }, duration: 8000 });
      return;
    }
    if (pages === 0) kitToast.loading(REVEAL_TEXT.loading, { id: TOAST_ID });
    try {
      await pageOf(here, local.oldest);
    } catch (e) {
      kitToast.error(`${REVEAL_TEXT.failed}: ${(e as Error).message}`, { id: TOAST_ID, retry: () => revealMsg(here, seq) });
      return;
    }
    // 同一页已在取 (另一处触发的翻页) 时先等它落地
    if (localOf(here, seq).oldest === local.oldest) await wait(WAIT_MS);
  }
}

/** 消息所在的地方: 议题里的消息是那个议题, 其余是它的群流 */
export const placeOfMsg = (m: Message): Place => ({ channel: groupOf(m) ?? "", ...(m.topic !== undefined ? { topic: m.topic } : {}) });


/** 打开带 seq 的地址时定位 (#2118): ready 前缓存里有就先滚过去, ready 后走 revealMsg; 不让列表贴底抢走位置 */
export function useRevealFocus(here: Place, focus: number | undefined, ready: boolean, stick: RefObject<boolean>): void {
  const { channel, topic } = here;
  useEffect(() => {
    if (!focus) return;
    stick.current = false;
    requestAnimationFrame(() => (ready ? void revealMsg({ channel, ...(topic !== undefined ? { topic } : {}) }, focus) : topic === undefined && goToMsg(focus)));
  }, [focus, ready, channel, topic, stick]);
}
