import type { Kv } from "../github/ns";
import type { TodoLinked, TodoStore } from "../plugins/todos";

// 一条 DO KV 的值上限 128 KiB; 关联了 issue 的待办多到放不下就不落库, 照旧每轮整组读
const MAX_BYTES = 96 * 1024;

type Snap = { rev: number; list: TodoLinked[] };

/**
 * 关联了 issue 的待办快照 (#1405 P3, 做法同 #1346): 记下当时主人待办的 rev, 定时对账先只查 rev (约 5 行),
 * 没变就用快照, 不整组读 pdata。内存一份, 再落一条 KV 给冷唤醒用 (cron 30 分钟一次, DO 多半已经休眠);
 * 只在 rev 变了时写这一条, 待办没人动的时段不写。
 */
export class LinkedSnap {
  private mem: Snap | null = null;

  constructor(
    private readonly kv: Kv,
    private readonly key: string,
  ) {}

  async get(todos: Pick<TodoStore, "rev" | "linked">): Promise<TodoLinked[]> {
    const rev = todos.rev();
    if (this.mem?.rev === rev) return this.mem.list;
    if (!this.mem) {
      const s = await this.kv.get<Snap>(this.key);
      if (s?.rev === rev) {
        this.mem = s;
        return s.list;
      }
    }
    const list = todos.linked();
    this.mem = { rev, list };
    if (JSON.stringify(this.mem).length <= MAX_BYTES) await this.kv.put(this.key, this.mem);
    return list;
  }
}
