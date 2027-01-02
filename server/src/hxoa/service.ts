import { stable } from "../schema-ver";
import { LABEL_TRIES, NAME_TAKEN, randomHex as hex, uniqueLabel } from "./label";
import { HXOA_ACTIVITY_OLD, HXOA_KIND_ADMIN, HXOA_KIND_AGENT, HXOA_MAX_CONNS, hxoaFreeLabel, hxoadKbPath, kbRepoHits, hxoaParentDir, hxoaLazyClone, parseHxoaActivity, type HxoaActivity, type HxoaAgentActivity, type HxoaBrowse, type HxoaConn, type HxoaConnInput, type HxoaHello, type HxoaNewHome, type HxoaNewToken, type HxoaState, type HxoaWsInput, type HxoaWsPatch, type KbHit } from "@hx-aioa/protocol";
import type { Env } from "../env";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { hxoaNet } from "./net";
import { obj, str, toReach, toState, toToken, type Obj } from "./wire";
import { ensureColumns } from "../schema";
import type { TakenLabels } from "./push-live";
import { HxoaSeenStore, type HxoaSeen } from "./seen-store";
import { adoptLegacy, HT } from "./tables";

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
// 读请求撞上网关 502/503/504 空回 (hxoad 升级重启那几秒, 源站 connection refused) 等这么久再试一次 (#2612)
export const HXOA_RETRY_MS = { v: 1500 };
const RETRY_STATUS = new Set([502, 503, 504]);
// 合并要跑 git, 多等一会儿
const MERGE_MS = 60_000;
// 占位懒同步 (hxoa#87): blobless + sparse clone 只拉提交与目录树, 一般几十秒; hxoad exec 上限 1800 秒
const CLONE_S = 600;
const CLONE_MS = (CLONE_S + 30) * 1000;
const TAIL = 300;
const ID_BYTES = 6;
// 公网探测同 hxoad 的 probePublic: 像 hxoa 客户端那样不带令牌 GET /v1/hello, 健康的 hxoad 回 401 + code
export const PROBE_MS = 8000;
const PROBE_UA = "hxoa/2";
const ADMIN = "/v1/admin";
const STATE = "/state";
// 连接令牌走的 Agent 接口 (hxoa 客户端同一套): 只有占位懒同步用它跑一次 clone
const AGENT = "/v1";
const LEGACY = "这是旧版存的工作区令牌, 管不了工作区。请删掉, 在 hxoa 面板 远程管理 里建管理令牌后重新接入 (需要 hxoa 2.4.1+)";

type Row = { id: string; name: string; base: string; token: string; at: number; kind: string; watch: number; down_at: number; down_sent: number };
// 不连 hxoa 的接入列表 (活动页每几秒一刷, 不再逐台 hello); watch 为关键节点提醒是否开着
export type HxoaConnRow = { id: string; name: string; kind: string; watch: boolean; down?: HxoaDownState };
const COLS = "id, name, base, token, at, kind, watch, down_at, down_sent";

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
// 一次公网探测的结论: detail 是一句人话的原因 (同 hxoad 的说法); ms 是真实用时, timeout 表示等满 PROBE_MS 没回
export type HxoaReachCheck = { ok: boolean; ms: number; url: string; detail: string; timeout?: boolean };

/** 探测用时的说法: 超时写 "超时 (n 秒)", 没测出用时 (0) 不写。 */
export function reachTook(chk: Pick<HxoaReachCheck, "ms" | "timeout">): string | undefined {
  if (chk.timeout) return `超时 (${Math.round(PROBE_MS / 1000)} 秒)`;
  return chk.ms > 0 ? `${chk.ms} ms` : undefined;
}

