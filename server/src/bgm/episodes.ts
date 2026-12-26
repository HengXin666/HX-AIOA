import { BGM_CODE_BAD_TOKEN, BGM_CODE_UNLINKED, type ViewNode, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { BgmError } from "./client";
import { API, EP_WATCHED } from "./constants";
import type { BgmEp } from "./model";
import type { BgmService } from "./service";

// 详情集数格子与单集状态 (#942): 一集一格, 看过高亮, 点一集切换看过 / 没看, 也能一次标看过到某集;
// 写回 bgm 前先记本地待写 (按账号与章节 id 一行), 写上才清, 失败留着可重试, 授权失效不丢; 未连接只给引导连接
export const EP_CALL = "ep.";
const CALL = { mark: "ep.mark", upto: "ep.upto", sync: "ep.sync" } as const;
const EP_NONE = 0;
const MAX_LABEL = 4;
const CN_OFFSET = 8 * 3_600_000;
const RELINK = "Bangumi 授权失效了, 改动先记在本地; 回番剧记录断开后重新连接, 再点重试写回";

export type EpPending = { subject: number; ep: number; type: number; at: number; error: string };

/** 东八区今天 (bgm 放送日按东八区), 形如 2026-12-22, 与 airdate 直接比字符串。 */
const todayCn = (now: number) => new Date(now + CN_OFFSET).toISOString().slice(0, 10);
const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0);
const labelOf = (e: BgmEp) => {
  const s = Number.isInteger(e.sort) ? String(e.sort) : e.sort.toFixed(1);
  return [...s].length > MAX_LABEL ? `#${[...s].slice(-3).join("")}` : s;
};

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
      await this.svc.bgm.call(`${API}/v0/users/-/collections/-/episodes/${p.ep}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: p.type }) }, t.token, true);
      this.drop(u, p.ep, p.type);
      this.svc.store.dropCollections(u);
      return true;
    } catch (e) {
      if (!(e instanceof BgmError)) throw e;
      this.put(u, { ...p, error: e.message });
      if (e.status === 401) throw new ApiFail(400, BGM_CODE_BAD_TOKEN, RELINK);
      return false;
    }
  }

  /** 点一集: 先记本地待写再写回; 回 true 是写上了。 */
  async mark(u: string, subject: number, ep: number, done: boolean): Promise<boolean> {
    if (!this.svc.store.link(u)) throw new ApiFail(400, BGM_CODE_UNLINKED, "还没连接 bgm.tv");
    const p = { subject, ep, type: done ? EP_WATCHED : EP_NONE, at: this.now(), error: "" };
    this.put(u, p);
    return this.flush(u, p);
  }

  /** 重试这部 (不给就全部) 的待写; 回还没写上的条数。 */
  async sync(u: string, subject?: number): Promise<number> {
    let left = 0;
    for (const p of this.pending(u, subject)) if (!(await this.flush(u, p))) left++;
    return left;
  }

  /** 详情页的集数段: 未连接给引导连接; 读不到给说清原因的错误条; 否则格子 + 批量标到某集 + 待写回条。 */
  async nodes(u: string, subject: number): Promise<ViewNode[]> {
    const st = this.svc.status(u);
    if (!st.linked) return [ui.banner("primary", "连接 Bangumi 后可以在这里标记看过的集。", { title: "还没连接", action: ui.action("home", "去连接", { tone: "primary" }) })];
    let eps: BgmEp[];
    try {
      eps = await this.svc.bgm.episodes((await this.svc.token(u)).token, subject);
    } catch (e) {
      if (e instanceof BgmError && e.status === 401) return [ui.banner("danger", "Bangumi 授权失效了, 回番剧记录断开后重新连接。", { title: "需要重新连接" })];
      if (e instanceof BgmError) return [ui.banner("danger", `读不到集数: ${e.message}`, { title: "bgm.tv 出错", action: ui.action("detail", "重试", { args: { subject } }) })];
      throw e;
    }
    const pend = new Map(this.pending(u, subject).map((p) => [p.ep, p]));
    const today = todayCn(this.now());
    let seen = 0;
    const cells = eps.map((e) => {
      const p = pend.get(e.id);
      const done = p ? p.type === EP_WATCHED : e.done;
      if (done) seen++;
      const unaired = !done && !!e.air && e.air > today;
      const state = `${done ? "看过" : "没看"}${p ? " · 待写回" : ""}${unaired ? ` · ${e.air} 放送` : ""}`;
      return {
        id: String(e.id),
        label: labelOf(e),
        ...(done ? { on: true } : {}),
        ...(p ? { tone: "warning" as const } : {}),
        ...(unaired ? { dim: true } : {}),
        note: `第 ${labelOf(e)} 集 · ${state}`,
        action: ui.action(CALL.mark, done ? `第 ${labelOf(e)} 集标成没看` : `第 ${labelOf(e)} 集标成看过`, { args: { subject, ep: e.id, done: !done } }),
      };
    });
    const out: ViewNode[] = [];
    if (pend.size) out.push(ui.banner("warning", `${pend.size} 集的状态先记在本地, 还没写回 bgm.tv。${[...pend.values()].find((p) => p.error)?.error ?? ""}`, { title: "待写回", action: ui.action(CALL.sync, "重试写回", { args: { subject } }) }));
    out.push(ui.grid(cells, { title: `正片 ${eps.length} 集`, note: `看过 ${seen}${pend.size ? ` · ${pend.size} 集待写回` : ""}`, empty: "bgm.tv 上这部番还没有正片集数" }));
    if (eps.length) {
      const field = { name: "upto", label: "标看过到第几集", type: "number" as const, placeholder: String(Math.min(eps.length, seen + 1)) };
      out.push(ui.form("upto", [field], [ui.action(CALL.upto, "标到这集", { args: { subject } })]));
    }
    return out;
  }

  /** 集数段的动作: 写不上不报错 (待写留着, 重取后卡上显示待写回); 授权失效给提示。 */
  async act(u: string, call: string, args: ViewArgs): Promise<ViewReply> {
    const subject = num(args.subject);
    if (!subject) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少条目");
    try {
      if (call === CALL.mark) {
        const ep = num(args.ep);
        if (!ep || typeof args.done !== "boolean") throw new ApiFail(400, CODE_BAD_REQUEST, "缺少集或状态");
        const ok = await this.mark(u, subject, ep, args.done);
        return { toast: ok ? (args.done ? "已标成看过" : "已标成没看") : "先记在本地, bgm.tv 没写上, 可以重试写回" };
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
