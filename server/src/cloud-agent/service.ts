import {
  CLOUD_AGENT_CODE,
  CLOUD_AGENT_EVENTS,
  CLOUD_AGENT_HEALTH_MS,
  CLOUD_AGENT_MAX_GATEWAYS,
  CLOUD_AGENT_MAX_MESSAGE_LIMIT,
  CLOUD_AGENT_MESSAGE_LIMIT,
  CLOUD_AGENT_TIMEOUT_MS,
  type CloudAgent,
  type CloudAgentAgentPatch,
  type CloudAgentDirect,
  type CloudAgentGateway,
  type CloudAgentGatewayInput,
  type CloudAgentGroup,
  type CloudAgentGroupPatch,
  type CloudAgentReply,
  type CloudAgentSent,
  type CloudAgentWorkspace,
  type CloudMessage,
  type CloudQuotaReport,
} from "@hx-aioa/protocol";
import type { Env } from "../env";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { normalizeQuotaReport } from "./quota";
import { normalizeMessage, stillRunning } from "./render";
import { addGroupPatch, applyPatch, findAgent, metaBody, normalizeWorkspace, removeGroupPatch, renameGroupPatch } from "./workspace";
import type { WatchStore } from "./watch";

type Row = { id: string; name: string; base: string; token: string; at: number };
type Obj = Record<string, unknown>;
/** 消息从哪取: 给了 accountId + projectId 直接取那个会话, 否则取 Agent 当前的消息; 都只打一次远端。 */
export type MessageScope = { accountId?: string; projectId?: string };

const ID_BYTES = 4;
const GROUP_BYTES = 3;
const PREFIX = "/api/v1";
const PASS = [400, 401, 403, 404, 409, 429];
const ERR_MAX = 200;
const NO_GATEWAY = "没有这条云 Agent 接入";
const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const enc = encodeURIComponent;
const pick = (body: Obj, ...keys: string[]) => Object.fromEntries(keys.filter((k) => str(body[k])).map((k) => [k, str(body[k])]));
const notFound = (text: string) => new ApiFail(404, "not_found", text);

/** 一条消息的回复: messageId 本身是回复就用它; 是发出的消息就取它之后, 下一条用户消息之前的第一条回复。 */
export function matchReply(list: CloudMessage[], messageId: string): CloudMessage | undefined {
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  const at = sorted.findIndex((m) => m.id === messageId);
  if (at < 0) return undefined;
  if (sorted[at]!.role === "assistant") return sorted[at];
  const next = sorted[at + 1];
  return next?.role === "assistant" ? next : undefined;
}

/**
 * 云 Agent 网关: 每条接入 = 名字 + 地址 + 访问令牌 (AES-GCM 密文), 服务端带令牌转发到远端 <base>/api/v1/*。
 * 出网只走宿主给的受约束 fetch; 每个接口最多打一到两次远端, 不在 Hub 里长等或挂流。
 */
