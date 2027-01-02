import { BGM_CODE_BAD_TOKEN, BGM_CODE_UNLINKED, MAX_VIEW_LIST, type BgmEpisode, type BgmProgress, type BgmReply, type ViewGridCell, type ViewNode, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { BgmError } from "./client";
import { EP_WATCHED } from "./constants";
import type { WbKind } from "./writeback";
import type { BgmEp } from "./model";
import type { BgmService } from "./service";
import { wbNote } from "./outbox";

// 详情集数格子与单集状态 (#942): 一集一格, 看过高亮, 点一集切换看过 / 没看, 也能一次标看过到某集;
// 写回 bgm 前先记本地待写 (按账号与章节 id 一行), 写上才清, 失败留着可重试, 授权失效不丢; 未连接只给引导连接
export const EP_CALL = "ep.";
const CALL = { mark: "ep.mark", upto: "ep.upto", sync: "ep.sync", talk: "ep.talk" } as const;
// 单集状态 (bgm 章节收藏): 1 想看, 2 看过, 3 抛弃; 0 是取消
const EP_WISH = 1;
const EP_DROP = 3;
const K = 1000;
const EP_NONE = 0;
const MAX_LABEL = 4;
const CN_OFFSET = 8 * 3_600_000;
const RELINK = "Bangumi 授权失效了, 改动先记在本地; 回番剧记录断开后重新连接, 再点重试写回";

const WB_EP: WbKind = "e";

export type EpPending = { subject: number; ep: number; type: number; at: number; error: string };

/** 东八区今天 (bgm 放送日按东八区), 形如 2026-12-22, 与 airdate 直接比字符串。 */
export const todayCn = (now: number) => new Date(now + CN_OFFSET).toISOString().slice(0, 10);
const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0);
// 格子菜单 (#2204) 带的是 cell: 格子 id (章节 id 的字符串)
const epOf = (a: ViewArgs) => num(a.ep) || num(Number(a.cell));
/** 讨论数写进格子右下角: 999 以内原样, 再多写 1.2k。 */
export const countText = (n: number) => (n < K ? String(n) : `${(n / K).toFixed(n < 10 * K ? 1 : 0).replace(/\.0$/, "")}k`);
// 格子的局部替换键 (详情点集数时连同进度一起换)
const GRID_KEY = "grid";
const labelOf = (e: BgmEp) => {
  const s = Number.isInteger(e.sort) ? String(e.sort) : e.sort.toFixed(1);
  return [...s].length > MAX_LABEL ? `#${[...s].slice(-3).join("")}` : s;
};

/** 几集待写里挑一条说状态: 有原因的那条优先。 */
const epNote = (svc: BgmService, u: string, ps: EpPending[]) => {
  const p = ps.find((x) => x.error) ?? ps[0];
  return p ? wbNote(svc, u, WB_EP, p.ep, p.error) : "";
};

/** 一集叠上本地待写后的状态: 看过, 没看过且放送日在今天之后是未播; 格子与前端接口同一套判定。 */
export function epState(e: BgmEp, p: EpPending | undefined, today: string): { done: boolean; unaired: boolean } {
  const done = p ? p.type === EP_WATCHED : e.done;
  return { done, unaired: !done && !!e.air && e.air > today };
}

export class BgmEpisodes {
  private ready = false;
  constructor(
    private readonly sql: SqlStorage,
    private readonly table: string,
    private readonly svc: BgmService,
    private readonly now: () => number,
  ) {}

