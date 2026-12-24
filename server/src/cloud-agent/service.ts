import {
  CLOUD_AGENT_CODE,
  CLOUD_AGENT_EVENTS,
  CLOUD_AGENT_HEALTH_MS,
  CLOUD_AGENT_INVALID_EVENTS,
  CLOUD_AGENT_HOOK_STALE_MS,
  CLOUD_AGENT_MAX_GATEWAYS,
  CLOUD_AGENT_MAX_MESSAGE_LIMIT,
  CLOUD_AGENT_MESSAGE_LIMIT,
  CLOUD_AGENT_TIMEOUT_MS,
  cloudTimeoutText,
  PATH_CLOUD_AGENT_HOOK,
  type CloudAgent,
  type CloudAgentAgentPatch,
  type CloudAgentDirect,
  type CloudAgentGateway,
  type CloudAgentGatewayInput,
  type CloudAgentGroup,
  type CloudAgentGroupChange,
  type CloudAgentGroupPatch,
  type CloudAgentNotify,
  type CloudAgentReply,
  type CloudAgentSent,
  type CloudAgentWorkspace,
  type CloudMessage,
  type CloudMessagePage,
  cloudPageOf,
  type CloudQuotaReport,
  type CloudRun,
  type CloudRunStatus,
  CLOUD_AGENT_RUN_LIMIT,
  CLOUD_AGENT_RUN_TIMEOUT_MS,
  CLOUD_AGENT_RUN_WINDOW_MS,
  QUOTA_STATUSES,
} from "@hx-aioa/protocol";
import type { Env } from "../env";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { normalizeQuotaReport } from "./quota";
import { matchReply, normalizerOf, replyTurn, stillRunning } from "./render";
import { type ForbiddenRetry, type RotateClock, type RotateSwitch, withRotate } from "./rotate";
import { registerHook, upgradeHook } from "./hook-events";
import { retryStale, STALE_REV, withBase } from "./meta-rev";
import { addGroupPatch, applyPatch, findAgent, metaBody, normalizeWorkspace, removeGroupPatch, renameGroupPatch } from "./workspace";

// AbortSignal.timeout 到点时 fetch 抛的错名
const TIMEOUT_ERROR = "TimeoutError";

type Row = {
  id: string;
  name: string;
  base: string;
  token: string;
  at: number;
  hook_id: string | null;
  hook_secret: string | null;
  hook_secret_prev: string | null;
  hook_prev_until: number | null;
  hook_url: string | null;
  notify: number;
  hook_at: number | null;
  hook_last_at: number | null;
  hook_last_status: string | null;
  hook_run: number | null;
};
type SentRow = { gateway: string; message_id: string; agent_id: string; agent_name: string | null; account_id: string | null; project_id: string | null; text: string; at: number; status: string; done_at: number | null; error: string | null; reply_id: string | null };
/** 发送时登记的一条: 回调按 messageId 对上它, 再把回复推到插件群。 */
export type SentInput = { messageId: string; agentId?: string; agentName?: string; accountId?: string; projectId?: string; text: string };
type Obj = Record<string, unknown>;
/** 消息从哪取: 给了 accountId + projectId 直接取那个会话, 否则取 Agent 当前的消息; 都只打一次远端。 */
export type MessageScope = { accountId?: string; projectId?: string };

