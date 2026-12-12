import {
  HXOA_ACTIVITY_OLD,
  HXOA_KIND_ADMIN,
  HXOA_KIND_AGENT,
  HXOA_MAX_CONNS,
  hxoaParentDir,
  parseHxoaActivity,
  type HxoaActivity,
  type HxoaBrowse,
  type HxoaConn,
  type HxoaConnInput,
  type HxoaHello,
  type HxoaNewHome,
  type HxoaNewToken,
  type HxoaState,
  type HxoaToken,
  type HxoaWorker,
  type HxoaWorkspace,
  type HxoaWsInput,
  type HxoaWsPatch,
} from "@hx-aioa/protocol";
import type { Env } from "../env";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { hxoaNet } from "./net";

export const HXOA_CODE = "hxoa";
// 活动接口不存在: hxoa 低于 HXOA_ACTIVITY_SINCE
export const HXOA_OLD_CODE = "hxoa_old";
const NO_CONN = "没有这条 hxoa 接入";
const NO_SECRET = "hxoa 建了连接令牌却没回 id 或密钥";
export type HxoaIssued = { id: string; secret: string; base: string };

/** 连不上 hxoa 本身 (网络错误, 隧道 5xx): 和 hxoa 回了错误区分开, 断线提醒只认它。code 仍是 hxoa。 */
export class HxoaDown extends ApiFail {
  constructor(text: string) {
    super(502, HXOA_CODE, text);
  }
}
// 断线状态: since 是第一次连不上的时刻, sent 表示已提醒过
export type HxoaDownState = { since: number; sent: boolean };
// 连不上的 hxoa 不拖慢列表
const HELLO_MS = 5000;
const DEFAULT_MS = 20_000;
// 合并要跑 git, 多等一会儿
const MERGE_MS = 60_000;
const ID_BYTES = 6;
const ADMIN = "/v1/admin";
const LEGACY = "这是旧版存的工作区令牌, 管不了工作区。请删掉, 在 hxoa 面板 远程管理 里建管理令牌后重新接入 (需要 hxoa 2.4.1+)";

type Row = { id: string; name: string; base: string; token: string; at: number; kind: string; watch: number; down_at: number; down_sent: number };
// 不连 hxoa 的接入列表 (活动页每几秒一刷, 不再逐台 hello); watch 为关键节点提醒是否开着
export type HxoaConnRow = { id: string; name: string; kind: string; watch: boolean; down?: HxoaDownState };
const COLS = "id, name, base, token, at, kind, watch, down_at, down_sent";
type Obj = Record<string, unknown>;

const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const str = (o: Obj, k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
const num = (o: Obj, k: string) => (typeof o[k] === "number" ? (o[k] as number) : 0);
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});
const SECRET_KEY = "secret";

/** hxoad 的 state 与建令牌回应带连接令牌密钥 (tokView 内嵌 Token); 收到就原地删掉, 之后的存, 记, 回都碰不到。 */
export function dropSecrets<T>(v: T): T {
  if (Array.isArray(v)) v.forEach(dropSecrets);
  else if (typeof v === "object" && v !== null) {
    delete (v as Obj)[SECRET_KEY];
    Object.values(v as Obj).forEach(dropSecrets);
  }
  return v;
}
// hxoa 的零值时间是 0001-01-01, 当作没有
const time = (o: Obj, k: string) => (str(o, k) && !str(o, k).startsWith("0001") ? { [k === "last_seen" ? "lastSeen" : k]: str(o, k) } : {});

function worker(v: unknown): HxoaWorker | undefined {
  if (v === undefined || v === null) return undefined;
  const w = obj(v);
  const dirty = Array.isArray(w.dirty) ? w.dirty.filter((d): d is string => typeof d === "string") : [];
  return { exists: w.exists === true, branch: str(w, "branch"), ...(str(w, "ahead") ? { ahead: str(w, "ahead") } : {}), ...(str(w, "behind") ? { behind: str(w, "behind") } : {}), ...(dirty.length ? { dirty } : {}) };
}