  /** 建表 (#1751): Hub 的 init 里先调一次, 之后的懒调由 SchemaVer 跳过。 */
  init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.table} (u TEXT NOT NULL, subject INTEGER NOT NULL, ep INTEGER NOT NULL, type INTEGER NOT NULL, at INTEGER NOT NULL, error TEXT NOT NULL, PRIMARY KEY (u, ep))`);
  }

  pending(u: string, subject?: number): EpPending[] {
    this.init();
    const rows = this.sql.exec<EpPending>(`SELECT subject, ep, type, at, error FROM ${this.table} WHERE u = ? ORDER BY at`, u).toArray();
    return subject === undefined ? rows : rows.filter((p) => p.subject === subject);
  }

  /** 删号清掉; 断开连接不清 (重新连接后还能写回)。 */
  purge(u: string): number {
    this.init();
    return this.sql.exec(`DELETE FROM ${this.table} WHERE u = ?`, u).rowsWritten;
  }

  private put(u: string, p: EpPending): void {
    this.init();
    this.sql.exec(`INSERT INTO ${this.table} (u, subject, ep, type, at, error) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (u, ep) DO UPDATE SET subject = excluded.subject, type = excluded.type, at = excluded.at, error = excluded.error`, u, p.subject, p.ep, p.type, p.at, p.error);
  }

  /** 写上了才删; 只删类型没变的那行 (写的同时又点了一次, 新的留着)。 */
  private drop(u: string, ep: number, type: number): void {
    this.init();
    this.sql.exec(`DELETE FROM ${this.table} WHERE u = ? AND ep = ? AND type = ?`, u, ep, type);
  }

  /** 把一集写回 bgm: 成功清待写并作废收藏缓存; bgm 报错留着带原因; 401 抛 bad_token, 待写同样留着。 */
  private async flush(u: string, p: EpPending): Promise<boolean> {
    try {
      const t = await this.svc.token(u);
      await this.svc.bgm.episode(t.token, p.ep, p.type);
      this.drop(u, p.ep, p.type);
      this.svc.landEp(u, p.subject, p.ep, p.type === EP_WATCHED);
      if (!this.pending(u, p.subject).some((x) => x.ep === p.ep)) this.svc.synced(u, WB_EP, p.ep, p.subject);
      return true;
    } catch (e) {
      if (!(e instanceof BgmError)) throw e;
      this.put(u, { ...p, error: e.message });
      this.svc.missed(u, WB_EP, p.ep, p.subject, e);
      if (e.status === 401) throw new ApiFail(400, BGM_CODE_BAD_TOKEN, RELINK);
      return false;
    }
  }

  /** 点一集: 先记本地待写再写回; type 不给按 done 取看过 / 取消; 回 true 是写上了。 */
  async mark(u: string, subject: number, ep: number, done: boolean, type?: number): Promise<boolean> {
    if (!this.svc.store.link(u)) throw new ApiFail(400, BGM_CODE_UNLINKED, "还没连接 bgm.tv");
    const p = { subject, ep, type: type ?? (done ? EP_WATCHED : EP_NONE), at: this.now(), error: "" };
    this.put(u, p);
    this.svc.wb?.queued(u, WB_EP, ep, subject);
    const latest = async () => {
      const cur = this.pending(u, subject).find((x) => x.ep === ep);
      return { synced: cur ? await this.flush(u, cur) : true };
    };
    return (await this.svc.queue(u, subject, latest, { synced: true })).synced;
  }

  /** 闹钟到点重写一集; 待写已不在记已同步。回 true 是写上了。 */
  async retry(u: string, ep: number, subject: number): Promise<boolean> {
    const p = this.pending(u).find((x) => x.ep === ep);
    if (p) return this.flush(u, p);
    this.svc.synced(u, WB_EP, ep, subject);
    return true;
  }

  /** 重试这部 (不给就全部) 的待写; 回还没写上的条数。 */
  async sync(u: string, subject?: number): Promise<number> {
    let left = 0;
    for (const p of this.pending(u, subject)) if (!(await this.flush(u, p))) left++;
    return left;
  }

  /** 正片章节给插件前端 (#2624): 读的是详情集数段同一份缓存, 单集待写叠上; ep 是正片里第几集。 */
  async list(u: string, subject: number): Promise<BgmReply<BgmEpisode[]>> {
    const r = await this.svc.episodes(u, subject);
    const pend = new Map(this.pending(u, subject).map((p) => [p.ep, p]));
    const today = todayCn(this.now());
    const data = r.data.map((e, i): BgmEpisode => {
      const { done } = epState(e, pend.get(e.id), today);
      return { ep: i + 1, sort: e.sort, name: e.name ?? "", nameCn: e.nameCn ?? "", ...(e.air ? { airdate: e.air } : {}), done, aired: !e.air || e.air <= today };
    });
    return { ...r, data };
  }

  /**
   * 看到第 upto 集 (#2624, 0 是清空): 前 upto 集走进度写入 (一次 PATCH), 之后已看过的逐集标回没看 (与在格子上点看过的集同一条写回);
   * 清空时连这部番没写上的进度待写一起丢掉, 免得写回时又标回去。
   */
  async upto(u: string, subject: number, upto: number): Promise<BgmProgress> {
    if (!this.svc.store.link(u)) throw new ApiFail(400, BGM_CODE_UNLINKED, "还没连接 bgm.tv");
    const eps = (await this.svc.episodes(u, subject)).data;
    if (upto > eps.length) throw new ApiFail(400, CODE_BAD_REQUEST, `bgm.tv 上这部番只有 ${eps.length} 集正片`);
    const pend = new Map(this.pending(u, subject).map((p) => [p.ep, p]));
    const today = todayCn(this.now());
    const undo = eps.slice(upto).filter((e) => epState(e, pend.get(e.id), today).done);
    let r: BgmProgress = { subject, ep: upto, synced: true };
    if (upto > 0) r = await this.svc.progress(u, subject, upto);
    else if (this.svc.store.pending(u).some((p) => p.subject === subject)) {
      this.svc.store.dropPending(u, subject, Number.MAX_SAFE_INTEGER);
      this.svc.wb?.drop(u, "p", subject);
    }
    let ok = r.synced;
    for (const e of undo) ok = (await this.mark(u, subject, e.id, false)) && ok;
    return ok ? r : { ...r, synced: false, error: r.error ?? "有几集还没写回 bgm.tv, 先记在本地" };
  }

  /** 详情页的集数段: 未连接给引导连接; 读不到给说清原因的错误条; 否则格子 + 收成一个按钮的批量标到某集 + 待写回条。 */
  async nodes(u: string, subject: number): Promise<ViewNode[]> {
    const st = this.svc.status(u);
    if (!st.linked) return [ui.banner("primary", "连接 Bangumi 后可以在这里标记看过的集。", { title: "还没连接", action: ui.action("home", "去连接", { tone: "primary" }) })];
    let eps: BgmEp[];
    try {
      eps = (await this.svc.episodes(u, subject)).data;
    } catch (e) {
      if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return [ui.banner("danger", "Bangumi 授权失效了, 回番剧记录断开后重新连接。", { title: "需要重新连接" })];
      if (e instanceof ApiFail) return [ui.banner("danger", `读不到集数: ${e.message}`, { title: "bgm.tv 出错", action: ui.action("detail", "重试", { args: { subject } }) })];
      throw e;
    }
    const pend = new Map(this.pending(u, subject).map((p) => [p.ep, p]));
    const cells = epCells(subject, eps, pend, todayCn(this.now()));
    const seen = cells.filter((c) => c.on).length;
    const shown = epWindow(cells);
    const part = shown.length < cells.length ? ` · 只显示第 ${shown[0]!.label} 到 ${shown.at(-1)!.label} 话, 其余用下面标到第几集` : "";
    const out: ViewNode[] = [];
    if (pend.size) out.push(ui.banner("warning", `${pend.size} 集的状态先记在本地, 还没写回 bgm.tv。${epNote(this.svc, u, [...pend.values()])}`, { title: "待写回", action: ui.action(CALL.sync, "重试写回", { args: { subject } }) }));
    out.push(ui.grid(shown, { key: GRID_KEY, title: `正片 ${eps.length} 集`, note: `看过 ${seen}${pend.size ? ` · ${pend.size} 集待写回` : ""}${part}`, empty: "bgm.tv 上这部番还没有正片集数", menu: epMenu(subject) }));
    if (eps.length) {
      const field = { name: "upto", label: "标看过到第几集", type: "number" as const, placeholder: String(Math.min(eps.length, seen + 1)) };
      out.push(ui.form("upto", [field], [ui.action(CALL.upto, "标到这集", { args: { subject } })], false, "标看过到第几集…"));
    }
    return out;
  }

  /** 集数段的动作: 写不上不报错 (待写留着, 重取后卡上显示待写回); 授权失效给提示。 */
  async act(u: string, call: string, args: ViewArgs): Promise<ViewReply> {
    const subject = num(args.subject);
    if (!subject) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少条目");
    try {
      if (call === CALL.mark) {
        const ep = epOf(args);
        if (!ep || typeof args.done !== "boolean") throw new ApiFail(400, CODE_BAD_REQUEST, "缺少集或状态");
        const type = typeof args.type === "number" && [EP_NONE, EP_WISH, EP_WATCHED, EP_DROP].includes(args.type) ? args.type : undefined;
        const ok = await this.mark(u, subject, ep, args.done, type);
        const word = type === EP_WISH ? "想看" : type === EP_DROP ? "抛弃" : args.done ? "看过" : "没看";
        return { toast: ok ? `已标成${word}` : "先记在本地, bgm.tv 没写上, 可以重试写回" };
      }
      if (call === CALL.talk) {
        const ep = epOf(args);
        if (!ep) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少集");
        return { go: `https://bgm.tv/ep/${ep}` };
      }
      if (call === CALL.upto) {
        const n = Number(args.upto);
        if (!Number.isInteger(n) || n <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "填要标到第几集 (正整数)");
        const r = await this.svc.progress(u, subject, n);
        return { toast: r.synced ? `已标看过到第 ${n} 集` : `先记在本地, bgm.tv 没写上 (${r.error ?? ""}), 可以重试写回` };
      }
      if (call === CALL.sync) {
        const left = (await this.sync(u, subject)) + (await this.svc.retryAll(u)).filter((p) => !p.synced).length;
        return { toast: left ? `还有 ${left} 条没写上, 稍后再试` : "已写回 bgm.tv" };
      }
      throw new ApiFail(400, CODE_BAD_REQUEST, `没有这个动作: ${call}`);
    } catch (e) {
      if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return { toast: RELINK };
      throw e;
    }
  }
}

