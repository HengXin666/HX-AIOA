import { DOMAIN_TARGET_PREFIX, checkPlace, projectOfChat, selfOwnerOf, type ChatPlace, type Domain, type NotifyMode } from "@hx-aioa/protocol";
import { randomSecret, sha256 } from "../auth";
import { PROJECT_INVITE_PREFIX } from "./constants";
import { snapGet, snapPut } from "../schema";
import { PLACE_SNAP, placeChanged, placeGen, projectTables } from "./schema";

type DomainRow = { id: string; project: string; name: string; ord: number; icon: string | null };
type PlaceRow = { channel: string; project: string; domain: string | null; ord: number };
type InviteRow = { project: string; expires: number; uses: number; max: number };
export type ProjectInviteCheck = { project: string } | "missing" | "expired";

const toDomain = (r: DomainRow): Domain => ({ id: r.id, project: r.project, name: r.name, ord: r.ord, ...(r.icon ? { icon: r.icon } : {}) });
const toPlace = (r: PlaceRow): ChatPlace => ({ channel: r.channel, project: r.project, ...(r.domain ? { domain: r.domain } : {}), ord: r.ord });
// SQLite 一条语句的绑定参数有上限, 按批查
const NOTIFY_BATCH = 90;
const marks = (n: number) => Array.from({ length: n }, () => "?").join(", ");

// 域, 群位置与项目邀请 (#259)
export class PlaceStore {
  constructor(protected readonly sql: SqlStorage) {
    projectTables(sql);
  }

  // 群位置整表放内存 (#1281): 原来按频道, 按项目每个请求各查好几遍; 表只有几十行, 结构写入 (placeGen) 后才重读
  private rows: { gen: number; all: ChatPlace[] } | null = null;

  private all(): ChatPlace[] {
    const gen = placeGen(this.sql);
    if (this.rows?.gen === gen) return this.rows.all;
    // 冷唤醒 (#1995): 先读整份快照 1 行; 没有 (从没算过, 或群位置结构写过已作废) 才整表读, 读完写回
    let rows = snapGet(this.sql, PLACE_SNAP, Array.isArray) as PlaceRow[] | null;
    if (!rows) snapPut(this.sql, PLACE_SNAP, (rows = this.sql.exec<PlaceRow>("SELECT * FROM chat_place ORDER BY ord, channel").toArray().map((r) => ({ ...r }))));
    this.rows = { gen, all: rows.map(toPlace) };
    return this.rows.all;
  }

  protected wrote(n: number): boolean {
    if (n) placeChanged(this.sql);
    return n > 0;
  }

  /** 群放进项目 (不带域); 单聊与账号自己的通知群不收, 已有位置的不动。 */
  place(channel: string, project: string, ord: number): boolean {
    if (selfOwnerOf(channel) || checkPlace({ channel, project }, () => undefined)) return false;
    return this.wrote(this.sql.exec("INSERT INTO chat_place (channel, project, domain, ord) VALUES (?, ?, NULL, ?) ON CONFLICT DO NOTHING", channel, project, ord).rowsWritten);
  }

  /** 群所在项目: 单聊归私聊项目, 没有位置的是未归类 (null)。 */
  projectOf(channel: string): string | null {
    return projectOfChat(channel, this.placeOf(channel) ?? undefined);
  }

  // 单群查 (#21443): 整表副本没装时按群单查并记住, 冷唤醒判一个群的范围读 1 行, 不整表读; 结构写入 (placeGen) 后作废
  private one: { gen: number; by: Map<string, ChatPlace | null> } | null = null;

  placeOf(channel: string): ChatPlace | null {
    const gen = placeGen(this.sql);
    let p: ChatPlace | null | undefined;
    if (this.rows?.gen === gen) p = this.rows.all.find((x) => x.channel === channel) ?? null;
    else {
      if (this.one?.gen !== gen) this.one = { gen, by: new Map() };
      p = this.one.by.get(channel);
      if (p === undefined) {
        const r = this.sql.exec<PlaceRow>("SELECT * FROM chat_place WHERE channel = ?", channel).toArray()[0];
        p = r ? toPlace(r) : null;
        this.one.by.set(channel, p);
      }
    }
    return p ? { ...p } : null;
  }

  places(projects: readonly string[]): ChatPlace[] {
    if (!projects.length) return [];
    const want = new Set(projects);
    return this.all().filter((p) => want.has(p.project)).map((p) => ({ ...p }));
  }

  /** 放到某处 (已有位置就挪过去); 校验由调用方先做。 */
  setPlace(p: ChatPlace): void {
    this.wrote(this.sql.exec("INSERT INTO chat_place (channel, project, domain, ord) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET project = excluded.project, domain = excluded.domain, ord = excluded.ord", p.channel, p.project, p.domain ?? null, p.ord).rowsWritten);
  }

  unplace(channel: string): boolean {
    return this.wrote(this.sql.exec("DELETE FROM chat_place WHERE channel = ?", channel).rowsWritten);
  }

  nextPlaceOrd(project: string): number {
    return (this.sql.exec<{ n: number | null }>("SELECT MAX(ord) AS n FROM chat_place WHERE project = ?", project).one().n ?? -1) + 1;
  }