/** 按回包判断公网那头是不是 hxoad (hxoad tunnel_check.go 的 probePublic 搬过来)。 */
export function reachVerdict(code: number, body: string, url: string): Pick<HxoaReachCheck, "ok" | "detail"> {
  if (code === 401 && body.includes('"code"') && body.includes("令牌")) return { ok: true, detail: "从公网能连到这台 hxoad" };
  if (code === 530 || body.includes("1033")) return { ok: false, detail: "Cloudflare 找不到在线的隧道 (530/1033): cloudflared 没连上或已退出" };
  if (code === 404 && body.includes("ngrok")) return { ok: false, detail: "ngrok 上没有这个地址的在线会话 (404)" };
  if (code === 404) return { ok: false, detail: "域名通了, 但 /v1/ 没转到 hxoad" };
  if (code === 403 && (body.includes("Just a moment") || body.includes("challenge-platform"))) return { ok: false, detail: "被 Cloudflare 质询拦截 (403): 关闭该域名的 Bot Fight 模式, 或给 /v1/ 加跳过" };
  if (code === 403) return { ok: false, detail: "被防火墙或 WAF 拦截 (403), 给 hxoa 客户端放行 /v1/" };
  if (code === 502 || code === 503 || code === 504) return { ok: false, detail: `反代或隧道连不上那台 hxoad (${code})` };
  return { ok: false, detail: `${url} 返回 ${code}, 不是 hxoad` };
}

export { seenBase, type HxoaSeen } from "./seen-store";

/**
 * 建表与迁移, 插件服务第一次建时跑一次: #104 旧行是工作区令牌 (agent), 新行是管理令牌 (admin);
 * #200 起按账号独享, 加 u 列, 之前的行 (只有主人在用) 归到主人名下。
 */
export function setupHxoa(sql: SqlStorage, owner: string): void {
  adoptLegacy(sql, "conn");
  adoptLegacy(sql, "nomap");
  sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.conn} (id TEXT PRIMARY KEY, name TEXT NOT NULL, base TEXT NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL)`);
  // 禁止映射 (hxoa#87): 每账号一组逻辑键, 这些工作区不在别的机器出占位
  sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.nomap} (u TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (u, key)) WITHOUT ROWID`);
  // watch: 活动提醒默认开, 每条接入可以单独关; down_at / down_sent: 断线开始时刻与是否提醒过, 只在断开 / 提醒 / 恢复时写
  const added = ensureColumns(sql, `${HT.conn}`, [
    ["kind", `TEXT NOT NULL DEFAULT '${HXOA_KIND_AGENT}'`],
    ["watch", "INTEGER NOT NULL DEFAULT 1"],
    ["down_at", "INTEGER NOT NULL DEFAULT 0"],
    ["down_sent", "INTEGER NOT NULL DEFAULT 0"],
    ["u", "TEXT NOT NULL DEFAULT ''"],
  ]);
  if (added.has("u")) sql.exec(`UPDATE ${HT.conn} SET u = ? WHERE u = ''`, owner);
  // 按账号取接入 (#1043): 管理页, 活动页 (每 5 秒刷新), 机器顺序都按 u 取, 原来整表扫
  sql.exec(`CREATE INDEX IF NOT EXISTS ${HT.connU} ON ${HT.conn} (u, at)`);
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return text !== "";
  } catch {
    return false;
  }
}

