import { MMB_ACCT, MMB_EVERY, MMB_PLUGIN, MMB_RUN, MMB_RUN_ID, MMB_SNAP, MMB_WATCH, PATH_MMB_LOGIN_SEND, PATH_MMB_LOGIN_VERIFY, PATH_PDATA_COLL, PATH_PDATA_ITEM, QUERY_SINCE, type MmbAcct, type MmbRun, type MmbSnap, type MmbWatch, type PDataItem, type PDataList } from "@hx-aioa/protocol";
import { toast } from "sonner";
import { api, ApiError, authChanged, fill } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";
import { saveSettings } from "./plugin-ext";

const HTTP_CONFLICT = 409;
const COLLS = [MMB_WATCH, MMB_SNAP, MMB_RUN, MMB_ACCT] as const;
type Coll = (typeof COLLS)[number];
const itemPath = (coll: Coll, id: string) => fill(PATH_PDATA_ITEM, MMB_PLUGIN, coll, id);
// 页面新建的监控项 id: w- 加时间 (36 进制)
export const newWatchId = () => `w-${Date.now().toString(36)}`;

export type WatchRow = { id: string; w: MmbWatch; snap?: MmbSnap };
export type MmbView = { rows: WatchRow[]; run: MmbRun | null; acct: MmbAcct | null; loaded: boolean; error: string | null };

// 慢慢买看板数据 (照待办的同步方式): 本账号 pdata 里的 watch / snap / run / acct 四个集合, 第一次用到时全量拉,
// 之后收到同集合的 pdata_sync 按 rev 增量拉; 写回带行版本, 冲突就重拉
class MmbStore {
  readonly changed = new Emitter<void>();
  private rows: Record<Coll, Map<string, PDataItem>> = { watch: new Map(), snap: new Map(), run: new Map(), acct: new Map() };
  private rev: Record<Coll, number> = { watch: 0, snap: 0, run: 0, acct: 0 };
  private pulling: Partial<Record<Coll, Promise<void>>> = {};
  private asked = false;
  private wired = false;
  private view: MmbView = { rows: [], run: null, acct: null, loaded: false, error: null };

  snapshot = (): MmbView => {
    if (!this.asked) {
      this.asked = true;
      this.wire();
      for (const c of COLLS) void this.pull(c);
    }
    return this.view;
  };

  private wire(): void {
    if (this.wired) return;
    this.wired = true;
    link.frames.on((f) => {
      if (f.t !== "pdata_sync" || f.plugin !== MMB_PLUGIN || !this.asked) return;
      const c = COLLS.find((x) => x === f.coll);
      if (c && Number(f.rev) > this.rev[c]) void this.pull(c);
    });
    authChanged.on((u) => !u && this.reset());
  }

  pull(c: Coll): Promise<void> {
    this.pulling[c] ??= (async () => {
      try {
        let more = true;
        while (more) {
          const r = await api<PDataList>(`${fill(PATH_PDATA_COLL, MMB_PLUGIN, c)}?${QUERY_SINCE}=${this.rev[c]}`);
          if (r.reset) this.rows[c].clear();
          for (const it of r.items) {
            if (it.deleted) this.rows[c].delete(it.id);
            else this.rows[c].set(it.id, it);
          }
          this.rev[c] = r.rev;
          more = r.more;
        }
        this.view.error = null;
      } catch (e) {
        this.view.error = e instanceof Error ? e.message : String(e);
      } finally {
        this.pulling[c] = undefined;
        this.rebuild(Object.values(this.pulling).every((p) => !p));
      }
    })();
    return this.pulling[c]!;
  }

  /** 新建 (ver 0) 或整行改 (带读到的版本); 先改本地, 失败再重拉。 */
  async save(id: string, body: MmbWatch, fresh: boolean): Promise<void> {
    const cur = this.rows.watch.get(id);
    const ver = fresh ? 0 : (cur?.ver ?? 0);
    this.rows.watch.set(id, { id, ver, rev: cur?.rev ?? 0, updated: Date.now(), body });
    this.rebuild();
    await this.write(() => api(itemPath(MMB_WATCH, id), { method: "PUT", body: JSON.stringify({ ver, body }) }));
  }

  toggle(id: string, on: boolean): Promise<void> {
    const w = this.rows.watch.get(id)?.body as MmbWatch | undefined;
    return w ? this.save(id, { ...w, on }, false) : Promise.resolve();
  }

  async remove(id: string): Promise<void> {
    const cur = this.rows.watch.get(id);
    this.rows.watch.delete(id);
    this.rebuild();
    if (cur) await this.write(() => api(`${itemPath(MMB_WATCH, id)}?ver=${cur.ver}`, { method: "DELETE" }));
  }

  private async write(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      // 版本冲突不提示, 重拉即可; 其它错误告诉用户
      if (!(e instanceof ApiError && e.status === HTTP_CONFLICT)) toast.error(`监控项没保存: ${e instanceof Error ? e.message : String(e)}`);
    }
    await this.pull(MMB_WATCH);
  }

  private rebuild(done?: boolean): void {
    const snaps = this.rows.snap;
    const rows = [...this.rows.watch.values()].map((it) => ({ id: it.id, w: it.body as MmbWatch, snap: snaps.get(it.id)?.body as MmbSnap | undefined }));
    const run = (this.rows.run.get(MMB_RUN_ID)?.body as MmbRun | undefined) ?? null;
    const acct = (this.rows.acct.get(MMB_RUN_ID)?.body as MmbAcct | undefined) ?? null;
    this.view = { rows, run, acct, loaded: this.view.loaded || Boolean(done), error: this.view.error };
    this.changed.emit();
  }

  private reset(): void {
    for (const c of COLLS) {
      this.rows[c].clear();
      this.rev[c] = 0;
    }
    this.asked = false;
    this.view = { rows: [], run: null, acct: null, loaded: false, error: null };
    this.changed.emit();
  }
}

export const mmb = new MmbStore();

/** 本账号的慢慢买登录: 发验证码, 用验证码登录; 结果由服务端写进 acct 集合, 看板跟着刷新。 */
export const sendMmbCode = (phone: string) => api(PATH_MMB_LOGIN_SEND, { method: "POST", body: JSON.stringify({ phone }) });
export const verifyMmbCode = (code: string) => api(PATH_MMB_LOGIN_VERIFY, { method: "POST", body: JSON.stringify({ code }) });
/** 每项多久查一次 (小时), 存在插件设置里。 */
export const setMmbEvery = (hours: number) => saveSettings(MMB_PLUGIN, { [MMB_EVERY]: hours });
