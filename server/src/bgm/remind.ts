import { BGM_CODE_BAD_TOKEN, type BgmCollection, type BgmDay, type BgmReply, type PluginView, type ViewNode, type ViewReply, type ViewRow } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { PluginContext, ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { weekdayCn } from "./browse";
import { LIVE, PAGE_MAX } from "./constants";
import { joined } from "./model";
import { changed } from "./live";
import type { BgmService } from "./service";

// 新集放送提醒第一片 (#956): 在看的番 ∩ bgm 今日放送 (按东八区星期) = 今日更新, 没看到最新的是待看;
// 总览卡片与插件页顶部同一个视图; 可关; 不定时重取, 写进度后经 pdata_sync 实时重取 (#1069), 取不到只给一行淡色提示, 不打扰
export const REMIND_VIEW = "hengxin666.bgm.today";
export const REMIND_CALL = { toggle: "remind.toggle", next: "remind.next" } as const;
const WATCHING = 3;
/** 卡片最多 5 行 (overview.card): 4 部 + 开关行 */
const SHOW = 4;
const TITLE = "今日更新提醒";

export type BgmTodayItem = { id: number; title: string; ep: number; eps?: number };

export class BgmRemind {
  private ready = false;
  constructor(
    private readonly sql: SqlStorage,
    private readonly table: string,
  ) {}

  /** 建表 (#1751): Hub 的 init 里先调一次, 之后的懒调由 SchemaVer 跳过。 */
  init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.table} (u TEXT PRIMARY KEY, off INTEGER NOT NULL)`);
  }

  /** 默认开; 只有关掉的账号有一行。 */
  on(u: string): boolean {
    this.init();
    return !this.sql.exec<{ off: number }>(`SELECT off FROM ${this.table} WHERE u = ?`, u).toArray()[0]?.off;
  }

  set(u: string, on: boolean): void {
    this.init();
    if (on) this.sql.exec(`DELETE FROM ${this.table} WHERE u = ?`, u);
    else this.sql.exec(`INSERT INTO ${this.table} (u, off) VALUES (?, 1) ON CONFLICT (u) DO UPDATE SET off = excluded.off`, u);
  }

  purge(u: string): number {
    this.init();
    return this.sql.exec(`DELETE FROM ${this.table} WHERE u = ?`, u).rowsWritten;
  }
}

/** 今日更新: 在看里今天放送的, 本地待写的进度叠上去; 待看是还没看到总集数的 (不知道总集数也算)。 */
export async function todayItems(svc: BgmService, uid: string, now: number): Promise<BgmTodayItem[]> {
  return (await todayReply(svc, uid, now)).data.map(itemOf);
}

/** 今日更新的收藏原样 (前端接口 #2624 也用): 放送表 6 小时与在看 5 分钟两份缓存, 任一份是旧的整份标旧。 */
export async function todayReply(svc: BgmService, uid: string, now: number): Promise<BgmReply<BgmCollection[]>> {
  const [cal, mine] = await Promise.all([svc.calendar(), svc.collections(uid, WATCHING, PAGE_MAX, 0)]);
  return { ...joined([cal, mine]), data: todayWatching(svc, uid, cal.data, mine.data.items, now) };
}

const itemOf = (c: BgmCollection): BgmTodayItem => ({ id: c.subject.id, title: c.subject.nameCn || c.subject.name || `#${c.subject.id}`, ep: c.ep, ...(c.subject.eps ? { eps: c.subject.eps } : {}) });

/** 纯拼装: 主页已经取到放送表与在看时直接用, 不再并发重取一次。 */
export function todayOf(svc: BgmService, uid: string, days: readonly BgmDay[], watching: readonly BgmCollection[], now: number): BgmTodayItem[] {
  return todayWatching(svc, uid, days, watching, now).map(itemOf);
}

/** 在看里今天 (东八区星期) 放送的, 看到第几集叠上本地待写; 卡片, 主页与前端接口 (#2624) 同一份。 */
export function todayWatching(svc: BgmService, uid: string, days: readonly BgmDay[], watching: readonly BgmCollection[], now: number): BgmCollection[] {
  const day = new Set(days.find((d) => d.weekday === weekdayCn(now))?.items.map((s) => s.id) ?? []);
  const pend = new Map(svc.store.pending(uid).map((p) => [p.subject, p.ep]));
  return watching.filter((c) => day.has(c.subject.id)).map((c) => ({ ...c, ep: Math.max(c.ep, pend.get(c.subject.id) ?? 0) }));
}

export const unwatched = (x: BgmTodayItem) => !x.eps || x.ep < x.eps;

function toggleRow(on: boolean): ViewRow {
  // 开关在点开的行里 (KitRow 的展开区), 行尾值写当前状态
  return { id: "remind", title: TITLE, value: on ? "开" : "关", tone: on ? "default" : "muted", note: on ? "点开可关, 关掉后不再查" : "已关闭, 点开打开后显示在看番的今日更新", toggle: { on, action: ui.action(REMIND_CALL.toggle, "今日更新提醒", { args: { on: !on } }) } };
}

/** call: 卡片里是 remind.next, 番剧主页里是主页的 next (同一套写回)。 */
export function itemRow(x: BgmTodayItem, call: string = REMIND_CALL.next): ViewRow {
  // 行尾常显 "看完第 n 集" (pin); 看到最新的变淡
  const row: ViewRow = { id: String(x.id), title: x.title, value: "", subtitle: `看到 ${x.ep}${x.eps ? `/${x.eps}` : ""} 集` };
  if (unwatched(x)) {
    row.actions = [ui.action(call, `看完第 ${x.ep + 1} 集`, { args: { subject: x.id, ep: x.ep + 1 } })];
    row.pin = true;
  } else row.dim = true;
  return row;
}

/** 失败静默: 一行淡色提示, 不给红条与重试按钮, 下次刷新自动再试。 */
function quiet(e: unknown): string {
  if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return "Bangumi 授权失效了, 到番剧记录重新连接后这里再显示今日更新。";
  return "今日更新暂时取不到, 稍后自动再试。";
}

export async function todayNodes(svc: BgmService, uid: string, now: number): Promise<ViewNode[]> {
  const on = svc.remind?.on(uid) ?? true;
  if (!on) return [ui.list([toggleRow(false)])];
  if (!svc.status(uid).linked) return [ui.empty("连接 Bangumi 后, 这里显示在看番的今日更新。", "muted")];
  let items: BgmTodayItem[];
  try {
    items = await todayItems(svc, uid, now);
  } catch (e) {
    return [ui.empty(quiet(e), "muted"), ui.list([toggleRow(true)])];
  }
  const todo = items.filter(unwatched);
  const shown = [...todo, ...items.filter((x) => !unwatched(x))].slice(0, SHOW);
  const more = items.length - shown.length;
  const rows = shown.map((x) => itemRow(x));
  if (more > 0) rows[rows.length - 1]!.note = `还有 ${more} 部, 到番剧记录看`;
  return [
    ui.stats([ui.cell("今日更新", `${items.length} 部`, items.length ? "primary" : "muted"), ui.cell("待看", `${todo.length} 部`, todo.length ? "warning" : "muted")]),
    ui.list([...(items.length ? rows : [{ id: "none", title: "在看的番今天都没有更新", value: "", dim: true }]), toggleRow(true)]),
  ];
}

export async function renderToday(svc: BgmService, uid: string, now = Date.now()): Promise<PluginView> {
  return ui.view(await todayNodes(svc, uid, now), { title: "今日更新", refresh: LIVE });
}

export async function actToday(svc: BgmService, uid: string, call: string, args: ViewArgs, ctx?: PluginContext): Promise<ViewReply> {
  if (call === REMIND_CALL.toggle) {
    if (typeof args.on !== "boolean") throw new ApiFail(400, CODE_BAD_REQUEST, "缺少开关状态");
    svc.remind?.set(uid, args.on);
    changed(ctx, uid);
    return { view: await renderToday(svc, uid, svc.now()), toast: args.on ? "已打开今日更新提醒" : "已关闭今日更新提醒" };
  }
  if (call === REMIND_CALL.next) {
    const subject = args.subject;
    const ep = args.ep;
    if (typeof subject !== "number" || typeof ep !== "number" || !Number.isInteger(ep) || ep <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少条目或集数");
    try {
      const r = await svc.progress(uid, subject, ep);
      changed(ctx, uid);
      return { view: await renderToday(svc, uid, svc.now()), toast: r.synced ? `已标看过到第 ${ep} 集` : `先记在本地, bgm.tv 没写上 (${r.error ?? ""}), 到番剧记录重试写回` };
    } catch (e) {
      if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return { view: await renderToday(svc, uid, svc.now()), toast: "Bangumi 授权失效了, 到番剧记录 \"我的\" 更换令牌重新连接" };
      throw e;
    }
  }
  throw new ApiFail(400, CODE_BAD_REQUEST, `没有这个动作: ${call}`);
}
