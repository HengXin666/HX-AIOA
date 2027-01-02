import { retryCid, type Envelope, type FileRef, type SendFrame } from "@hx-aioa/protocol";
import { FILE_TEXT_PREFIX, MEMO_GROUP, SEND_TIMEOUT_MS } from "./constants";

type Msg = Exclude<Envelope, { kind: "metric" }>;
// 附件: 传了多少字节; 传完才发消息
export type Upload = { file: File; done: number };
// 还没确认的发送: 连不上或超时没回 sent 就标失败, 用户点重试再发一次, 沿用原 cid (协议 retryCid, 服务端去重, 不会多出一条);
// 附件传完拿到的文件 id 记在 file, 之后失败只重发不重传; 没传完的重试重新上传
export type Pending = { cid: string; channel: string; text: string; reply?: Msg; mentions?: string[]; topic?: number; at: number; failed: boolean; error?: string; upload?: Upload; file?: string };
// 附件消息可带的: 引用, 正文 (不给就是 "[文件] 名字"), @ 与议题
export type FileExtra = { reply?: Msg; text?: string; mentions?: string[]; topic?: number };
export type PendingPhase = { s: "uploading"; ratio: number } | { s: "sending" } | { s: "failed"; error?: string };
export type OutboxDeps = {
  // 交给连接发送, 返回 cid (给了 cid 就用它); 连不上返回 null
  send: (frame: Omit<SendFrame, "t" | "cid">, cid?: string) => string | null;
  upload: (file: File, channel: string | undefined, progress: (done: number) => void, signal: AbortSignal) => Promise<FileRef>;
};
const SETTLE_MS = 1_500;
// 进度每涨 2% 才刷新界面 (同安卓 PROGRESS_STEP)
const PROGRESS_STEP = 0.02;

export function phaseOf(p: Pending): PendingPhase {
  if (p.failed) return { s: "failed", error: p.error };
  if (p.upload && p.upload.done < p.upload.file.size) return { s: "uploading", ratio: p.upload.done / p.upload.file.size };
  return { s: "sending" };
}

const channelOf = (channel: string) => (channel === MEMO_GROUP ? undefined : channel);
let local = 0;

export class Outbox {
  private items: Pending[] = [];
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private uploads = new Map<string, AbortController>();

  constructor(
    private readonly changed: () => void,
    private readonly deps: OutboxDeps,
  ) {}

  /** 还有没发完或失败待重试的 (只在内存, 重载会丢), 自动更新等它清空 (#760)。 */
  busy(): boolean {
    return this.items.length > 0;
  }

  of(channel: string): Pending[] {
    return this.items.filter((p) => p.channel === channel);
  }

  send(channel: string, text: string, extra: { reply?: Msg; mentions?: string[]; topic?: number }): void {
    const cid = this.post(channel, text, extra) ?? `x${Date.now().toString(36)}${(local++).toString(36)}`;
    const failed = cid.startsWith("x");
    this.items = [...this.items, { cid, channel, text, ...extra, at: Date.now(), failed }];
    if (!failed) this.arm(cid, SEND_TIMEOUT_MS, () => this.fail(cid));
    this.changed();
  }

  // 发文件 (同安卓 sendFile): 先占一条本地消息显示进度, 传完再带文件 id 发; 正文默认 "[文件] 名字", 输入框里带图发送时第一张带那句话 (#1312)
  // after: 同一批里前一张发出去之后才发这张 (上传并行, 发送按顺序); 返回这张发出 (或失败) 的时刻
  sendFile(channel: string, file: File, extra: FileExtra = {}, after?: Promise<void>): Promise<void> {
    const cid = `u${Date.now().toString(36)}${(local++).toString(36)}`;
    const { text, ...rest } = extra;
    const p: Pending = { cid, channel, text: text || FILE_TEXT_PREFIX + (file.name || "文件"), ...rest, at: Date.now(), failed: false, upload: { file, done: 0 } };
    this.items = [...this.items, p];
    this.changed();
    return this.transfer(p, after);
  }

