import { TODO_COLL, TODO_PLUGIN, type PDataItem, type TodoBody } from "@hx-aioa/protocol";
import type { Timers } from "../timers";
import type { PDataAt, PDataDue, PDataStore } from "./pdata";
import { fireAt } from "./todo-plan";

export const TIMER_TODO = "todo_remind";
const KEY_LAST = "todo_remind_last";
// 排程规则的版本: 规则 (fireAt 等) 改了就加一, 部署后第一次唤醒重算到点时刻并重排一次 (#169)
const KEY_PLANNED = "todo_remind_planned";
const PLAN_VERSION = 1;
// 停机或休眠太久错过的提醒: 超过 6 小时就不补发了, 免得一次冒出一堆过时的
const STALE_MS = 6 * 3_600_000;
// 写入时提醒时刻已经过去的不发 (留一分钟给 "马上到点" 的); 发送失败 5 分钟后重试
const EDIT_GRACE_MS = 60_000;
const RETRY_MS = 5 * 60_000;
// 按到点时刻一页取多少行: 只有停用账号的行会被跳过, 一般第一行就是
const PAGE = 16;
const END = Number.MAX_SAFE_INTEGER;

/** 待办行的到点时刻, 内核记进 pdata_at (#379): 有提醒时刻且写入时还没过 (新建时就过了的不补)。 */
export const TODO_AT: PDataAt = {
  v: PLAN_VERSION,
  of: (coll: string, item: PDataItem) => {
    const at = coll === TODO_COLL ? fireAt(item.body as TodoBody) : null;
    return at !== null && at > item.updated - EDIT_GRACE_MS ? at : null;
  },
};

export type Due = { acct: string; id: string; body: TodoBody; at: number; updated: number };
export type RemindPost = (d: Due) => Promise<void>;

/**
 * 待办到点提醒 (#105): 所有账号的待办里取最早一个还没提醒过的时刻 (按 pdata_at 索引取, 不扫整表), 挂在 DO 共用的闹钟上;
 * 到点把 (上次, 现在] 之间该提醒的逐条发成系统消息, 再排下一个。只记一个 "上次提醒到哪" 的时间戳, 不逐条落库。
 */
export class TodoRemind {
  private queued = false;

  constructor(
    private readonly pdata: PDataStore,
    private readonly timers: Timers,
    private readonly storage: DurableObjectStorage,
    private readonly post: RemindPost,
    private readonly enabled: (acct: string) => boolean,
  ) {}

  /** 唤醒时调用: 待办变动时已经排过, 只在排程规则换了版本后补排一次。 */
  async wake(): Promise<void> {
    if ((await this.storage.get<number>(KEY_PLANNED)) === PLAN_VERSION) return;
    await this.plan();
    await this.storage.put(KEY_PLANNED, PLAN_VERSION);
  }

  /** 待办有变动时调用: 同一轮里多次变动只排一次。 */
  kick(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.plan().catch((e) => console.error("待办提醒排程失败:", e));
    });
  }

  // 第一次用时从现在算起, 部署前就过了的不补
  private async last(): Promise<number> {
    const v = await this.storage.get<number>(KEY_LAST);
    if (v !== undefined) return v;
    const now = Date.now();
    await this.storage.put(KEY_LAST, now);
    return now;
  }

  // 到点时刻在 (after, until] 里且账号启用着的行, 按时刻排; first 为真时找到一条就停
  private rows(after: number, until: number, first: boolean): PDataDue[] {
    const out: PDataDue[] = [];
    for (let off = 0; ; off += PAGE) {
      const page = this.pdata.due(TODO_PLUGIN, TODO_COLL, after, until, PAGE, off);
      for (const d of page) {
        if (!this.enabled(d.acct)) continue;
        out.push(d);
        if (first) return out;
      }
      if (page.length < PAGE) return out;
    }
  }

  async plan(): Promise<number | null> {
    const last = await this.last();
    const want = this.rows(last, END, true)[0]?.at;
    // 和已挂的一样就不写, 冷启动也不多一次写入
    if ((await this.timers.get(TIMER_TODO)) === want) return want ?? null;
    if (want === undefined) await this.timers.clear(TIMER_TODO);
    else await this.timers.set(TIMER_TODO, want);
    return want ?? null;
  }

  /** 闹钟到了: 发 (上次, 现在] 之间的提醒; 返回发了几条。 */
  async fire(now = Date.now()): Promise<number> {
    const last = await this.last();
    let sent = 0;
    let failedAt: number | null = null;
    for (const r of this.rows(last, now, false)) {
      if (now - r.at > STALE_MS) continue;
      const item = this.pdata.get(r.acct, TODO_PLUGIN, TODO_COLL, r.id);
      if (!item || item.deleted) continue;
      const d: Due = { ...r, body: item.body as TodoBody, updated: item.updated };
      try {
        await this.post(d);
        sent++;
      } catch (e) {
        console.error("待办提醒发送失败:", d.id, e);
        failedAt ??= d.at;
      }
    }
    // 有发失败的: 只推进到它之前, 过一会儿重发 (成功过的同一次提醒按去重键覆盖, 不会多一条)
    await this.storage.put(KEY_LAST, failedAt === null ? now : failedAt - 1);
    if (failedAt !== null) await this.timers.set(TIMER_TODO, now + RETRY_MS);
    else await this.plan();
    return sent;
  }
}