export class CloudAgentService {
  // 实时提醒: 正在盯的消息 (插件 create 时挂上)
  watches?: WatchStore;

  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    private readonly table: string,
    private readonly fetch: typeof globalThis.fetch,
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, name TEXT NOT NULL, base TEXT NOT NULL, token TEXT NOT NULL, at INTEGER NOT NULL)`);
  }

  private get secret(): string {
    return this.env.TOKEN_SECRET || this.env.AUTH_TOKEN;
  }

  private rows(): Row[] {
    return this.sql.exec<Row>(`SELECT id, name, base, token, at FROM ${this.table} ORDER BY at`).toArray();
  }

  private row(id: string): Row {
    const row = this.sql.exec<Row>(`SELECT id, name, base, token, at FROM ${this.table} WHERE id = ?`, id).toArray()[0];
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
      throw new ApiFail(pass ? res.status : 502, CLOUD_AGENT_CODE, pass && message ? message : `云端接口返回 ${res.status}`);
    }
    return parsed;
  }

  private async call(id: string, method: string, path: string, body?: unknown, ms?: number): Promise<Obj> {
    const row = this.row(id);
    return this.callWith(row.base, await unseal(this.secret, row.token), method, path, body, ms);
  }

  /** 客户端直连远端事件流用 (#187): 只给主人, 客户端只放内存不落盘。 */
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
        const item: CloudAgentGateway = { id: row.id, name: row.name, base: row.base, at: row.at };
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
    this.sql.exec(`INSERT INTO ${this.table} (id, name, base, token, at) VALUES (?, ?, ?, ?, ?)`, id, input.name, input.base, token, now);
    return { id, name: input.name, base: input.base, at: now, health: pick(health, "version") };
  }

  rename(id: string, name: string): void {
    if (this.sql.exec(`UPDATE ${this.table} SET name = ? WHERE id = ?`, name, id).rowsWritten === 0) throw notFound(NO_GATEWAY);
  }

  remove(id: string): boolean {
    return this.sql.exec(`DELETE FROM ${this.table} WHERE id = ?`, id).rowsWritten > 0;
  }

  purge(): number {
    return this.sql.exec(`DELETE FROM ${this.table}`).rowsWritten;
  }

  async workspace(id: string): Promise<CloudAgentWorkspace> {
    return normalizeWorkspace(await this.call(id, "GET", "/workspace"));
  }

  /** 改分组 / Agent: 取一次快照, 本地叠改动并校验, 提交一次; 返回叠好的快照, 不再回读。 */
  private async mutate(id: string, build: (current: CloudAgentWorkspace) => CloudAgentGroupPatch): Promise<CloudAgentWorkspace> {
    const current = await this.workspace(id);
    const next = applyPatch(current, build(current));
    await this.call(id, "POST", "/workspace/metadata", metaBody(next));
    return next;
  }

  updateWorkspace(id: string, patch: CloudAgentGroupPatch): Promise<CloudAgentWorkspace> {
    return this.mutate(id, () => patch);
  }

  async quota(id: string): Promise<CloudQuotaReport> {
    return normalizeQuotaReport(await this.call(id, "GET", "/quota"));
  }

  async addGroup(id: string, name: string): Promise<CloudAgentGroup> {
    const groupId = "g_" + hex(GROUP_BYTES);
    await this.mutate(id, (c) => addGroupPatch(c, groupId, name));
    return { id: groupId, name };
  }

  async renameGroup(id: string, groupId: string, name: string): Promise<void> {
    await this.mutate(id, (c) => renameGroupPatch(c, groupId, name));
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
      ...pick(p, "activityAt"),
    }));
  }

  async projectMessages(id: string, accountId: string, projectId: string, limit = CLOUD_AGENT_MESSAGE_LIMIT): Promise<CloudMessage[]> {
    const body = await this.call(id, "GET", `/accounts/${enc(accountId)}/projects/${enc(projectId)}/messages?limit=${limit}`);
    return arr(body.messages).map(normalizeMessage);
  }

  async sendToProject(id: string, accountId: string, projectId: string, text: string): Promise<{ accepted: true; projectId: string; messageId?: string }> {
    const body = await this.call(id, "POST", `/accounts/${enc(accountId)}/projects/${enc(projectId)}/messages`, { text });
    return { accepted: true, projectId, ...pick(body, "messageId") };
  }

  /** Agent 的消息, 只打一次远端; 调用方知道会话 (发送返回的 accountId / projectId) 时直接取那个会话。 */
  async messages(id: string, agentId: string, scope: MessageScope = {}, limit = CLOUD_AGENT_MESSAGE_LIMIT): Promise<CloudMessage[]> {
    const safe = Math.max(1, Math.min(CLOUD_AGENT_MAX_MESSAGE_LIMIT, Math.floor(limit)));
    if (scope.accountId && scope.projectId) return this.projectMessages(id, scope.accountId, scope.projectId, safe);
    const body = await this.call(id, "GET", `/bots/${enc(agentId)}/messages?limit=${safe}`);
    return arr(body.messages).map(normalizeMessage);
  }

  /** 只等远端受理就返回; 回复由调用方拿 messageId 轮询 reply。 */
  async send(id: string, agentId: string, text: string, projectId?: string): Promise<CloudAgentSent> {
    const body = await this.call(id, "POST", `/bots/${enc(agentId)}/messages`, { text, ...(projectId ? { projectId } : {}) });
    return { accepted: true, agentId, ...pick(body, "messageId", "accountId", "projectId") };
  }

  /** 按 messageId 精确找回复; 一次远端请求, 找不到或还在生成就 pending。 */
  async reply(id: string, agentId: string, messageId: string, scope: MessageScope = {}): Promise<CloudAgentReply> {
    const reply = matchReply(await this.messages(id, agentId, scope), messageId);
    return { messageId, pending: !reply || stillRunning(reply), ...(reply ? { reply } : {}) };
  }
}
