import { HXOA_PLUGIN, OVERVIEW_CTX_TOKEN_TTL_S, OVERVIEW_TOKEN_PREFIX, OVERVIEW_TOKEN_TTL_S, type AgentWsList, PATH_OVERVIEW_TOKEN, type OverviewClaims, type OverviewHost, type OverviewTokenReply, type OverviewWho } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, ERR_FORBIDDEN, GET } from "../constants";
import { ROOM, route, type ReqCtx, type Route } from "../core";
import { ApiFail, json } from "../http";
import { personOf } from "../plugins/who";
import type { HxoaHub } from "./plugin";
import { adoptLegacy, HT } from "./tables";

// 总览只读令牌 (#1115 P2): Hub 一把 Ed25519 密钥 (私钥用加密管理令牌的同一把服务端密钥加密落库, 不出 DO),
// 公钥随推送登记交给 hxoad; 浏览器每天取一次令牌, 之后打开和挂着总览都不再请求 Hub。
const ALG = { name: "Ed25519" } as const;
const KEY_ID = 1;

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const b64url = (b: ArrayBuffer | Uint8Array) => b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const enc = new TextEncoder();

type KeyRow = { pub: string; priv: string };

export class OverviewKeys {
  private cached: { pub: string; key: CryptoKey } | null = null;

  constructor(
    private readonly sql: SqlStorage,
    private readonly seal: (t: string) => Promise<string>,
    private readonly open: (t: string) => Promise<string>,
  ) {}

