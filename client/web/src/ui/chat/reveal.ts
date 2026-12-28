import { useEffect, type RefObject } from "react";
import { PATH_EVENTS_BY_SEQS, QUERY_ID, QUERY_SEQS, REVEAL_TEXT, revealStep, type EventsBySeqs, type RevealLocal, type RevealPlace as Place } from "@hx-aioa/protocol";
import { nav } from "../../app/router";
import { api } from "../../core/auth";
import { chats, groupOf, type Message } from "../../core/chats";
import { topics } from "../../core/topics";
import { kitToast } from "../kit";
import { goToMsg } from "./BridgeConv";

// 往前一次取多少, 连取几次, 什么时候算找不到都在协议 revealStep (#2126, 与安卓同一份样例): 一次按差值取到目标, 每次最多到服务端上限
const TOAST_ID = "aioa-reveal";
const WAIT_MS = 250;

type Found = { at: Place; seq: number };
const where = new Map<number, Found | null>();
// 只带 seq 的入口跳前记下手里的消息 id (#2230), 定位时带给服务端按 id 兜底
const hinted = new Map<number, string>();
export const hintId = (seq: number, id: string): void => void hinted.set(seq, id);

/**
 * 服务端说原消息在哪 (GET /events/seq, 已按权限过滤, 撤回删除的不回); 只问一次。
 * 带引用快照的 id (#2143): 卡落定, 回执并卡会同 id 换新 seq, 旧 seq 查不到时按 id 拿到它现在的 seq; 之后换号的服务端按旧号也给当前版。
 */
async function placeOf(seq: number, id?: string): Promise<Found | null> {
  if (where.has(seq)) return where.get(seq)!;
  const q = `${QUERY_SEQS}=${seq}${id ? `&${QUERY_ID}=${encodeURIComponent(id)}` : ""}`;
  const r = await api<EventsBySeqs>(`${PATH_EVENTS_BY_SEQS}?${q}`);
  // 只问一个号: 换过号的服务端按旧号给当前版 (seq 是新号), 没带 id 也认 (待办来源, 知识库引用, 带 seq 的地址)
  const ev = r?.events.find((e) => e.seq === seq) ?? r?.events.find((e) => !id || e.id === id);
  const ch = ev ? groupOf(ev) : null;
  const found = ev && ch ? { at: { channel: ch, ...(ev.topic !== undefined ? { topic: ev.topic } : {}) }, seq: ev.seq } : null;
  where.set(seq, found);
  return found;
}

function localOf(p: Place, seq: number): RevealLocal {
  if (p.topic !== undefined) {
    const d = topics.detail(p.topic);
    return { has: Boolean(d?.messages.some((m) => m.seq === seq)), more: d ? d.more : true, oldest: d?.messages[0]?.seq };
  }
  const t = chats.thread(p.channel);
  return { has: Boolean(t?.items.some((m) => m.seq === seq)), more: t ? !t.synced || t.more : true, oldest: t?.cursor ?? t?.items[0]?.seq, cleared: chats.meta(p.channel)?.cleared || undefined };
}

const pageOf = (p: Place, oldest: number | undefined, limit: number): Promise<void> =>
  p.topic !== undefined ? topics.open(p.channel, p.topic, oldest, limit) : chats.loadThread(p.channel, limit);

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
export async function revealMsg(here: Place, seq: number, id = hinted.get(seq)): Promise<void> {
  // 打开页面后换过新 seq 的 (#2230): 换成当前 seq 再定位
  const now = chats.seqNow(seq);
  if (now !== seq) return revealMsg(here, now, id);
  if (document.getElementById(`m-${seq}`) && goToMsg(seq)) return;
  if (localOf(here, seq).has && goToMsg(seq)) return;
  let found: Found | null;
  try {
    found = await placeOf(seq, id);
  } catch (e) {
    kitToast.error(`${REVEAL_TEXT.failed}: ${(e as Error).message}`, { id: TOAST_ID, retry: () => revealMsg(here, seq, id) });
    return;
  }
  // 换了新 seq (#2143): 按它现在的 seq 再走一遍 (本地已有就直接跳, 没加载就往前取)
  if (found && found.seq !== seq) return revealMsg(here, found.seq);
  const at = found?.at ?? null;
  for (let pages = 0; ; pages++) {
    const local = localOf(here, seq);
    const step = revealStep(here, at, local, seq, pages);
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
      kitToast(REVEAL_TEXT[step.why], { id: TOAST_ID });
      return;
    }
    if (step.kind === "limit") {
      kitToast(REVEAL_TEXT.more, { id: TOAST_ID, action: { label: REVEAL_TEXT.again, onClick: () => void revealMsg(here, seq) }, duration: 8000 });
      return;
    }
    if (pages === 0) kitToast.loading(REVEAL_TEXT.loading, { id: TOAST_ID });
    try {
      await pageOf(here, local.oldest, step.limit);
    } catch (e) {
      kitToast.error(`${REVEAL_TEXT.failed}: ${(e as Error).message}`, { id: TOAST_ID, retry: () => revealMsg(here, seq) });
      return;
    }
    // 同一页已在取 (另一处触发的翻页) 时先等它落地
    if (localOf(here, seq).oldest === local.oldest) await wait(WAIT_MS);
  }
}

/** 点去 href 定位 seq 的链接时 (#2126): 地址变了由那页的 useRevealFocus 定位, 已在这个地址 (地址不变不会再触发) 就在这里走 revealMsg */
export function revealOnSame(href: string, here: Place, seq: number): void {
  if (location.hash === href) requestAnimationFrame(() => void revealMsg(here, seq));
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
