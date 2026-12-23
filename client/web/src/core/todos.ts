import { PATH_PDATA_COLL, PATH_PDATA_ITEM, QUERY_OWNER, QUERY_SINCE, TODO_COLL, TODO_PLUGIN, todoOf, type PDataItem, type PDataList, type TodoBody, type TodoItem, type TodoState } from "@hx-aioa/protocol";
import { kitToast } from "../ui/kit/feedback";
import { api, ApiError, authChanged, currentUser, fill } from "./auth";
import { cacheGet, cachePut } from "./cache";
import { Emitter } from "./emitter";
import { link } from "./link";

// 一条待办带上它所在的群; owner 是别人共享给我的分区里的待办的所有者 (#204), 自己的没有
export type Todo = TodoItem & { channel: string; owner?: string };
export type TodoDraft = Omit<TodoBody, "created"> & { id: string; owner?: string };
const HTTP_CONFLICT = 409;
const COLL = fill(PATH_PDATA_COLL, TODO_PLUGIN, TODO_COLL);
const itemPath = (rowId: string) => fill(PATH_PDATA_ITEM, TODO_PLUGIN, TODO_COLL, rowId);
export const DEFAULT_TODO_GROUP = "plugin-todo";
// App 里新建的待办 id: m- 加时间 (36 进制), 与 Agent 的 t-<seq> 区分
export const newTodoId = () => `m-${Date.now().toString(36)}`;

// 本机缓存 (#1100): 上次拉到的行 + rev 存在 IndexedDB (core/cache, 键带账号 id, 退出登录整库清空)
type TodoCache = { rev: number; rows: PDataItem[] };
const CACHE_KEY = "todos";
const SAVE_CACHE_MS = 400;

// 待办 (对照安卓 SpacesState 的待办部分): 数据在插件数据 pdata 的一个集合里, 各群共用;
// 第一次用到时先画本机缓存, 再按缓存的 rev 增量拉 (没有缓存时第一页到就画, 其余页接着拉);
// 之后收到 pdata_sync 按 rev 增量拉; 写回带行版本, 冲突就重拉
// owner 给了就是别人共享给我的那份 (#204): 带 ?owner= 读写, 只读时不写
class TodoStore {
  readonly changed = new Emitter<void>();
  ro = false;
  version = 0;
  loaded = false;
  error: string | null = null;
  private rows = new Map<string, PDataItem>();
  private rev = 0;
  private asked = false;
  private pulling: Promise<void> | null = null;
  private booting: Promise<void> | null = null;
  private saving: ReturnType<typeof setTimeout> | null = null;
  private list: Todo[] = [];

  constructor(readonly owner?: string) {}

  private q(): string {
    return this.owner ? `&${QUERY_OWNER}=${encodeURIComponent(this.owner)}` : "";
  }

  private itemUrl(rowId: string, extra = ""): string {
    const qs = [extra, this.owner ? `${QUERY_OWNER}=${encodeURIComponent(this.owner)}` : ""].filter(Boolean).join("&");
    return `${itemPath(rowId)}${qs ? `?${qs}` : ""}`;
  }

  /** 收到 pdata_sync: 自己的那份只认不带 owner 的, 共享的只认它的所有者。 */
  onSync(rev: number, owner?: string): void {
    if (owner === this.owner && rev > this.rev && this.asked) void this.pull();
  }

  attach(): () => void {
    const offFrames = link.frames.on((f) => {
      if (f.t !== "pdata_sync" || f.plugin !== TODO_PLUGIN || f.coll !== TODO_COLL) return;
      if (typeof f.owner === "string") sharedTodos(f.owner).onSync(Number(f.rev), f.owner);
      else this.onSync(Number(f.rev));
    });
    const offAuth = authChanged.on((u) => {
      if (u) return;
      this.reset();
      shared.clear();
    });
    return () => {
      offFrames();
      offAuth();
    };
  }

  all(): Todo[] {
    if (!this.asked) {
      this.asked = true;
      void this.pull();
    }
    return this.list;
  }

  private cacheKey(): string | null {
    const me = currentUser()?.id;
    return me ? `${CACHE_KEY}:${me}:${this.owner ?? ""}` : null;
  }

  // 先画本机缓存; 已经拉到过 (rev > 0) 就不再用旧缓存盖
  private boot(): Promise<void> {
    this.booting ??= (async () => {
      const key = this.cacheKey();
      const hit = key ? await cacheGet<TodoCache>(key) : undefined;
      if (!hit?.rows?.length || this.rev > 0) return;
      for (const it of hit.rows) this.rows.set(it.id, it);
      this.rev = hit.rev;
      this.loaded = true;
      this.rebuild();
    })();
    return this.booting;
  }

  private saveCache(): void {
    const key = this.cacheKey();
    if (!key || this.saving) return;
    this.saving = setTimeout(() => {
      this.saving = null;
      void cachePut(key, { rev: this.rev, rows: [...this.rows.values()] } satisfies TodoCache);
    }, SAVE_CACHE_MS);
  }