  domain(id: string): Domain | null {
    const r = this.sql.exec<DomainRow>("SELECT id, project, name, ord, icon FROM domain WHERE id = ?", id).toArray()[0];
    return r ? toDomain(r) : null;
  }

  domains(projects: readonly string[]): Domain[] {
    if (!projects.length) return [];
    return this.sql.exec<DomainRow>(`SELECT id, project, name, ord, icon FROM domain WHERE project IN (${marks(projects.length)}) ORDER BY ord, id`, ...projects).toArray().map(toDomain);
  }

  createDomain(d: Omit<Domain, "ord" | "icon">): Domain {
    const ord = (this.sql.exec<{ n: number | null }>("SELECT MAX(ord) AS n FROM domain WHERE project = ?", d.project).one().n ?? -1) + 1;
    this.sql.exec("INSERT INTO domain (id, project, name, ord) VALUES (?, ?, ?, ?)", d.id, d.project, d.name, ord);
    return { ...d, ord };
  }

  // icon: undefined 不动, null 清掉
  patchDomain(id: string, p: Partial<Pick<Domain, "name" | "ord">> & { icon?: string | null }): void {
    const cur = this.domain(id);
    const icon = p.icon === undefined ? (cur?.icon ?? null) : p.icon;
    if (cur) this.sql.exec("UPDATE domain SET name = ?, ord = ?, icon = ? WHERE id = ?", p.name ?? cur.name, p.ord ?? cur.ord, icon, id);
  }

  /** 删域: 它的群平铺到项目下, 域的提醒设置一并删。 */
  deleteDomain(id: string): void {
    this.wrote(this.sql.exec("UPDATE chat_place SET domain = NULL WHERE domain = ?", id).rowsWritten);
    this.sql.exec("DELETE FROM notify_pref WHERE target = ?", DOMAIN_TARGET_PREFIX + id);
    this.sql.exec("DELETE FROM domain WHERE id = ?", id);
  }

  /** 删项目时: 域, 邀请与位置全清, 返回原来在里面的群。 */
  protected dropPlaces(project: string): string[] {
    const chats = this.places([project]).map((p) => p.channel);
    for (const d of this.domains([project])) this.deleteDomain(d.id);
    this.wrote(this.sql.exec("DELETE FROM chat_place WHERE project = ?", project).rowsWritten);
    this.sql.exec("DELETE FROM project_invite WHERE project = ?", project);
    return chats;
  }

  notifyMode(uid: string, target: string): NotifyMode | undefined {
    return this.sql.exec<{ mode: NotifyMode }>("SELECT mode FROM notify_pref WHERE uid = ? AND target = ?", uid, target).toArray()[0]?.mode;
  }

  /** 设提醒, mode 为 null 时删掉跟上一级; 返回有没有变。 */
  setNotify(uid: string, target: string, mode: NotifyMode | null): boolean {
    if (this.notifyMode(uid, target) === (mode ?? undefined)) return false;
    if (mode) this.sql.exec("INSERT INTO notify_pref (uid, target, mode) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET mode = excluded.mode", uid, target, mode);
    else this.sql.exec("DELETE FROM notify_pref WHERE uid = ? AND target = ?", uid, target);
    return true;
  }

  /** 这些目标上所有人的提醒 (域迁项目 #2541 下放 d:<域> 用), 目标多时分批查。 */
  notifyRows(targets: readonly string[]): { uid: string; target: string; mode: NotifyMode }[] {
    const out: { uid: string; target: string; mode: NotifyMode }[] = [];
    for (let i = 0; i < targets.length; i += NOTIFY_BATCH) {
      const part = targets.slice(i, i + NOTIFY_BATCH);
      out.push(...this.sql.exec<{ uid: string; target: string; mode: NotifyMode }>(`SELECT uid, target, mode FROM notify_pref WHERE target IN (${marks(part.length)}) ORDER BY uid, target`, ...part).toArray().map((r) => ({ ...r })));
    }
    return out;
  }

  /** 我的全部提醒设置拼成一串, 进 GET /chats 的 ETag。 */
  notifyTag(uid: string): string {
    return this.sql.exec<{ target: string; mode: string }>("SELECT target, mode FROM notify_pref WHERE uid = ? ORDER BY target", uid).toArray().map((r) => `${r.target}=${r.mode}`).join(",");
  }

  async createInvite(project: string, ttlMs: number, max: number, now = Date.now()): Promise<{ code: string; expires: number }> {
    const code = randomSecret(PROJECT_INVITE_PREFIX);
    const expires = now + ttlMs;
    this.sql.exec("DELETE FROM project_invite WHERE expires <= ?", now);
    this.sql.exec("INSERT INTO project_invite (hash, project, expires, uses, max) VALUES (?, ?, ?, 0, ?)", await sha256(code), project, expires, max);
    return { code, expires };
  }

  async checkInvite(code: string, now = Date.now()): Promise<ProjectInviteCheck> {
    const r = this.sql.exec<InviteRow>("SELECT project, expires, uses, max FROM project_invite WHERE hash = ?", await sha256(code)).toArray()[0];
    if (!r) return "missing";
    return r.expires <= now || r.uses >= r.max ? "expired" : { project: r.project };
  }

  async useInvite(code: string): Promise<void> {
    this.sql.exec("UPDATE project_invite SET uses = uses + 1 WHERE hash = ?", await sha256(code));
  }
}
