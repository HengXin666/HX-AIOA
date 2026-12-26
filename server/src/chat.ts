import { BUNDLE_HEAD, CTX_MENTION_PREFIX, MENTION_AGENT_PREFIX, MENTION_AGENT_SOURCE_PREFIX, MENTION_ALL, BUNDLE_HEAD_TEXT, BUNDLE_TEXT_PREFIX, MAX_ID_LENGTH, type BundleInfo, type BundleRequest, type Envelope, type EventInput, type MsgRef, type SendFrame } from "@hx-aioa/protocol";
import { messageInput } from "./api-events";
import { eventText } from "./event-text";
import type { EvStore } from "./store-ev";

const EXCERPT = 200;
// 发送者看不到的消息不能被引用, 转发或合并
export type CanSee = (ev: Envelope) => boolean;

// 引用快照: 只存摘要, 原消息被清理后引用仍能显示
export function refOf(ev: Envelope): MsgRef {
  return { seq: ev.seq, id: ev.id, src: ev.source.name || ev.source.id, text: eventText(ev).slice(0, EXCERPT) };
}

/** 合并转发卡片 (#132): 撤回 / 删除 / 看不到的原消息不算; 一条都没有时返回错误文字。 */
export async function bundleOf(store: EvStore, b: BundleRequest, canSee: CanSee): Promise<BundleInfo | string> {
  const evs = (await store.bySeqs(b.seqs)).filter((ev) => !ev.deleted && canSee(ev));
  if (!evs.length) return "合并转发的消息都不存在";
  const head = evs.slice(0, BUNDLE_HEAD).map((ev) => ({ src: ev.source.name || ev.source.id, text: eventText(ev).slice(0, BUNDLE_HEAD_TEXT) }));
  return { from: b.from, count: evs.length, refs: evs.map((ev) => ev.seq), head };
}

// 转发合并转发卡片: 只带上原卡片自己能展开的原消息 (#487, 母号做的旧卡片不经子号转发带出母号看不到的群)
async function reBundle(store: EvStore, b: BundleInfo, ok: CanSee): Promise<BundleInfo | string> {
  const drop = new Set((await store.bySeqs(b.refs)).filter((ev) => !ok(ev)).map((ev) => ev.seq));
  return drop.size ? await bundleOf(store, { from: b.from, seqs: b.refs.filter((s) => !drop.has(s)) }, () => true) : b;
}

// 聊天发送: 正文, 目标群, 引用, 转发 (转发时正文取原消息全文), @ 与合并转发; cardRefs 给出一张卡片能展开哪些原消息
export async function chatInput(store: EvStore, f: SendFrame, canSee: CanSee = () => true, cardRefs: (card: Envelope) => CanSee = () => () => true): Promise<EventInput | string> {
  let text = f.body.text;
  let fwd: EventInput["fwd"];
  const orig = f.fwd ? await store.bySeq(f.fwd) : null;
  if (f.fwd) {
    if (!orig || !canSee(orig)) return "被转发的消息不存在";
    text = eventText(orig);
    fwd = { src: orig.source.name || orig.source.id, ts: orig.ts, ...(orig.channel ? { channel: orig.channel } : {}) };
  }
  const bundle = f.bundle ? await bundleOf(store, f.bundle, canSee) : undefined;
  if (typeof bundle === "string") return bundle;
  if (bundle) text = `${BUNDLE_TEXT_PREFIX} ${bundle.from}`;
  const input = messageInput({ text });
  if (typeof input === "string") return input;
  if (f.channel) {
    if (f.channel.length > MAX_ID_LENGTH) return "群名过长";
    input.channel = f.channel;
  }
  if (fwd) input.fwd = fwd;
  if (f.mentions) input.mentions = f.mentions;
  if (input.kind === "event") {
    // 转发带上原消息的附件 (同一个文件, 引用数 +1)
    if (orig?.kind === "event" && orig.data.file) input.data = { ...input.data, file: orig.data.file };
    if (bundle) input.data = { ...input.data, bundle };
    // 转发合并转发卡片 (#139): 卡片本身跟着走 (只是引用, 不复制正文), 否则对方只看到 "[聊天记录]" 一行字
    else if (orig?.kind === "event" && orig.data.bundle) {
      const again = await reBundle(store, orig.data.bundle, cardRefs(orig));
      if (typeof again === "string") return again;
      input.data = { ...input.data, bundle: again };
    }
  }
  if (f.reply) {
    const r = await store.bySeq(f.reply);
    if (r && canSee(r)) input.reply = refOf(r);
  }
  return input;
}

/** 成员发的 "agentsrc:<sourceId>" 换成 "agent:<keyId>" (#1382): keyId 不下发给成员 (#601), 只在服务端按本群 Agent 名单换; 不在本群的丢掉。 */
export function agentSourceMentions(mentions: readonly string[], agents: readonly { keyId: string; sourceId?: string }[]): string[] {
  return mentions.flatMap((m) => {
    if (!m.startsWith(MENTION_AGENT_SOURCE_PREFIX)) return [m];
    const hit = agents.find((a) => a.sourceId === m.slice(MENTION_AGENT_SOURCE_PREFIX.length));
    return hit ? [MENTION_AGENT_PREFIX + hit.keyId] : [];
  });
}

/** @ 只认本群里的人 (#661): 全体与 Agent 记号照留 (投递时各按自己的规则判), 真人 uid 不在本群就丢掉; 去重。 */
export function roomMentions(mentions: readonly string[], inRoom: (uid: string) => boolean): string[] {
  const agent = (m: string) => m === MENTION_ALL || m.startsWith(MENTION_AGENT_PREFIX) || m.startsWith(CTX_MENTION_PREFIX);
  return [...new Set(mentions.filter((m) => agent(m) || inRoom(m)))];
}