  async pull(): Promise<void> {
    this.pulling ??= (async () => {
      await this.boot();
      try {
        let more = true;
        while (more) {
          const r = await api<PDataList>(`${COLL}?${QUERY_SINCE}=${this.rev}${this.q()}`);
          if (r.reset) this.rows.clear();
          for (const it of r.items) {
            if (it.deleted) this.rows.delete(it.id);
            else this.rows.set(it.id, it);
          }
          this.rev = r.rev;
          more = r.more;
          // 每页到了就画并记进缓存 (行与 rev 一致, 下次从这里接着拉): 没有缓存时第一页就出来, 不等全量
          if (more && (r.items.length || r.reset)) {
            this.loaded = true;
            this.rebuild();
            this.saveCache();
          }
        }
        this.error = null;
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
      } finally {
        this.loaded = true;
        this.pulling = null;
        this.rebuild();
        if (!this.error) this.saveCache();
      }
    })();
    return this.pulling;
  }

  // 新建或整行改: 新建 ver 0, 改时带读到的版本; 先改本地, 失败再重拉
  async save(d: TodoDraft, fresh: boolean): Promise<void> {
    if (this.ro) return void kitToast.error(READ_ONLY);
    const rowId = `${d.channel}:${d.id}`;
    const cur = this.rows.get(rowId);
    const old = (cur?.body ?? {}) as Partial<TodoBody>;
    const body: TodoBody = { ...old, ...d, created: old.created ?? Date.now() } as TodoBody;
    delete (body as Partial<TodoDraft>).id;
    delete (body as Partial<TodoDraft>).owner;
    for (const k of Object.keys(body) as (keyof TodoBody)[]) if (body[k] === undefined || body[k] === null) delete body[k];
    if (d.state === "done" && old.state !== "done") body.doneAt = Date.now();
    this.rows.set(rowId, { id: rowId, ver: cur?.ver ?? 0, rev: cur?.rev ?? 0, updated: Date.now(), body });
    this.rebuild();
    await this.write(() => api(this.itemUrl(rowId), { method: "PUT", body: JSON.stringify({ ver: fresh ? 0 : (cur?.ver ?? 0), body }) }));
  }

  setState(t: Todo, state: TodoState): Promise<void> {
    return this.save({ ...this.draftOf(t), state }, false);
  }

  /** 按群与 id 取最新的一份 (同步回来后用)。 */
  find(channel: string, id: string): Todo | undefined {
    return this.list.find((x) => x.channel === channel && x.id === id);
  }

  /** 周期待办撤销上次完成: due 退回 prevDue, runs 减一, 去掉 prevDue 与 lastDone (服务端不会再推期)。 */
  async undoRoll(t: Todo): Promise<void> {
    const rowId = `${t.channel}:${t.id}`;
    const cur = this.rows.get(rowId);
    const old = cur?.body as TodoBody | undefined;
    if (!cur || !old?.prevDue || this.ro) return;
    const { prevDue, lastDone: _l, doneAt: _d, ...rest } = old;
    const body: TodoBody = { ...rest, due: prevDue, state: "open", runs: Math.max(0, (old.runs ?? 1) - 1) };
    this.rows.set(rowId, { ...cur, updated: Date.now(), body });
    this.rebuild();
    await this.write(() => api(this.itemUrl(rowId), { method: "PUT", body: JSON.stringify({ ver: cur.ver, body }) }));
  }

  async remove(t: Todo): Promise<void> {
    if (this.ro) return void kitToast.error(READ_ONLY);
    const rowId = `${t.channel}:${t.id}`;
    const cur = this.rows.get(rowId);
    this.rows.delete(rowId);
    this.rebuild();
    if (cur) await this.write(() => api(this.itemUrl(rowId, `ver=${cur.ver}`), { method: "DELETE" }));
  }

  draftOf(t: Todo): TodoDraft {
    const { updated: _u, created: _c, gh: _g, runs: _r, lastDone: _l, prevDue: _p, doneAt: _d, ...rest } = t;
    return rest;
  }

  private async write(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      // 版本冲突不提示, 重拉即可; 其它错误告诉用户
      if (!(e instanceof ApiError && e.status === HTTP_CONFLICT)) kitToast.error(`待办没保存: ${e instanceof Error ? e.message : String(e)}`);
    }
    await this.pull();
  }

  private rebuild(): void {
    this.list = [...this.rows.values()].flatMap((it) => {
      const t = todoOf(it);
      const ch = (it.body as TodoBody | undefined)?.channel;
      return t && ch ? [{ ...t, channel: ch, ...(this.owner ? { owner: this.owner } : {}) }] : [];
    });
    this.version++;
    this.changed.emit();
  }

  private reset(): void {
    if (this.saving) clearTimeout(this.saving);
    this.saving = null;
    this.booting = null;
    this.rows.clear();
    this.rev = 0;
    this.asked = false;
    this.loaded = false;
    this.rebuild();
  }
}

export const todos = new TodoStore();

const READ_ONLY = "这是只读共享, 不能改";
const shared = new Map<string, TodoStore>();
/** 别人共享给我的分区 (#204): 每个所有者一份, 服务端只给共享了的分区里的待办。 */
export function sharedTodos(owner: string): TodoStore {
  let s = shared.get(owner);
  if (!s) shared.set(owner, (s = new TodoStore(owner)));
  return s;
}
/** 这条待办归哪份: 共享来的按所有者, 其余是自己的。 */
export const storeOf = (t: { owner?: string }): TodoStore => (t.owner ? sharedTodos(t.owner) : todos);
export type { TodoStore };