  /** 公钥 (base64 原始 32 字节) 与私钥; 第一次用时生成并落库一行。 */
  async key(): Promise<{ pub: string; key: CryptoKey }> {
    if (this.cached) return this.cached;
    // 建表惰性到第一次用时 (发令牌或登记推送), 不随每次 Hub 唤醒跑
    adoptLegacy(this.sql, "ov_key");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.ovKey} (id INTEGER PRIMARY KEY, pub TEXT NOT NULL, priv TEXT NOT NULL)`);
    const row = this.sql.exec<KeyRow>(`SELECT pub, priv FROM ${HT.ovKey} WHERE id = ?`, KEY_ID).toArray()[0];
    if (row) {
      const jwk = JSON.parse(await this.open(row.priv)) as JsonWebKey;
      this.cached = { pub: row.pub, key: await crypto.subtle.importKey("jwk", jwk, ALG, false, ["sign"]) };
      return this.cached;
    }
    const pair = (await crypto.subtle.generateKey(ALG, true, ["sign", "verify"])) as CryptoKeyPair;
    const pub = b64((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
    this.sql.exec(`INSERT INTO ${HT.ovKey} (id, pub, priv) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING`, KEY_ID, pub, await this.seal(JSON.stringify(jwk)));
    this.cached = null;
    return this.key();
  }

  async pub(): Promise<string> {
    return (await this.key()).pub;
  }

  /** hxov1.<base64url 声明>.<base64url 签名>, 签的是前两段 (同 hxoa SignOverviewToken)。 */
  async sign(c: OverviewClaims): Promise<string> {
    const head = OVERVIEW_TOKEN_PREFIX + b64url(enc.encode(JSON.stringify(c)));
    const sig = await crypto.subtle.sign(ALG, (await this.key()).key, enc.encode(head));
    return `${head}.${b64url(sig)}`;
  }
}

const hostOf = (base: string): string => {
  try {
    return new URL(base).host.toLowerCase();
  } catch {
    return "";
  }
};

/**
 * 切点 perm.check 动作 overview.token.issue 的 core: 实现: 只发给接入主人本人, 只含他自己的接入 (同活动页能看到的范围),
 * spaces 为 "*"; 主机只列推送已登记上总览公钥的接入, 其余的浏览器连了也会被拒。
 */
/** 接入名查询: 外接令牌 id → 名字, 没了返回 undefined。 */
export type GrantName = (grant: string) => string | undefined;

/** 这些主机上经映射颁发的连接令牌各是哪个接入 (#1667); 只读关联表, 不请求 hxoad。 */
export function overviewWho(hub: HxoaHub, conns: readonly string[], nameOf: GrantName): Record<string, OverviewWho> {
  const who: Record<string, OverviewWho> = {};
  for (const conn of conns)
    for (const l of hub.mappings.links(conn)) {
      const name = nameOf(l.grant);
      if (name && !who[l.tok]) who[l.tok] = { grant: l.grant, name };
    }
  return who;
}

export async function issueOverviewToken(hub: HxoaHub, uid: string, now = Date.now(), nameOf: GrantName = () => undefined): Promise<OverviewTokenReply> {
  const hosts: OverviewHost[] = hub
    .of(uid)
    .bases()
    .filter((c) => hub.push.get(c.id)?.ov === 1)
    .map((c) => ({ conn: c.id, name: c.name, base: c.base.replace(/\/+$/, "") }));
  // 主人的令牌带 audit: 浏览器拿它到 hxoad 直连读令牌事件审计 (#1355)
  const r = await signFor(hub, uid, ["*"], hosts, OVERVIEW_TOKEN_TTL_S, now, hosts.map((h) => h.conn));
  return { ...r, who: overviewWho(hub, hosts.map((h) => h.conn), nameOf) };
}

/**
 * 切点 perm.check 动作 overview.token.issue 的 core (外接令牌): Agent 只拿它本来就能用的工作区 (agent.workspaces 列出的候选,
 * 同 hxaioa workspaces), spaces 是这些工作区在 hxoad 上的名字, 1 小时有效, acct 记成 ctx:<令牌 id>; 不含任何连接令牌。
 */
export async function overviewTokenForAgent(hub: HxoaHub, grantId: string, list: AgentWsList, now = Date.now(), rooms: string[] = [], nameOf: GrantName = () => undefined): Promise<OverviewTokenReply> {
  const cands = list.workspaces.flatMap((w) => w.candidates);
  // 工作区名 + 它能读的群名 (Hub 转来的外接 Agent 行按所在群名归类, #1115 P3)
  const spaces = [...new Set([...cands.map((c) => c.name), ...rooms].filter(Boolean))];
  const hosts: OverviewHost[] = [];
  for (const conn of new Set(cands.map((c) => c.conn))) {
    const row = hub.push.get(conn);
    if (row?.ov !== 1) continue;
    const c = hub.of(row.u).bases().find((b) => b.id === conn);
    if (c) hosts.push({ conn, name: c.name, base: c.base.replace(/\/+$/, "") });
  }
  const r = await signFor(hub, `ctx:${grantId}`, spaces, hosts, OVERVIEW_CTX_TOKEN_TTL_S, now);
  return { ...r, who: overviewWho(hub, hosts.map((h) => h.conn), nameOf) };
}

async function signFor(hub: HxoaHub, acct: string, spaces: string[], hosts: OverviewHost[], ttl: number, now: number, audit?: string[]): Promise<OverviewTokenReply> {
  const iat = Math.floor(now / 1000);
  const exp = iat + ttl;
  const jti = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const claims: OverviewClaims = { v: 1, acct, spaces, hosts: [...new Set(hosts.map((h) => hostOf(h.base)).filter(Boolean))], ...(audit ? { audit } : {}), iat, exp, jti };
  return { token: await hub.ovKeys.sign(claims), exp: exp * 1000, hosts };
}

/** GET /api/v1/overview/token: 每台设备每天取一次 (1 W + 1 DO / 天), 之后总览全走直连。 */
async function token(c: ReqCtx): Promise<Response> {
  const uid = personOf(c.core, c.who);
  if (!uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  const hub = c.core.l2a.get(HXOA_PLUGIN) as HxoaHub;
  return json(await issueOverviewToken(hub, uid, Date.now(), (g) => c.core.ctx.store.grant(g)?.name));
}

export const OVERVIEW_TOKEN_ROUTES: Route[] = [route(GET, PATH_OVERVIEW_TOKEN, ROOM, (c) => token(c))];
