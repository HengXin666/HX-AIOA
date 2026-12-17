import type { AgentStatus, Envelope, Overview, OverviewItem, Priority, TaskSnapshot, UserActionKind } from "@hx-aioa/protocol";
import { currentUser } from "./auth";
import { cacheGet, cachePut } from "./cache";
import { ACT_QUEUED, AID_LENGTH, CACHE_FEED, CACHE_WRITE_DELAY_MS, LAYER_MAX, TXT_ACT_FAILED, TXT_ACT_OFFLINE, TXT_ACT_QUEUED } from "./constants";
import { Emitter } from "./emitter";
import { link } from "./link";
import { noteChannels, placedEv, placedTask, taskOf } from "./task-channel";

type Layers = Partial<Record<Priority, OverviewItem[]>>;
export type FeedSnapshot = {
  loaded: boolean;
  generatedAt: number;
  layers: Layers;
  tasks: Record<string, TaskSnapshot>;
  agents: AgentStatus[];
  // taskId -> 已提交还没回执的选项
  pending: Record<string, string>;
  // taskId -> 任务所在的会话 (任务快照或事件带 channel 时, G11): 群聊页据此挂审批卡与工作轨 (#416, 对照安卓 FeedState.taskChannel)
  taskChannel: Record<string, string>;
  notice: string | null;
  version: number;
};

const EMPTY: FeedSnapshot = { loaded: false, generatedAt: 0, layers: {}, tasks: {}, agents: [], pending: {}, taskChannel: {}, notice: null, version: 0 };
// 上次的快照按账号存本机: 侧栏 需要我 / 进行中 与总览首屏先画它, 服务端快照到了再换 (#736)
type Cached = Pick<FeedSnapshot, "generatedAt" | "layers" | "tasks" | "taskChannel">;

// 总览与 Agent 栏共用: overview 快照打底, 之后 ev / task / agents 帧实时合并 (对照安卓 FeedState.kt)
class FeedStore {
  readonly changed = new Emitter<void>();
  private snap: FeedSnapshot = EMPTY;
  private actions = new Map<string, string>();
  private uid = "";
  private fresh = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  snapshot = (): FeedSnapshot => this.snap;

  attach(): () => void {
    this.uid = currentUser()?.id ?? "";
    void this.restore();
    const off = link.frames.on((f) => {
      switch (f.t) {
        case "welcome":
          // 重连后服务端状态可能已变, 重新要一份快照
          link.write({ t: "overview" });
          return;
        case "overview":
          return this.apply(f.overview as Overview);
        case "ev":
          return this.merge(f.ev as Envelope);
        case "task":
          return this.putTask(f.task as TaskSnapshot);
        case "agents":
          return Array.isArray(f.agents) && this.set({ agents: f.agents as AgentStatus[] });
        case "act_ok":
          return this.settle(String(f.aid), f.state === ACT_QUEUED ? TXT_ACT_QUEUED : null);
        case "err":
          return typeof f.aid === "string" && this.settle(f.aid, `${TXT_ACT_FAILED}: ${String(f.text ?? "")}`);
      }
    });
    if (link.state === "online") link.write({ t: "overview" });
    return () => {
      off();
      clearTimeout(this.timer);
      this.fresh = false;
      this.uid = "";
      this.actions.clear();
      this.snap = { ...EMPTY, version: this.snap.version + 1 };
    };
  }

  // 回答等待确认的任务; 返回 false 表示没发出去
  act(taskId: string, kind: UserActionKind, option: string | undefined, confirm: boolean, text?: string): boolean {
    const aid = `a_${crypto.randomUUID().replace(/-/g, "").slice(0, AID_LENGTH)}`;
    const frame: Record<string, unknown> = { t: "act", aid, taskId, kind };
    if (option) frame.option = option;
    if (text) frame.text = text;
    if (confirm) frame.confirm = true;
    if (!link.write(frame)) {
      this.set({ notice: TXT_ACT_OFFLINE });
      return false;
    }
    this.actions.set(aid, taskId);
    this.set({ pending: { ...this.snap.pending, [taskId]: option ?? kind }, notice: null });
    return true;
  }

  dismissNotice(): void {
    this.set({ notice: null });
  }

  private apply(o: Overview): void {
    const tasks: Record<string, TaskSnapshot> = {};
    for (const t of o.tasks) tasks[t.id] = t;
    const evs = Object.values(o.layers).flatMap((l) => (l ?? []).map((it) => placedEv(it.ev)));
    this.fresh = true;
    this.set({ loaded: true, generatedAt: o.generatedAt, layers: o.layers, tasks, taskChannel: noteChannels(this.snap.taskChannel, [...evs, ...o.tasks.map(placedTask)]) });
  }

  private async restore(): Promise<void> {
    const uid = this.uid;
    if (!uid) return;
    const c = await cacheGet<Cached>(`u:${uid}:${CACHE_FEED}`);
    if (!c?.layers || !c.tasks || this.fresh || uid !== this.uid) return;
    this.set({ loaded: true, generatedAt: c.generatedAt ?? 0, layers: c.layers, tasks: c.tasks, taskChannel: c.taskChannel ?? {} });
  }

  // 服务端快照到过之后才写, 合并一小段时间内的多次变化
  private save(): void {
    if (!this.fresh || !this.uid) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const { generatedAt, layers, tasks, taskChannel } = this.snap;
      void cachePut(`u:${this.uid}:${CACHE_FEED}`, { generatedAt, layers, tasks, taskChannel } satisfies Cached);
    }, CACHE_WRITE_DELAY_MS);
  }

  private putTask(t: TaskSnapshot): void {
    this.set({ tasks: { ...this.snap.tasks, [t.id]: t }, taskChannel: noteChannels(this.snap.taskChannel, [placedTask(t)]) });
  }

  // 同 id 整体替换; 已恢复的 "需要我" 移到 "正在发生"; 每层只留最新若干条
  private merge(ev: Envelope): void {
    const task = taskOf(ev);
    const tasks = task ? { ...this.snap.tasks, [task.id]: task } : this.snap.tasks;
    const taskChannel = noteChannels(this.snap.taskChannel, [placedEv(ev)]);
    if (ev.kind === "metric") return task ? this.set({ tasks, taskChannel }) : undefined;
    const layers: Layers = {};
    for (const [k, v] of Object.entries(this.snap.layers) as [Priority, OverviewItem[]][]) layers[k] = v.filter((it) => it.ev.id !== ev.id);
    if (!ev.deleted) {
      const target: Priority = ev.resolved && ev.priority === "need_me" ? "happening" : ev.priority;
      layers[target] = [{ ev, count: 1, ids: [ev.id] } as OverviewItem, ...(layers[target] ?? [])].slice(0, LAYER_MAX);
    }
    this.set({ layers, tasks, taskChannel });
  }

  private settle(aid: string, notice: string | null): void {
    const taskId = this.actions.get(aid);
    if (!taskId) return;
    this.actions.delete(aid);
    const pending = { ...this.snap.pending };
    delete pending[taskId];
    this.set({ pending, notice });
  }

  private set(p: Partial<FeedSnapshot>): void {
    this.snap = { ...this.snap, ...p, version: this.snap.version + 1 };
    if (p.layers || p.tasks) this.save();
    this.changed.emit();
  }
}

export const feed = new FeedStore();