const ID_BYTES = 4;
const GROUP_BYTES = 3;
const PREFIX = "/api/v1";
// 402 额度用完原样带回 (#1158), 不再记成 502 让调度方白重试一次
const PASS = [400, 401, 403, 404, 409, ...QUOTA_STATUSES];
const ERR_MAX = 200;
const NO_GATEWAY = "没有这条云 Agent 接入";
const HOOK_ROTATE_MS = 24 * 60 * 60_000;
// 发送登记与回调去重只留 7 天 (云端重试最多 24 小时), 写入时顺手清掉更早的
// 发送与投递记录留一周, 每天的清理 cron 删 (#1043, 原来每次发送与回调都整表扫一遍)
export const KEEP_MS = 7 * 24 * 60 * 60_000;
/** 发送表按 (接入, 时间) 的索引名 (#1043)。 */
export const sentAtIndex = (sentTable: string) => `${sentTable}_gat`;
// 旧表要补的列: 新装由 CREATE TABLE 一次建好, 升级时逐列 ALTER
const HOOK_COLUMNS: Array<[string, string]> = [
  ["hook_id", "TEXT"],
  ["hook_secret", "TEXT"],
  ["hook_secret_prev", "TEXT"],
  ["hook_prev_until", "INTEGER"],
  ["hook_url", "TEXT"],
  ["notify", "INTEGER NOT NULL DEFAULT 0"],
  ["hook_at", "INTEGER"],
  ["hook_last_at", "INTEGER"],
  ["hook_last_status", "TEXT"],
  // 订上了 run.started / run.failed (#1055): 1 订上, 0 网关不支持, NULL 没问过 (#1055 前注册的)
  ["hook_run", "INTEGER"],
];
// 发送登记表后加的列: 回调把完成情况写回来, 页面据此显示进行中
const SENT_COLUMNS: Array<[string, string]> = [
  ["status", "TEXT NOT NULL DEFAULT 'running'"],
  ["done_at", "INTEGER"],
  ["error", "TEXT"],
  ["reply_id", "TEXT"],
];
// 回调注册失败后隔这么久再试, 免得每次列表都打云端
const HOOK_RETRY_MS = 10 * 60_000;
const SENT_COLS = "gateway, message_id, agent_id, agent_name, account_id, project_id, text, at, status, done_at, error, reply_id";
const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const enc = encodeURIComponent;
const pick = (body: Obj, ...keys: string[]) => Object.fromEntries(keys.filter((k) => str(body[k])).map((k) => [k, str(body[k])]));
const notFound = (text: string) => new ApiFail(404, "not_found", text);

export { matchReply };

/**
 * 云 Agent 网关: 每条接入 = 名字 + 地址 + 访问令牌 (AES-GCM 密文), 服务端带令牌转发到远端 <base>/api/v1/*。
 * 出网只走宿主给的受约束 fetch; 每个接口最多打一到两次远端, 不在 Hub 里长等或挂流。
 */