/** 连接令牌只留展示用字段 (白名单), 密钥在 call 收到时已删。 */
export function toToken(v: unknown): HxoaToken {
  const t = obj(v);
  const w = worker(t.worker);
  return { id: str(t, "id"), label: str(t, "label"), online: t.online === true, ...time(t, "last_seen"), ...(str(t, "last_ip") ? { lastIp: str(t, "last_ip") } : {}), ops: num(t, "ops"), ...(w ? { worker: w } : {}), ...(str(t, "home") ? { home: str(t, "home") } : {}), ...(t.auto === true ? { auto: true } : {}) };
}

export function toState(v: Obj): HxoaState {
  const ws = Array.isArray(v.workspaces) ? v.workspaces : [];
  const tun = obj(v.tunnel);
  return {
    server: str(v, "server"),
    publicUrl: str(v, "public_url"),
    ...(str(tun, "mode") ? { tunnel: { mode: str(tun, "mode"), state: str(tun, "state"), ...(str(tun, "url") ? { url: str(tun, "url") } : {}), ...(str(tun, "error") ? { error: str(tun, "error") } : {}) } } : {}),
    workspaces: ws.map((raw): HxoaWorkspace => {
      const w = obj(raw);
      return {
        id: str(w, "id"),
        name: str(w, "name"),
        path: str(w, "path"),
        workers: w.workers === true,
        exec: w.exec === true,
        git: w.git === true,
        ...(str(w, "branch") ? { branch: str(w, "branch") } : {}),
        ...(str(w, "home") ? { home: str(w, "home") } : {}),
        ...(w.home_lib === true ? { homeLib: true } : {}),
        online: num(w, "online"),
        tokens: (Array.isArray(w.tokens) ? w.tokens : []).map(toToken),
      };
    }),
  };
}

/**
 * 建表与迁移, 插件服务第一次建时跑一次: #104 旧行是工作区令牌 (agent), 新行是管理令牌 (admin);
 * #200 起按账号独享, 加 u 列, 之前的行 (只有主人在用) 归到主人名下。
 */
export function setupHxoa(sql: SqlStorage, owner: string): void {
  sql.exec("CREATE TABLE IF NOT EXISTS hxoa_conn (id TEXT PRIMARY KEY, name TEXT NOT NULL, base TEXT NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL)");
  const cols = sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('hxoa_conn')").toArray();
  if (!cols.some((c) => c.name === "kind")) sql.exec(`ALTER TABLE hxoa_conn ADD COLUMN kind TEXT NOT NULL DEFAULT '${HXOA_KIND_AGENT}'`);
  // 活动提醒默认开, 每条接入可以单独关
  if (!cols.some((c) => c.name === "watch")) sql.exec("ALTER TABLE hxoa_conn ADD COLUMN watch INTEGER NOT NULL DEFAULT 1");
  // 断线开始时刻与是否提醒过, 只在断开 / 提醒 / 恢复时写, 休眠醒来也接得上
  if (!cols.some((c) => c.name === "down_at")) sql.exec("ALTER TABLE hxoa_conn ADD COLUMN down_at INTEGER NOT NULL DEFAULT 0");
  if (!cols.some((c) => c.name === "down_sent")) sql.exec("ALTER TABLE hxoa_conn ADD COLUMN down_sent INTEGER NOT NULL DEFAULT 0");
  if (cols.some((c) => c.name === "u")) return;
  sql.exec("ALTER TABLE hxoa_conn ADD COLUMN u TEXT NOT NULL DEFAULT ''");
  sql.exec("UPDATE hxoa_conn SET u = ? WHERE u = ''", owner);
}