/**
 * 剧集格 (#2204, 学 Animeko): 看过 on (浅主色底 + ✓), 第一格没看且已播的是下一话 next (描边), 已播没看普通格,
 * 未播 dim (虚线, 不给动作); 右下角是讨论数。点格子标看过到这一话 (前面的一起标), 看过的点了标回没看。
 */
export function epCells(subject: number, eps: readonly BgmEp[], pend: ReadonlyMap<number, EpPending>, today: string): ViewGridCell[] {
  let nextSet = false;
  return eps.map((e, i) => {
    const p = pend.get(e.id);
    const { done, unaired } = epState(e, p, today);
    const next = !done && !unaired && !nextSet;
    if (next) nextSet = true;
    const name = `第 ${labelOf(e)} 话`;
    const state = `${done ? "看过" : unaired ? `${e.air} 放送` : next ? "下一话" : "已播没看"}${p ? " · 待写回" : ""}${e.comments ? ` · ${e.comments} 条讨论` : ""}`;
    const cell: ViewGridCell = { id: String(e.id), label: labelOf(e), note: `${name} · ${state}` };
    if (done) cell.on = true;
    if (next) cell.next = true;
    if (p) cell.tone = "warning";
    if (unaired) cell.dim = true;
    if (e.comments) cell.count = countText(e.comments);
    if (!unaired) cell.action = done ? ui.action(CALL.mark, `${name}标成没看`, { args: { subject, ep: e.id, done: false } }) : ui.action(CALL.upto, `标看过到${name}`, { args: { subject, upto: i + 1 } });
    return cell;
  });
}

/** 集数超过协议上限 (#2271) 时只给 MAX_VIEW_LIST 格: 从第一格没看的起, 靠近末尾时往前补满。 */
export function epWindow(cells: ViewGridCell[]): ViewGridCell[] {
  if (cells.length <= MAX_VIEW_LIST) return cells;
  const first = cells.findIndex((c) => !c.on);
  const start = Math.min(first < 0 ? cells.length : first, cells.length - MAX_VIEW_LIST);
  return cells.slice(start, start + MAX_VIEW_LIST);
}

/** 长按 / 右键一格的菜单 (#2204): 执行时带上 cell (章节 id)。 */
export const epMenu = (subject: number) => [
  ui.action(CALL.mark, "只标这一话看过", { args: { subject, done: true, type: EP_WATCHED } }),
  ui.action(CALL.mark, "想看这一话", { args: { subject, done: false, type: EP_WISH } }),
  ui.action(CALL.mark, "抛弃这一话", { args: { subject, done: false, type: EP_DROP } }),
  ui.action(CALL.mark, "标成没看", { args: { subject, done: false, type: EP_NONE } }),
  ui.action(CALL.talk, "打开讨论", { args: { subject } }),
];