/** 一个账号的 hxoa 管理 (#200 起按账号独享): 每条 = 名字 + 服务地址 + 管理令牌 (密文); 操作都由服务端带令牌转给 hxoa 的 /v1/admin/*。 */
export class HxoaService {
  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    readonly uid: string,
    private readonly net: typeof fetch = hxoaNet.fetch,
  ) {
    this.seens = new HxoaSeenStore(sql, uid, (conn, method, path, init) => this.go(conn, method, path, init));
  }

  private readonly seens: HxoaSeenStore;

  private get secret(): string {
    return this.env.TOKEN_SECRET || this.env.AUTH_TOKEN;
  }

  private rows(): Row[] { // 接入行几乎不改, 云 Agent 每条回调都要读 (#1623): 走稳定结果缓存, 本 DO 增删改这张表就作废
    return stable<Row>(this.sql, HT.conn, `SELECT ${COLS} FROM ${HT.conn} WHERE u = ? ORDER BY at`, this.uid);
  }

  private row(id: string): Row {
    const r = stable<Row>(this.sql, HT.conn, `SELECT ${COLS} FROM ${HT.conn} WHERE id = ? AND u = ?`, id, this.uid)[0];
    if (!r) throw new ApiFail(404, "not_found", NO_CONN);
    if (r.kind !== HXOA_KIND_ADMIN) throw new ApiFail(409, HXOA_CODE, LEGACY);
    return r;
  }

  /** 带管理令牌调 hxoa; hxoa 的错误 ({error}) 原样带回, 401 说明管理令牌被删了。secret: 只有经映射建连接令牌那一处要密钥, 成功回应才留, 调用方当场加密。 */
  private async call(base: string, token: string, method: string, path: string, init: { body?: unknown; ms?: number; secret?: boolean; agent?: boolean } = {}): Promise<Obj> {
    const once = async (): Promise<[Response, string]> => {
      let res: Response;
      try {
        res = await this.net(base + (init.agent ? AGENT : ADMIN) + path, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
          signal: AbortSignal.timeout(init.ms ?? DEFAULT_MS),
        });
      } catch (e) {
        throw new HxoaDown(`连不上 hxoa: ${e instanceof Error ? e.message : String(e)}`);
      }
      return [res, await res.text()];
    };
    let [res, text] = await once();
    // 只有读请求重试: 写请求可能已在 hxoad 落了一半; 回应是 JSON 的 5xx 是 hxoad 自己的错, 不重试
    if (method === "GET" && RETRY_STATUS.has(res.status) && !isJson(text)) {
      await new Promise((r) => setTimeout(r, HXOA_RETRY_MS.v));
      [res, text] = await once();
    }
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
    this.sql.exec(`INSERT INTO ${HT.conn} (id, name, base, token, at, kind, u) VALUES (?, ?, ?, ?, ?, ?, ?)`, id, input.name, input.base, await seal(this.secret, input.token), now, HXOA_KIND_ADMIN, this.uid);
    return { id, name: input.name, base: input.base, at: now, kind: HXOA_KIND_ADMIN, hello };
  }

  /** 接入列表, 只读本地表不连 hxoa。 */
  /** 接入的地址 (总览令牌列可直连的主机, #1115 P2); 不含令牌。 */
  bases(): { id: string; name: string; base: string }[] {
    return this.rows().filter((r) => r.kind === HXOA_KIND_ADMIN).map((r) => ({ id: r.id, name: r.name, base: r.base }));
  }

  conns(): HxoaConnRow[] {
    return this.rows().map((r) => ({ id: r.id, name: r.name, kind: r.kind, watch: r.watch !== 0, ...(r.down_at ? { down: { since: r.down_at, sent: r.down_sent !== 0 } } : {}) }));
  }

  private downOf(id: string): HxoaDownState | null {
    const r = this.sql.exec<{ down_at: number; down_sent: number }>(`SELECT down_at, down_sent FROM ${HT.conn} WHERE id = ? AND u = ?`, id, this.uid).toArray()[0];
    return r?.down_at ? { since: r.down_at, sent: r.down_sent !== 0 } : null;
  }

  /** 这次连不上: 第一次记下时刻 (只写这一次), 返回断线状态。 */
  markDown(id: string, now = Date.now()): HxoaDownState {
    const cur = this.downOf(id);
    if (cur) return cur;
    this.sql.exec(`UPDATE ${HT.conn} SET down_at = ?, down_sent = 0 WHERE id = ? AND u = ?`, now, id, this.uid);
    return { since: now, sent: false };
  }

  markDownSent(id: string): void {
    this.sql.exec(`UPDATE ${HT.conn} SET down_sent = 1 WHERE id = ? AND u = ?`, id, this.uid);
  }

  /** 又连上了: 清掉断线状态, 返回清掉前的; keepSent 时提醒过的留给提醒器去发 "已恢复"。 */
  markUp(id: string, keepSent = false): HxoaDownState | null {
    const cur = this.downOf(id);
    if (!cur || (keepSent && cur.sent)) return null;
    this.sql.exec(`UPDATE ${HT.conn} SET down_at = 0, down_sent = 0 WHERE id = ? AND u = ?`, id, this.uid);
    return cur;
  }

  /** 关键节点提醒的开关 (每条接入)。 */
  setWatch(id: string, on: boolean): void {
    if (!this.sql.exec(`UPDATE ${HT.conn} SET watch = ? WHERE id = ? AND u = ?`, on ? 1 : 0, id, this.uid).rowsWritten) throw new ApiFail(404, "not_found", NO_CONN);
  }

  /** 这台 hxoa 的实时活动; 没有这个接口 (404) 说明 hxoa 太老, 格式不合契约时报 502。 */
  async activity(id: string): Promise<HxoaActivity> {
    const r = this.row(id);
    return this.activityAt(r.base, r.token);
  }

  /** 不读库: 拿接入地址与密文令牌直接拉活动; 提醒外包到 HxoaWatcher (#1080) 后它没有 hxoa_conn 表, 用这个。 */
  async activityAt(base: string, sealed: string): Promise<HxoaActivity> {
    let raw: Obj;
    try {
      raw = await this.call(base, await unseal(this.secret, sealed), "GET", "/activity", { ms: HELLO_MS });
    } catch (e) {
      if (e instanceof ApiFail && e.status === 404 && e.code === HXOA_CODE) throw new ApiFail(404, HXOA_OLD_CODE, HXOA_ACTIVITY_OLD);
      throw e;
    }
    const a = parseHxoaActivity(raw);
    if (typeof a === "string") throw new ApiFail(502, HXOA_CODE, `hxoa 活动格式不对: ${a}`);
    return a;
  }

  /** 这台 hxoa 每个 Agent 上次查看到哪 (按 lane); 派生态存那台 hxoad, 不读写 Hub (#1442)。 */
  seen(conn: string): Promise<Map<string, HxoaSeen>> {
    return this.seens.get(conn);
  }

  /** 记下这些 Agent 现在的计数, 见 HxoaSeenStore.mark。 */
  markSeen(conn: string, lanes: HxoaAgentActivity[], at: number, ack: boolean, prune = false): Promise<void> {
    return this.seens.mark(conn, lanes, at, ack, prune);
  }

  /** 从 AIOA 这边 (Cloudflare, 本来就在公网) 像 AI 客户端那样探 url; url 缺省用接入地址。 */
  async probe(id: string, url?: string): Promise<HxoaReachCheck> {
    const target = (url || this.row(id).base).replace(/\/+$/, "");
    const t0 = Date.now();
    try {
      const res = await this.net(`${target}/v1/hello`, { headers: { "User-Agent": PROBE_UA, "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(PROBE_MS) });
      const body = (await res.text()).slice(0, 4096);
      return { ...reachVerdict(res.status, body, target), ms: Date.now() - t0, url: target };
    } catch (e) {
      const ms = Date.now() - t0;
      if (e instanceof Error && e.name === "TimeoutError") return { ok: false, ms, url: target, timeout: true, detail: `访问 ${target} 超时 (${Math.round(PROBE_MS / 1000)} 秒): 隧道或反代没回话` };
      return { ok: false, ms, url: target, detail: `访问 ${target} 失败: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  rename(id: string, name: string): void {
    if (!this.sql.exec(`SELECT id FROM ${HT.conn} WHERE id = ? AND u = ?`, id, this.uid).toArray().length) throw new ApiFail(404, "not_found", NO_CONN);
    this.sql.exec(`UPDATE ${HT.conn} SET name = ? WHERE id = ? AND u = ?`, name, id, this.uid);
  }

  /** 删掉接入 (只删 AIOA 这边的记录; 管理令牌要在 hxoa 面板删)。旧版行也能删。 */
  remove(id: string): boolean {
    void this.seens.forget(id);
    return this.sql.exec(`DELETE FROM ${HT.conn} WHERE id = ? AND u = ?`, id, this.uid).rowsWritten > 0;
  }

  async purge(): Promise<number> {
    await Promise.all(this.rows().map((r) => this.seens.forget(r.id)));
    return this.sql.exec(`DELETE FROM ${HT.conn} WHERE u = ?`, this.uid).rowsWritten;
  }

  /** 管理接口某条路径的地址与令牌: 读状态由 Worker 代取后按地址重放 (#1590), 收回 / 补标由 Worker 代做 (#1673)。 */
  async adminFetch(id: string, path = STATE): Promise<{ url: string; token: string }> {
    const r = this.row(id);
    return { url: r.base + ADMIN + path, token: await unseal(this.secret, r.token) };
  }

  async state(id: string, ms?: number): Promise<HxoaState> {
    return toState(await this.go(id, "GET", STATE, ms ? { ms } : undefined));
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
    const cur = toState(await this.go(id, "GET", STATE)).workspaces.find((w) => w.id === ws);
    if (!cur) throw new ApiFail(404, "not_found", "没有这个工作区");
    const parent = hxoaParentDir(cur.path);
    const sep = cur.path.includes("\\") && !cur.path.includes("/") ? "\\" : "/";
    let path = parent.endsWith(sep) ? parent + name : parent + sep + name;
    try {
      path = (await this.mkdir(id, parent, name)).path || path;
    } catch (e) {
      // 同名文件夹已在: 直接把它当 home 库; 其他错误照常报
      if (!(e instanceof ApiFail) || !e.message.includes(NAME_TAKEN)) throw e;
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

  /** 禁止映射的逻辑键 (hxoa#87)。 */
  nomap(): Set<string> {
    return new Set(this.sql.exec<{ key: string }>(`SELECT key FROM ${HT.nomap} WHERE u = ?`, this.uid).toArray().map((r) => r.key));
  }

  setNomap(key: string, on: boolean): void {
    if (on) this.sql.exec(`INSERT INTO ${HT.nomap} (u, key) VALUES (?, ?) ON CONFLICT DO NOTHING`, this.uid, key);
    else this.sql.exec(`DELETE FROM ${HT.nomap} WHERE u = ? AND key = ?`, this.uid, key);
  }

  /** 占位同步 (hxoa#87): mkdir (给了 path 就用它), 先非 worker 登记 (exec 在根), runIn 跑 clone, 再开 workers; 失败撤登记, 目录不删。 */
  async materialize(id: string, x: { parent: string; dir: string; name: string; remote: string; workers: boolean; cmd?: string; path?: string }): Promise<{ id: string; path: string }> {
    const cmd = x.cmd ?? hxoaLazyClone(x.remote);
    if (!cmd) throw new ApiFail(400, HXOA_CODE, "这个远端地址不能直接交给 git clone");
    const path = x.path ?? (await this.mkdir(id, x.parent, x.dir)).path;
    const ws = (await this.addWorkspace(id, { name: x.name, path, workers: false, exec: true })).id;
    try {
      await this.runIn(id, ws, cmd, "clone 失败", true);
      if (x.workers) await this.patchWorkspace(id, ws, { workers: true });
    } catch (e) {
      await this.deleteWorkspace(id, ws).catch(() => undefined);
      throw e;
    }
    return { id: ws, path };
  }

  /** 临时连接令牌经 /v1/exec 在工作区里跑一条命令, 令牌一定删掉; 退出码非 0 报 502 带输出末尾。 */
  async runIn(id: string, ws: string, cmd: string, fail: string, hello = false): Promise<string> {
    const t = await this.issueToken(id, ws, "hxoa-lazy-sync");
    try {
      const r = await this.call(t.base, t.secret, "POST", "/exec", { body: { cmd, timeout: CLONE_S }, ms: CLONE_MS, agent: true });
      if (r.code !== 0) throw new ApiFail(502, HXOA_CODE, `${fail}: ${String(r.stderr ?? r.stdout ?? "").trim().slice(-TAIL)}`);
      if (hello) await this.call(t.base, t.secret, "GET", "/hello", { agent: true }).catch(() => undefined); // hello 让 hxoad 重读远端 (它缓存 git remote)
      return String(r.stdout ?? "");
    } finally {
      await this.deleteToken(id, t.id).catch(() => undefined);
    }
  }

  async deleteWorkspace(id: string, ws: string): Promise<void> {
    await this.go(id, "DELETE", `/workspaces/${ws}`);
  }

  /** url: hxoad 回包里 reach.url (连接提示里写的公网地址), 老版本不给。 */
  async addToken(id: string, ws: string, label: string): Promise<HxoaNewToken & { url?: string }> {
    const b = await this.mint(id, ws, label, false);
    const url = toReach(b.reach)?.url;
    return { token: toToken(b.token), prompt: str(b, "prompt"), ...(url ? { url } : {}) };
  }

  /** 知识库机器侧检索 (#970): 这台 hxoad 查工作区的本机索引; 旧版没有接口回 404 (ApiFail), 连不上抛 HxoaDown。 */
  async kbSearch(id: string, ws: string, q: string, limit: number): Promise<KbHit[]> {
    return kbRepoHits((await this.go(id, "GET", hxoadKbPath(ws, q, limit))).hits);
  }

  /** 经工作区映射给云 Agent 建连接令牌 (#612): 密钥只在这次回应里, 交给调用方加密存放, 不进任何读接口; base 是这条接入的地址。 */
  async issueToken(id: string, ws: string, label: string, ms?: number): Promise<HxoaIssued> {
    const t = obj((await this.mint(id, ws, label, true, ms)).token);
    if (!str(t, "id") || !str(t, "secret")) throw new ApiFail(502, HXOA_CODE, NO_SECRET);
    return { id: str(t, "id"), secret: str(t, "secret"), base: this.row(id).base };
  }

  labels: TakenLabels | null = null; // 各台已有身份名的内存名单 (#1613), HxoaHub 接上; 没接时照旧读 /state
  /**
   * 建连接令牌: 一个工作区能有无限多连接, 重名不挡人, 避开已有身份名, 并发撞上再换下一个。
   * 先不读整份状态 (#1600): 名字没人用时挑中的就是它本身, 直接建; hxoad 回撞名才读一次 /state 拿已有身份名, 再按同一规则挑, 挑出的名字与先读再建逐字相同。
   */
  private async mint(id: string, ws: string, base: string, secret: boolean, ms?: number): Promise<Obj> {
    const r = this.row(id);
    const tok = await unseal(this.secret, r.token);
    // 已有身份名先用内存名单 (#1613, VPS 推来与列工作区读到的); 没有名单, 或名单下还撞第二次, 才读一次整份 /state
    let taken = this.labels?.get(id, ws) ?? null;
    let [read, seen, hits, blind] = [false, false, 0, false];
    for (let i = 1; ; i++) {
      // #23186 小穗: 读过 /state 还撞名 (折叠的临时连接名单里看不见, 或别处并发在建) 就别再按 名字-n 逐个猜到上限整单拒掉, 换一个带随机尾巴的唯一名
      // 只对 Agent 的临时连接 (secret); 主人在插件里加的照旧按 名字-n, 到上限报原错
      const label = secret && (blind || i === LABEL_TRIES) ? uniqueLabel(base, taken ?? []) : hxoaFreeLabel(base, taken ?? []);
      try {
        // 映射颁发的 (要密钥的) 是 Agent 的临时连接: hxoad 列表折叠, 闲置过交接期回收 (hxoa#87, #1063); 主人在插件里加的不带, 永不回收
        const out = await this.call(r.base, tok, "POST", `/workspaces/${ws}/tokens`, { body: { label, ...(secret ? { temp: true } : {}) }, secret, ...(ms ? { ms } : {}) });
        this.labels?.add(id, ws, label);
        return out;
      } catch (e) {
        if (i >= LABEL_TRIES || !(e instanceof ApiFail) || !e.message.includes(NAME_TAKEN)) throw e;
        if (seen) blind = true;
        else if (!read && (!taken || ++hits > 1)) {
          read = true;
          const st = await this.call(r.base, tok, "GET", STATE, ms ? { ms } : {}).then(toState, () => null);
          if (st) (this.labels?.seed(id, st), (seen = true));
          taken = new Set([...(taken ?? []), ...(st?.workspaces.find((w) => w.id === ws)?.tokens.map((t) => t.label) ?? [])]);
        }
        (taken ??= new Set()).add(label);
      }
    }
  }

  async prompt(id: string, tok: string, ms?: number): Promise<{ prompt: string; url?: string }> {
    const b = await this.go(id, "GET", `/tokens/${tok}/prompt`, ms ? { ms } : undefined);
    const url = toReach(b.reach)?.url;
    return { prompt: str(b, "prompt"), ...(url ? { url } : {}) };
  }

  /** 把映射颁发的老令牌补标成临时连接 (hxoa#87 之前建的没标); 老 hxoad 不认这个字段, 照样回 200。 */
  async markTemp(id: string, tok: string, ms?: number): Promise<void> {
    await this.go(id, "PATCH", `/tokens/${tok}`, { body: { temp: true }, ...(ms ? { ms } : {}) });
  }

  async deleteToken(id: string, tok: string, ms?: number): Promise<void> {
    await this.go(id, "DELETE", `/tokens/${tok}`, ms ? { ms } : undefined);
  }

  /** 用加密管理令牌的同一把服务端密钥加解密 (推送签名密钥落库用)。 */
  sealText(text: string): Promise<string> {
    return seal(this.secret, text);
  }

  openText(sealed: string): Promise<string> {
    return unseal(this.secret, sealed);
  }

  /** 登记或关掉 hxoad 推送 (url 为空即关, hxoa P9); 没有推送接口的老版本回 404。 */
  async setPush(id: string, body: { url: string; secret?: string; every?: number; keepalive?: number; batch?: number; overview_key?: string; overview_origins?: string[] }): Promise<{ push?: { has_overview_key?: boolean } }> {
    return (await this.go(id, "PUT", "/push", { body })) as { push?: { has_overview_key?: boolean } };
  }

  /** 把桥接回合交给这台 hxoad 盯 BotArk 会话 (#1407, PUT /watch); 老版本没有这个接口回 404; 在网关回调里调, 只等 5 秒。 */
  async watchTurn(id: string, body: { id: string; url: string; token: string; until: number; hook: { url: string; id: string; secret: string }; body: Record<string, unknown> }): Promise<void> {
    await this.go(id, "PUT", "/watch", { body, ms: HELLO_MS });
  }

  /** 插件派生态小存储 (#1439, /pstore/{ns}): query 带 ?key / ?since&prefix&limit / ?prefix; 老版本没有这个接口回 404; 只等 5 秒。 */
  pstore(id: string, ns: string, method: string, query: string, body?: unknown): Promise<Obj> { return this.go(id, method, `/pstore/${ns}${query}`, { ...(body === undefined ? {} : { body }), ms: HELLO_MS }); }
  /** #23241 Worker 直连 pstore 用: 地址与库里那份加密过的管理令牌 (同 TOKEN_SECRET, 不在这里解开); 不是管理令牌接入或不存在给 null。 */
  sealedReach(id: string): { base: string; token: string } | null { const r = this.rows().find((x) => x.id === id); return r && r.kind === HXOA_KIND_ADMIN ? { base: r.base, token: r.token } : null; }

  async merge(id: string, tok: string): Promise<{ output: string }> {
    return { output: str(await this.go(id, "POST", `/tokens/${tok}/merge`, { ms: MERGE_MS }), "output") };
  }
}