/** 一个账号的 hxoa 管理 (#200 起按账号独享): 每条 = 名字 + 服务地址 + 管理令牌 (密文); 操作都由服务端带令牌转给 hxoa 的 /v1/admin/*。 */
export class HxoaService {
  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    readonly uid: string,
    private readonly net: typeof fetch = hxoaNet.fetch,
  ) {}

  private get secret(): string {
    return this.env.TOKEN_SECRET || this.env.AUTH_TOKEN;
  }

  private rows(): Row[] {
    return this.sql.exec<Row>(`SELECT ${COLS} FROM hxoa_conn WHERE u = ? ORDER BY at`, this.uid).toArray();
  }

  private row(id: string): Row {
    const r = this.sql.exec<Row>(`SELECT ${COLS} FROM hxoa_conn WHERE id = ? AND u = ?`, id, this.uid).toArray()[0];
    if (!r) throw new ApiFail(404, "not_found", NO_CONN);
    if (r.kind !== HXOA_KIND_ADMIN) throw new ApiFail(409, HXOA_CODE, LEGACY);
    return r;
  }

  /** 带管理令牌调 hxoa; hxoa 的错误 ({error}) 原样带回, 401 说明管理令牌被删了。secret: 只有经映射建连接令牌那一处要密钥, 成功回应才留, 调用方当场加密。 */
  private async call(base: string, token: string, method: string, path: string, init: { body?: unknown; ms?: number; secret?: boolean } = {}): Promise<Obj> {
    let res: Response;
    try {
      res = await this.net(base + ADMIN + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(init.ms ?? DEFAULT_MS),
      });
    } catch (e) {
      throw new HxoaDown(`连不上 hxoa: ${e instanceof Error ? e.message : String(e)}`);
    }
    const text = await res.text();
    let body: Obj | null = null;
    try {
      body = text ? (JSON.parse(text) as Obj) : null;
    } catch {
      body = null;
    }
    const failed = !res.ok || !body || body.ok === false;
    if (body && (failed || !init.secret)) dropSecrets(body);
    if (failed || !body) {
      // 原文可能带密钥, 解析得了就只用删过密钥的那份
      const msg = body && typeof body.error === "string" ? body.error : (body ? JSON.stringify(body) : text).slice(0, 200);
      const hint = res.status === 404 && !body ? " (hxoa 版本低于 2.4.1?)" : "";
      if (res.status >= 500 && !body) throw new HxoaDown(`连不上 hxoa: ${res.status} ${text.slice(0, 80)}`);
      throw new ApiFail([400, 401, 403, 404, 409, 429].includes(res.status) ? res.status : 502, HXOA_CODE, `hxoa ${res.status}: ${msg}${hint}`);
    }
    return body;
  }

  private async go(id: string, method: string, path: string, init?: { body?: unknown; ms?: number }): Promise<Obj> {
    const r = this.row(id);
    return this.call(r.base, await unseal(this.secret, r.token), method, path, init);
  }

  private async hello(base: string, token: string): Promise<HxoaHello> {
    const h = await this.call(base, token, "GET", "/hello", { ms: HELLO_MS });
    return { server: str(h, "server"), admin: str(h, "admin"), publicUrl: str(h, "public_url") };
  }

  /** 全部接入, 并行打一次 hello 看在不在线; 旧版工作区令牌不去连, 直接提示重接。 */
  async list(): Promise<HxoaConn[]> {
    return Promise.all(
      this.rows().map(async (r): Promise<HxoaConn> => {
        const c: HxoaConn = { id: r.id, name: r.name, base: r.base, at: r.at, kind: r.kind };
        if (r.kind !== HXOA_KIND_ADMIN) return { ...c, error: LEGACY };
        try {
          return { ...c, hello: await this.hello(r.base, await unseal(this.secret, r.token)) };
        } catch (e) {
          return { ...c, error: e instanceof Error ? e.message : String(e) };
        }
      }),
    );
  }

  /** 新接入: 先 hello 验证管理令牌能用, 再加密落库。 */
  async add(input: HxoaConnInput, now = Date.now()): Promise<HxoaConn> {
    if (this.rows().length >= HXOA_MAX_CONNS) throw new ApiFail(400, "bad_request", `最多 ${HXOA_MAX_CONNS} 条接入`);
    const hello = await this.hello(input.base, input.token);
    const id = hex(ID_BYTES);
    this.sql.exec("INSERT INTO hxoa_conn (id, name, base, token, at, kind, u) VALUES (?, ?, ?, ?, ?, ?, ?)", id, input.name, input.base, await seal(this.secret, input.token), now, HXOA_KIND_ADMIN, this.uid);
    return { id, name: input.name, base: input.base, at: now, kind: HXOA_KIND_ADMIN, hello };
  }

  /** 接入列表, 只读本地表不连 hxoa。 */
  conns(): HxoaConnRow[] {
    return this.rows().map((r) => ({ id: r.id, name: r.name, kind: r.kind, watch: r.watch !== 0, ...(r.down_at ? { down: { since: r.down_at, sent: r.down_sent !== 0 } } : {}) }));
  }

  private downOf(id: string): HxoaDownState | null {
    const r = this.sql.exec<{ down_at: number; down_sent: number }>("SELECT down_at, down_sent FROM hxoa_conn WHERE id = ? AND u = ?", id, this.uid).toArray()[0];
    return r?.down_at ? { since: r.down_at, sent: r.down_sent !== 0 } : null;
  }

  /** 这次连不上: 第一次记下时刻 (只写这一次), 返回断线状态。 */
  markDown(id: string, now = Date.now()): HxoaDownState {
    const cur = this.downOf(id);
    if (cur) return cur;
    this.sql.exec("UPDATE hxoa_conn SET down_at = ?, down_sent = 0 WHERE id = ? AND u = ?", now, id, this.uid);
    return { since: now, sent: false };
  }

  markDownSent(id: string): void {
    this.sql.exec("UPDATE hxoa_conn SET down_sent = 1 WHERE id = ? AND u = ?", id, this.uid);
  }

  /** 又连上了: 清掉断线状态, 返回清掉前的; keepSent 时提醒过的留给提醒器去发 "已恢复"。 */
  markUp(id: string, keepSent = false): HxoaDownState | null {
    const cur = this.downOf(id);
    if (!cur || (keepSent && cur.sent)) return null;
    this.sql.exec("UPDATE hxoa_conn SET down_at = 0, down_sent = 0 WHERE id = ? AND u = ?", id, this.uid);
    return cur;
  }

  /** 关键节点提醒的开关 (每条接入)。 */
  setWatch(id: string, on: boolean): void {
    if (!this.sql.exec("UPDATE hxoa_conn SET watch = ? WHERE id = ? AND u = ?", on ? 1 : 0, id, this.uid).rowsWritten) throw new ApiFail(404, "not_found", NO_CONN);
  }

  /** 这台 hxoa 的实时活动; 没有这个接口 (404) 说明 hxoa 太老, 格式不合契约时报 502。 */
  async activity(id: string): Promise<HxoaActivity> {
    let raw: Obj;
    try {
      raw = await this.go(id, "GET", "/activity", { ms: HELLO_MS });
    } catch (e) {
      if (e instanceof ApiFail && e.status === 404 && e.code === HXOA_CODE) throw new ApiFail(404, HXOA_OLD_CODE, HXOA_ACTIVITY_OLD);
      throw e;
    }
    const a = parseHxoaActivity(raw);
    if (typeof a === "string") throw new ApiFail(502, HXOA_CODE, `hxoa 活动格式不对: ${a}`);
    return a;
  }

  rename(id: string, name: string): void {
    if (!this.sql.exec("SELECT id FROM hxoa_conn WHERE id = ? AND u = ?", id, this.uid).toArray().length) throw new ApiFail(404, "not_found", NO_CONN);
    this.sql.exec("UPDATE hxoa_conn SET name = ? WHERE id = ? AND u = ?", name, id, this.uid);
  }

  /** 删掉接入 (只删 AIOA 这边的记录; 管理令牌要在 hxoa 面板删)。旧版行也能删。 */
  remove(id: string): boolean {
    return this.sql.exec("DELETE FROM hxoa_conn WHERE id = ? AND u = ?", id, this.uid).rowsWritten > 0;
  }

  purge(): number {
    return this.sql.exec("DELETE FROM hxoa_conn WHERE u = ?", this.uid).rowsWritten;
  }

  async state(id: string): Promise<HxoaState> {
    return toState(await this.go(id, "GET", "/state"));
  }

  async browse(id: string, path: string): Promise<HxoaBrowse> {
    const b = await this.go(id, "GET", `/browse?${new URLSearchParams({ path })}`);
    return { path: str(b, "path"), parent: str(b, "parent"), dirs: Array.isArray(b.dirs) ? b.dirs.filter((d): d is string => typeof d === "string") : [], git: b.git === true };
  }

  async mkdir(id: string, parent: string, name: string): Promise<{ path: string }> {
    return { path: str(await this.go(id, "POST", "/mkdir", { body: { parent, name } }), "path") };
  }

  async addWorkspace(id: string, input: HxoaWsInput): Promise<{ id: string }> {
    const { homeLib, ...rest } = input;
    const b = await this.go(id, "POST", "/workspaces", { body: { ...rest, ...(homeLib ? { home_lib: true } : {}) } });
    return { id: str(obj(b.workspace), "id") };
  }

  async patchWorkspace(id: string, ws: string, patch: HxoaWsPatch): Promise<void> {
    const { homeLib, ...rest } = patch;
    await this.go(id, "PATCH", `/workspaces/${ws}`, { body: { ...rest, ...(homeLib !== undefined ? { home_lib: homeLib } : {}) } });
  }

  /**
   * 给工作区新建 home 库: 在它的同级目录建文件夹 (已有同名文件夹就直接用), 登记成 home 库 (不开 workers, 允许执行), 再关联上。
   * 关联失败时把刚加的工作区删掉, 不留半截; 目录本身不删。
   */
  async newHome(id: string, ws: string, name: string): Promise<HxoaNewHome> {
    const cur = toState(await this.go(id, "GET", "/state")).workspaces.find((w) => w.id === ws);
    if (!cur) throw new ApiFail(404, "not_found", "没有这个工作区");
    const parent = hxoaParentDir(cur.path);
    const sep = cur.path.includes("\\") && !cur.path.includes("/") ? "\\" : "/";
    let path = parent.endsWith(sep) ? parent + name : parent + sep + name;
    try {
      path = (await this.mkdir(id, parent, name)).path || path;
    } catch (e) {
      // 同名文件夹已在: 直接把它当 home 库; 其他错误照常报
      if (!(e instanceof ApiFail) || !e.message.includes("已经有叫")) throw e;
    }
    // 2.10.0+ 只能关联登记过的 home 库, 新建时直接登记; 更早的版本不认这个字段
    const home = await this.addWorkspace(id, { name, path, workers: false, exec: true, homeLib: true });
    try {
      await this.patchWorkspace(id, ws, { home: home.id });
    } catch (e) {
      await this.deleteWorkspace(id, home.id).catch(() => undefined);
      throw e;
    }
    return { id: home.id, path };
  }

  async deleteWorkspace(id: string, ws: string): Promise<void> {
    await this.go(id, "DELETE", `/workspaces/${ws}`);
  }

  async addToken(id: string, ws: string, label: string): Promise<HxoaNewToken> {
    const b = await this.go(id, "POST", `/workspaces/${ws}/tokens`, { body: { label } });
    return { token: toToken(b.token), prompt: str(b, "prompt") };
  }

  /** 经工作区映射给云 Agent 建连接令牌 (#612): 密钥只在这次回应里, 交给调用方加密存放, 不进任何读接口; base 是这条接入的地址。 */
  async issueToken(id: string, ws: string, label: string): Promise<HxoaIssued> {
    const r = this.row(id);
    const t = obj((await this.call(r.base, await unseal(this.secret, r.token), "POST", `/workspaces/${ws}/tokens`, { body: { label }, secret: true })).token);
    if (!str(t, "id") || !str(t, "secret")) throw new ApiFail(502, HXOA_CODE, NO_SECRET);
    return { id: str(t, "id"), secret: str(t, "secret"), base: r.base };
  }

  async prompt(id: string, tok: string): Promise<{ prompt: string }> {
    return { prompt: str(await this.go(id, "GET", `/tokens/${tok}/prompt`), "prompt") };
  }

  async deleteToken(id: string, tok: string): Promise<void> {
    await this.go(id, "DELETE", `/tokens/${tok}`);
  }

  /** 用加密管理令牌的同一把服务端密钥加解密 (推送签名密钥落库用)。 */
  sealText(text: string): Promise<string> {
    return seal(this.secret, text);
  }

  openText(sealed: string): Promise<string> {
    return unseal(this.secret, sealed);
  }

  /** 登记或关掉 hxoad 推送 (url 为空即关, hxoa P9); 没有推送接口的老版本回 404。 */
  async setPush(id: string, body: { url: string; secret?: string; every?: number }): Promise<void> {
    await this.go(id, "PUT", "/push", { body });
  }

  async merge(id: string, tok: string): Promise<{ output: string }> {
    return { output: str(await this.go(id, "POST", `/tokens/${tok}/merge`, { ms: MERGE_MS }), "output") };
  }
}