  private async transfer(p: Pending, after?: Promise<void>): Promise<void> {
    const ctl = new AbortController();
    this.uploads.set(p.cid, ctl);
    const size = p.upload!.file.size;
    let shown = 0;
    try {
      const ref = await this.deps.upload(p.upload!.file, channelOf(p.channel), (done) => {
        if (done / size - shown < PROGRESS_STEP && done < size) return;
        shown = done / size;
        this.patch(p.cid, { upload: { file: p.upload!.file, done: Math.min(done, size - 1) } });
      }, ctl.signal);
      if (ctl.signal.aborted) return;
      await after;
      if (ctl.signal.aborted) return;
      this.uploads.delete(p.cid);
      const cid = this.post(p.channel, p.text, { reply: p.reply, mentions: p.mentions, topic: p.topic }, ref.id);
      if (!cid) return this.patch(p.cid, { failed: true, file: ref.id, error: "连接断开, 没发出去" });
      // 换成连接给的 cid, 回显才认得出
      this.patch(p.cid, { cid, file: ref.id, upload: { file: p.upload!.file, done: size } });
      this.arm(cid, SEND_TIMEOUT_MS, () => this.fail(cid));
    } catch (e) {
      if (ctl.signal.aborted || (e as { aborted?: boolean }).aborted) return;
      this.uploads.delete(p.cid);
      this.patch(p.cid, { failed: true, error: (e as Error).message || "上传失败" });
    }
  }

  retry(cid: string): void {
    const p = this.items.find((x) => x.cid === cid);
    if (!p) return;
    if (p.upload && !p.file) {
      this.drop(cid);
      return void this.sendFile(p.channel, p.upload.file, { reply: p.reply, mentions: p.mentions, topic: p.topic, ...(p.text.startsWith(FILE_TEXT_PREFIX) ? {} : { text: p.text }) });
    }
    // 原地重发, 沿用原 cid; 服务端已收过的按 cid 去重
    const same = retryCid(cid);
    const sent = this.post(p.channel, p.text, { reply: p.reply, mentions: p.mentions, topic: p.topic }, p.file, same);
    this.patch(cid, { failed: !sent, at: Date.now(), ...(sent ? { error: undefined } : {}) });
    if (sent) this.arm(cid, SEND_TIMEOUT_MS, () => this.fail(cid));
  }

  // 放弃: 还在传的一并取消
  discard(cid: string): void {
    this.drop(cid);
    this.changed();
  }

  // sent 与对应的 ev 先后不定: 收到 ev 立即移除, 只收到 sent 时稍等再移除, 避免列表闪一下
  sent(cid: string): void {
    if (!this.items.some((p) => p.cid === cid)) return;
    this.arm(cid, SETTLE_MS, () => this.discard(cid));
  }

  arrived(cid: string): void {
    if (this.items.some((p) => p.cid === cid)) this.discard(cid);
  }

  clear(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    for (const c of this.uploads.values()) c.abort();
    this.timers.clear();
    this.uploads.clear();
    this.items = [];
  }

  private post(channel: string, text: string, extra: { reply?: Msg; mentions?: string[]; topic?: number }, file?: string, cid?: string): string | null {
    return this.deps.send({
      body: { kind: "text", text },
      channel: channelOf(channel),
      ...(extra.reply ? { reply: extra.reply.seq } : {}),
      ...(extra.mentions?.length ? { mentions: extra.mentions } : {}),
      ...(extra.topic ? { topic: extra.topic } : {}),
      ...(file ? { file } : {}),
    }, cid);
  }

  private patch(cid: string, next: Partial<Pending>): void {
    if (!this.items.some((p) => p.cid === cid)) return;
    this.items = this.items.map((p) => (p.cid === cid ? { ...p, ...next } : p));
    this.changed();
  }

  private fail(cid: string): void {
    this.patch(cid, { failed: true });
  }

  private drop(cid: string): void {
    clearTimeout(this.timers.get(cid));
    this.timers.delete(cid);
    this.uploads.get(cid)?.abort();
    this.uploads.delete(cid);
    this.items = this.items.filter((p) => p.cid !== cid);
  }

  private arm(cid: string, ms: number, fn: () => void): void {
    clearTimeout(this.timers.get(cid));
    this.timers.set(cid, setTimeout(() => (this.timers.delete(cid), fn()), ms));
  }
}