export class CloudAgentService {
  private readonly sentTable: string;
  private readonly deliveryTable: string;
  retry?: ForbiddenRetry; // 切点 cloud-agent.forbidden.retry 绑好宿主的一层 (#861); 没绑时用 core
  clock?: RotateClock; // 换 IP 后的等待 (#1053), 单测换假时钟
  switching?: RotateSwitch; // 换完 IP 等新出口时通知宿主 (推 op_state switching)

  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    private readonly table: string,
    readonly fetch: typeof globalThis.fetch,
    sentTable?: string,
    deliveryTable?: string,
    // 按账号独享 (#200): 这个实例只碰 u = uid 的接入; owner 用于把 #200 前的接入归到主人名下
    readonly uid = "",
    owner = uid,
  ) {
    this.sentTable = sentTable ?? table.replace(/_gateway$/, "") + "_sent";
    this.deliveryTable = deliveryTable ?? table.replace(/_gateway$/, "") + "_delivery";
    sql.exec(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, name TEXT NOT NULL, base TEXT NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL)`);
    const cols = new Set(sql.exec<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`).toArray().map((c) => c.name));
    for (const [name, type] of HOOK_COLUMNS) if (!cols.has(name)) sql.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    if (!cols.has("u")) {
      sql.exec(`ALTER TABLE ${table} ADD COLUMN u TEXT NOT NULL DEFAULT ''`);
      sql.exec(`UPDATE ${table} SET u = ? WHERE u = ''`, owner);
    }
    // 按账号取接入 (#1043): 每次列表, 回调找接入都按 u 取, 原来整表扫
    sql.exec(`CREATE INDEX IF NOT EXISTS ${table}_u ON ${table} (u, at)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS ${this.sentTable} (gateway TEXT NOT NULL, message_id TEXT NOT NULL, agent_id TEXT NOT NULL DEFAULT '', agent_name TEXT, account_id TEXT, project_id TEXT, text TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (gateway, message_id))`);
    const sentCols = new Set(sql.exec<{ name: string }>(`SELECT name FROM pragma_table_info('${this.sentTable}')`).toArray().map((c) => c.name));
    for (const [name, type] of SENT_COLUMNS) if (!sentCols.has(name)) sql.exec(`ALTER TABLE ${this.sentTable} ADD COLUMN ${name} ${type}`);
    // 按接入按时间取 (#1043): 唤醒与每次跟进只读近 31 分钟发的, 最近 24 小时列表只读 24 小时内的, 不按接入整段扫一周的发送
    sql.exec(`CREATE INDEX IF NOT EXISTS ${sentAtIndex(this.sentTable)} ON ${this.sentTable} (gateway, at)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS ${this.deliveryTable} (gateway TEXT NOT NULL, delivery TEXT NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (gateway, delivery))`);
  }

  private get secret(): string {
    return this.env.TOKEN_SECRET || this.env.AUTH_TOKEN;
  }

  private rows(): Row[] {
    return this.sql.exec<Row>(`SELECT id, name, base, token, at, hook_id, hook_secret, hook_secret_prev, hook_prev_until, hook_url, notify, hook_at, hook_last_at, hook_last_status, hook_run FROM ${this.table} WHERE u = ? ORDER BY at`, this.uid).toArray();
  }

  private row(id: string): Row {
    const row = this.sql.exec<Row>(`SELECT id, name, base, token, at, hook_id, hook_secret, hook_secret_prev, hook_prev_until, hook_url, notify, hook_at, hook_last_at, hook_last_status, hook_run FROM ${this.table} WHERE id = ? AND u = ?`, id, this.uid).toArray()[0];
    if (!row) throw notFound(NO_GATEWAY);
    return row;
  }

  /** 带令牌调远端; 远端的 4xx 原样带回, 其余记成 502。 */
  private async callWith(base: string, token: string, method: string, path: string, body?: unknown, ms = CLOUD_AGENT_TIMEOUT_MS): Promise<Obj> {
    let res: Response;
    try {
      res = await this.fetch(base + PREFIX + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(ms),
      });
    } catch (e) {
      // 超时单独说清哪个接口等了多久, 并打一行日志 (CF 日志里能按接口统计), 与连不上区分开
      if (e instanceof Error && e.name === TIMEOUT_ERROR) {
        console.warn(`[cloud-agent] timeout ${method} ${path.split("?")[0]} ${ms}ms`);
        throw Object.assign(new ApiFail(502, CLOUD_AGENT_CODE, cloudTimeoutText(method, path, ms)), { timedOut: true });
      }
      throw new ApiFail(502, CLOUD_AGENT_CODE, `连不上云端: ${e instanceof Error ? e.message : String(e)}`);
    }
    const text = await res.text();
    let parsed: Obj | null = null;
    try {
      parsed = text ? obj(JSON.parse(text)) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok || !parsed || parsed.ok === false) {
      const message = str(obj(parsed?.error).message) || str(parsed?.error) || text.slice(0, ERR_MAX);
      const pass = PASS.includes(res.status);
      const up = str(obj(parsed?.error).code);
      // 上游的错误码只透传要据此分支的两种: 409 stale_rev, 400 invalid_events (旧网关不认运行事件, #1055)
      const code = (res.status === 409 && up === STALE_REV) || (res.status === 400 && up === CLOUD_AGENT_INVALID_EVENTS) ? up : CLOUD_AGENT_CODE;
      throw new ApiFail(pass ? res.status : 502, code, pass && message ? message : `云端接口返回 ${res.status}`);
    }
    return parsed;
  }

  /** 按接入调云端 (账号相关的转发在 account-ops.ts 里用它)。 */
  async call(id: string, method: string, path: string, body?: unknown, ms?: number): Promise<Obj> {
    const row = this.row(id);
    return this.callWith(row.base, await unseal(this.secret, row.token), method, path, body, ms);
  }

  /** 客户端直连远端事件流用 (#187): 只给接入所属的账号 (#200), 客户端只放内存不落盘。 */
  async direct(id: string): Promise<CloudAgentDirect> {
    const row = this.row(id);
    return { base: row.base, events: row.base + CLOUD_AGENT_EVENTS, token: await unseal(this.secret, row.token) };
  }

  async health(id: string): Promise<{ ok: true; version?: string }> {
    const body = await this.call(id, "GET", "/health", undefined, CLOUD_AGENT_HEALTH_MS);
    return { ok: true, ...pick(body, "version") };
  }

  /** 列表默认只读本地; probe 时每条并行探一次 health (5 秒超时)。 */
  async list(probe = false): Promise<CloudAgentGateway[]> {
    return Promise.all(
      this.rows().map(async (row): Promise<CloudAgentGateway> => {
        const item: CloudAgentGateway = { id: row.id, name: row.name, base: row.base, at: row.at, notify: this.toNotify(row) };
        if (!probe) return item;
        try {
          const { ok: _ok, ...health } = await this.health(row.id);
          return { ...item, health };
        } catch (e) {
          return { ...item, error: e instanceof Error ? e.message : String(e) };
        }
      }),
    );
  }

  private toNotify(row: Row): CloudAgentNotify {
    return {
      enabled: row.notify === 1 && Boolean(row.hook_id),
      ...(row.hook_id ? { id: row.hook_id } : {}),
      ...(row.hook_last_at ? { lastDeliveryAt: row.hook_last_at } : {}),
      ...(row.hook_last_status ? { lastStatus: row.hook_last_status } : {}),
      ...(row.hook_run !== null && row.notify === 1 ? { runEvents: row.hook_run === 1 } : {}),
    };
  }

  notifyState(id: string): CloudAgentNotify {
    return this.toNotify(this.row(id));
  }

  /**
   * 后台提醒开关: 打开时向云端注册回调并加密保存 id 与 secret; 关闭时注销。
   * 同 url 的回调优先复用, 本地没有 secret 时让云端轮换一次。
   */
  async setNotify(id: string, enabled: boolean, base?: string, now = Date.now()): Promise<CloudAgentNotify> {
    const row = this.row(id);
    if (!enabled) {
      if (row.hook_id) {
        try {
          await this.callWith(row.base, await unseal(this.secret, row.token), "DELETE", `/webhooks/${enc(row.hook_id)}`);
        } catch (e) {
          if (!(e instanceof ApiFail && e.status === 404)) throw e;
        }
      }
      this.sql.exec(`UPDATE ${this.table} SET notify = 0, hook_id = NULL, hook_secret = NULL, hook_secret_prev = NULL, hook_prev_until = NULL, hook_url = NULL, hook_run = NULL, hook_at = ? WHERE id = ? AND u = ?`, now, id, this.uid);
      return this.toNotify(this.row(id));
    }
    // 已开着: 还没订上运行事件的补订一次 (#1055), 再存一次开关也会再问
    if (row.notify === 1 && row.hook_id && row.hook_secret) {
      if (row.hook_run !== 1) await this.upgradeRun(row, now);
      return this.toNotify(this.row(id));
    }
    if (!base) throw new ApiFail(400, "bad_request", "缺少 AIOA 服务地址");
    const token = await unseal(this.secret, row.token);
    const url = base.replace(/\/+$/, "") + PATH_CLOUD_AGENT_HOOK.replace("{id}", enc(id));
    const reg = await registerHook((m, p, b) => this.callWith(row.base, token, m, p, b), url, { hookId: row.hook_id, hasSecret: !!row.hook_secret });
    const hookId = reg.hookId;
    let sealed = row.hook_secret ?? "";
    let prevSealed: string | null = null;
    let prevUntil: number | null = null;
    if (reg.secret) {
      sealed = await seal(this.secret, reg.secret);
      // 复用别的记录或本地丢了当前 secret 时, 旧值只留着验证 24 小时内的老签名
      if (!reg.created && row.hook_secret) [prevSealed, prevUntil] = [row.hook_secret, now + HOOK_ROTATE_MS];
    } else if (row.hook_secret_prev && row.hook_prev_until && row.hook_prev_until > now) [prevSealed, prevUntil] = [row.hook_secret_prev, row.hook_prev_until];
    this.sql.exec(`UPDATE ${this.table} SET notify = 1, hook_id = ?, hook_secret = ?, hook_secret_prev = ?, hook_prev_until = ?, hook_url = ?, hook_at = ?, hook_run = ? WHERE id = ? AND u = ?`, hookId, sealed, prevSealed, prevUntil, url, now, reg.run === null ? null : Number(reg.run), id, this.uid);
    return this.toNotify(this.row(id));
  }

  // 已注册的回调补订运行事件; 没问到 (连不上) 保持 NULL, hook_at 记下这次, 10 分钟后自动再问
  private async upgradeRun(row: Row, now: number): Promise<void> {
    const token = await unseal(this.secret, row.token);
    const run = await upgradeHook((m, p, b) => this.callWith(row.base, token, m, p, b), row.hook_id!);
    this.sql.exec(`UPDATE ${this.table} SET hook_run = ?, hook_at = ? WHERE id = ? AND u = ?`, run === null ? row.hook_run : Number(run), now, row.id, this.uid);
  }

  /** 这条接入的回调订上了 run.started / run.failed (#1055): 桥接转发后据此等 90 秒推 unacked。 */
  runEvents(id: string): boolean {
    const row = this.row(id);
    return row.notify === 1 && !!row.hook_id && row.hook_run === 1;
  }

  /** 回调验签要用的 id 与 secret (轮换期内新旧两把都在); 没开提醒时返回 null。 */
  async hookSecrets(id: string, now = Date.now()): Promise<{ hookId: string; secrets: string[] } | null> {
    const row = this.row(id);
    if (row.notify !== 1 || !row.hook_id) return null;
    const secrets: string[] = [];
    if (row.hook_secret) secrets.push(await unseal(this.secret, row.hook_secret));
    if (row.hook_secret_prev && row.hook_prev_until && row.hook_prev_until > now) secrets.push(await unseal(this.secret, row.hook_secret_prev));
    return secrets.length ? { hookId: row.hook_id, secrets } : null;
  }

  /** 认领一次投递: 新的, 或处理中超过 CLOUD_AGENT_HOOK_STALE_MS (上次处理被网关超时掐断) 的归这次; 处理完的是 done, 还在处理的是 busy。 */
  claimDelivery(gateway: string, delivery: string, now = Date.now()): "claimed" | "done" | "busy" {
    if (this.sql.exec(`INSERT INTO ${this.deliveryTable} (gateway, delivery, status, at) VALUES (?, ?, 'pending', ?) ON CONFLICT (gateway, delivery) DO UPDATE SET at = excluded.at WHERE status = 'pending' AND at < ?`, gateway, delivery, now, now - CLOUD_AGENT_HOOK_STALE_MS).rowsWritten > 0) return "claimed";
    return this.sql.exec<{ status: string }>(`SELECT status FROM ${this.deliveryTable} WHERE gateway = ? AND delivery = ?`, gateway, delivery).one().status === "done" ? "done" : "busy";
  }

  finishDelivery(gateway: string, delivery: string): void {
    this.sql.exec(`UPDATE ${this.deliveryTable} SET status = 'done' WHERE gateway = ? AND delivery = ?`, gateway, delivery);
  }

  releaseDelivery(gateway: string, delivery: string): void {
    this.sql.exec(`DELETE FROM ${this.deliveryTable} WHERE gateway = ? AND delivery = ?`, gateway, delivery);
  }

  markHook(id: string, status: string, now = Date.now()): void {
    this.sql.exec(`UPDATE ${this.table} SET hook_last_at = ?, hook_last_status = ? WHERE id = ? AND u = ?`, now, status, id, this.uid);
  }

  /** 发出的每条都登记: 页面靠它显示进行中, 回调靠它把 replyTo 对回发出的那条。 */
  recordSent(gateway: string, sent: SentInput, now = Date.now()): void {
    this.sql.exec(
      `INSERT INTO ${this.sentTable} (gateway, message_id, agent_id, agent_name, account_id, project_id, text, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (gateway, message_id) DO UPDATE SET agent_id = excluded.agent_id, agent_name = excluded.agent_name, account_id = excluded.account_id, project_id = excluded.project_id, text = excluded.text, at = excluded.at, status = 'running', done_at = NULL, error = NULL, reply_id = NULL`,
      gateway,
      sent.messageId,
      sent.agentId ?? "",
      sent.agentName ?? null,
      sent.accountId ?? null,
      sent.projectId ?? null,
      sent.text,
      now,
    );
  }

  sentOf(gateway: string, messageId: string): SentRow | undefined {
    return this.sql.exec<SentRow>(`SELECT ${SENT_COLS} FROM ${this.sentTable} WHERE gateway = ? AND message_id = ?`, gateway, messageId).toArray()[0];
  }

  /** 回调到了: 把那条发送标成完成 / 出错 / 中断。 */
  finishRun(gateway: string, messageId: string, status: CloudRunStatus, error?: string, replyId?: string, now = Date.now()): void {
    this.sql.exec(`UPDATE ${this.sentTable} SET status = ?, done_at = ?, error = ?, reply_id = ? WHERE gateway = ? AND message_id = ?`, status, now, error ?? null, replyId ?? null, gateway, messageId);
  }

  /** 最近 24 小时发出的消息与完成情况, 新的在前; 等太久没回调的显示为超时。 */
  runs(gateway: string, now = Date.now()): CloudRun[] {
    this.row(gateway);
    const list = this.sql.exec<SentRow>(`SELECT ${SENT_COLS} FROM ${this.sentTable} INDEXED BY ${sentAtIndex(this.sentTable)} WHERE gateway = ? AND at >= ? ORDER BY at DESC LIMIT ?`, gateway, now - CLOUD_AGENT_RUN_WINDOW_MS, CLOUD_AGENT_RUN_LIMIT).toArray();
    return list.map((r) => {
      const status = (r.status === "running" && now - r.at > CLOUD_AGENT_RUN_TIMEOUT_MS ? "timeout" : r.status) as CloudRunStatus;
      return {
        messageId: r.message_id,
        ...(r.account_id ? { accountId: r.account_id } : {}),
        ...(r.project_id ? { projectId: r.project_id } : {}),
        ...(r.agent_id ? { agentId: r.agent_id } : {}),
        text: r.text,
        at: r.at,
        status,
        ...(r.done_at ? { doneAt: r.done_at } : {}),
        ...(r.error ? { error: r.error } : {}),
        ...(r.reply_id ? { replyId: r.reply_id } : {}),
      };
    });
  }

  /** 后台提醒常开: 还没注册回调的接入注册一次; 失败记下原因, 10 分钟内不再重试。 */
  async ensureNotify(base: string, now = Date.now()): Promise<void> {
    for (const row of this.rows()) {
      // 已开着且问过运行事件的不动; #1055 前注册的补订一次
      if (row.notify === 1 && row.hook_id && row.hook_run !== null) continue;
      if (row.hook_at && now - row.hook_at < HOOK_RETRY_MS) continue;
      try {
        await this.setNotify(row.id, true, base, now);
      } catch (e) {
        this.sql.exec(`UPDATE ${this.table} SET hook_at = ?, hook_last_status = ? WHERE id = ? AND u = ?`, now, `注册失败: ${(e instanceof Error ? e.message : String(e)).slice(0, ERR_MAX)}`, row.id, this.uid);
      }
    }
  }

  async add(input: CloudAgentGatewayInput, now = Date.now()): Promise<CloudAgentGateway> {
    const full = () => this.rows().length >= CLOUD_AGENT_MAX_GATEWAYS;
    const limit = () => new ApiFail(400, "bad_request", `最多 ${CLOUD_AGENT_MAX_GATEWAYS} 条接入`);
    if (full()) throw limit();
    const health = await this.callWith(input.base, input.token, "GET", "/health", undefined, CLOUD_AGENT_HEALTH_MS);
    // health 是公开接口, 证明不了令牌有效; 再取一次工作区验证令牌
    await this.callWith(input.base, input.token, "GET", "/workspace");
    const token = await seal(this.secret, input.token);
    // 验证期间可能有并发的新增, 写入前再查一次上限
    if (full()) throw limit();
    const id = hex(ID_BYTES);
    this.sql.exec(`INSERT INTO ${this.table} (id, name, base, token, at, u) VALUES (?, ?, ?, ?, ?, ?)`, id, input.name, input.base, token, now, this.uid);
    return { id, name: input.name, base: input.base, at: now, health: pick(health, "version") };
  }

  rename(id: string, name: string): void {
    if (this.sql.exec(`UPDATE ${this.table} SET name = ? WHERE id = ? AND u = ?`, name, id, this.uid).rowsWritten === 0) throw notFound(NO_GATEWAY);
  }

  remove(id: string): boolean {
    return this.sql.exec(`DELETE FROM ${this.table} WHERE id = ? AND u = ?`, id, this.uid).rowsWritten > 0;
  }

  /** 停用并清除这个账号的接入与它们的发送, 回调记录。 */
  purge(): number {
    const mine = `SELECT id FROM ${this.table} WHERE u = ?`;
    return (
      this.sql.exec(`DELETE FROM ${this.sentTable} WHERE gateway IN (${mine})`, this.uid).rowsWritten +
      this.sql.exec(`DELETE FROM ${this.deliveryTable} WHERE gateway IN (${mine})`, this.uid).rowsWritten +
      this.sql.exec(`DELETE FROM ${this.table} WHERE u = ?`, this.uid).rowsWritten
    );
  }

  async workspace(id: string): Promise<CloudAgentWorkspace> {
    return normalizeWorkspace(await this.call(id, "GET", "/workspace"));
  }

  /** 改分组 / Agent: 取快照叠改动并校验, 带基线 rev 提交; 落后重读重放一次 (#975); 返回叠好的快照, 不再回读。 */
  private mutate(id: string, build: (current: CloudAgentWorkspace) => CloudAgentGroupPatch): Promise<CloudAgentWorkspace> {
    return retryStale(async () => {
      const current = await this.workspace(id);
      const patch = build(current);
      const next = applyPatch(current, patch);
      // 本次新建或改动的分组这次保留 (#1098), 没动的空分组同步时回收
      const before = new Map(current.groups.map((g) => [g.id, g]));
      const keep = next.groups.filter((g) => { const b = before.get(g.id); return !b || b.name !== g.name || b.parentId !== g.parentId || b.collapsed !== g.collapsed || b.order !== g.order; }).map((g) => g.id);
      await this.call(id, "POST", "/workspace/metadata", withBase(metaBody(next, keep), current.rev));
      return next;
    });
  }

  updateWorkspace(id: string, patch: CloudAgentGroupPatch | ((current: CloudAgentWorkspace) => CloudAgentGroupPatch)): Promise<CloudAgentWorkspace> {
    return this.mutate(id, typeof patch === "function" ? patch : () => patch);
  }

  async quota(id: string): Promise<CloudQuotaReport> {
    return normalizeQuotaReport(await this.call(id, "GET", "/quota"));
  }

  async addGroup(id: string, name: string, parentId?: string): Promise<CloudAgentGroup> {
    const groupId = "g_" + hex(GROUP_BYTES);
    await this.mutate(id, (c) => addGroupPatch(c, groupId, name, parentId));
    return { id: groupId, name, ...(parentId ? { parentId } : {}) };
  }

  async renameGroup(id: string, groupId: string, change: string | CloudAgentGroupChange): Promise<void> {
    await this.mutate(id, (c) => renameGroupPatch(c, groupId, typeof change === "string" ? { name: change } : change));
  }

  async removeGroup(id: string, groupId: string): Promise<void> {
    await this.mutate(id, (c) => removeGroupPatch(c, groupId));
  }

  async agent(id: string, agentId: string): Promise<CloudAgent> {
    const agent = findAgent(await this.workspace(id), agentId);
    if (!agent) throw notFound("Agent 不存在");
    return agent;
  }

  async patchAgent(id: string, agentId: string, change: CloudAgentAgentPatch): Promise<CloudAgent> {
    const next = await this.mutate(id, () => ({ agents: [{ id: agentId, ...change }] }));
    return findAgent(next, agentId)!;
  }

  async projects(id: string, accountId: string): Promise<Array<Record<string, unknown>>> {
    const body = await this.call(id, "GET", `/accounts/${enc(accountId)}/projects`);
    return arr(body.projects).map((p) => ({
      id: str(p.id),
      kind: str(p.kind) || "project",
      title: str(p.title),
      ...(p.favorite === true ? { favorite: true } : {}),
      // 云端新版给毫秒 activityMs; 旧版只有字符串 activityAt
      ...(typeof p.activityMs === "number" && p.activityMs > 0 ? { activityAt: p.activityMs } : Number.isFinite(Date.parse(str(p.activityAt))) ? { activityAt: Date.parse(str(p.activityAt)) } : {}),
      ...(str(p.status) ? { status: str(p.status).toLowerCase() } : {}),
    }));
  }

  async projectMessages(id: string, accountId: string, projectId: string, limit = CLOUD_AGENT_MESSAGE_LIMIT, before?: string): Promise<CloudMessagePage> {
    const body = await this.call(id, "GET", `/accounts/${enc(accountId)}/projects/${enc(projectId)}/messages?limit=${limit}${before ? `&before=${enc(before)}` : ""}`);
    return { messages: arr(body.messages).map(normalizerOf(id, this.row(id).base, accountId)), ...cloudPageOf(body) };
  }

  async sendToProject(id: string, accountId: string, projectId: string, text: string, extra: Obj = {}, ms?: number): Promise<{ accepted: true; projectId: string; messageId?: string }> {
    const body = await withRotate(this, id, accountId, () => this.call(id, "POST", `/accounts/${enc(accountId)}/projects/${enc(projectId)}/messages`, { ...extra, text }, ms));
    const sent: { accepted: true; projectId: string; messageId?: string } = { accepted: true, projectId, ...pick(body, "messageId") };
    if (sent.messageId) this.recordSent(id, { messageId: sent.messageId, accountId, projectId, text });
    return sent;
  }

  /** Agent 的消息, 只打一次远端; 调用方知道会话 (发送返回的 accountId / projectId) 时直接取那个会话。 */
  async messages(id: string, agentId: string, scope: MessageScope = {}, limit = CLOUD_AGENT_MESSAGE_LIMIT): Promise<CloudMessage[]> {
    const safe = Math.max(1, Math.min(CLOUD_AGENT_MAX_MESSAGE_LIMIT, Math.floor(limit)));
    if (scope.accountId && scope.projectId) return (await this.projectMessages(id, scope.accountId, scope.projectId, safe)).messages;
    const body = await this.call(id, "GET", `/bots/${enc(agentId)}/messages?limit=${safe}`);
    return arr(body.messages).map(normalizerOf(id, this.row(id).base));
  }

  /** 只等远端受理就返回; 回复由调用方拿 messageId 轮询 reply。extra 是随消息的其它字段 (如 media, #691), 带图时 ms 放宽。 */
  async send(id: string, agentId: string, text: string, projectId?: string, extra: Obj = {}, ms?: number): Promise<CloudAgentSent> {
    const body = await withRotate(this, id, async () => (await this.agent(id, agentId)).accountId, () => this.call(id, "POST", `/bots/${enc(agentId)}/messages`, { ...extra, text, ...(projectId ? { projectId } : {}) }, ms));
    const sent: CloudAgentSent = { accepted: true, agentId, ...pick(body, "messageId", "accountId", "projectId") };
    if (sent.messageId) this.recordSent(id, { messageId: sent.messageId, agentId, accountId: sent.accountId, projectId: sent.projectId, text });
    return sent;
  }

  /** 按 messageId 精确找回复; 一次远端请求, 找不到或还在生成就 pending。 */
  async reply(id: string, agentId: string, messageId: string, scope: MessageScope = {}): Promise<CloudAgentReply> {
    const { pending, turn } = await this.replyRun(id, agentId, messageId, scope);
    return { messageId, pending, ...(turn[0] ? { reply: turn[0] } : {}) };
  }

  /** 这一回合的全部回复 (#880, 见 replyTurn); 一条都没有或最后一条还在生成就 pending。 */
  async replyRun(id: string, agentId: string, messageId: string, scope: MessageScope = {}): Promise<{ pending: boolean; turn: CloudMessage[] }> {
    const turn = replyTurn(await this.messages(id, agentId, scope), messageId);
    return { pending: !turn.length || stillRunning(turn.at(-1)!), turn };
  }
}
