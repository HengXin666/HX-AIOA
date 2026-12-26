// Bot 工作面板式总览的只读令牌 (#1115 P2): Hub 用 Ed25519 私钥签, 浏览器拿它直连各台 hxoad 的 /v1/overview,
// hxoad 用推送登记时拿到的公钥离线验签。令牌只读总览, 管理令牌永不进浏览器。

// 令牌有效期; 客户端缓存到过期前 OVERVIEW_TOKEN_RENEW_S 再换, 每台设备每天至多取一次
export const OVERVIEW_TOKEN_TTL_S = 86_400;
// 外接令牌 (Agent) 取的只读总览令牌只给 1 小时, 范围是它本来就能用的工作区 (#1115 自测闭环)
export const OVERVIEW_CTX_TOKEN_TTL_S = 3_600;
export const OVERVIEW_TOKEN_RENEW_S = 600;
export const OVERVIEW_TOKEN_PREFIX = "hxov1.";

/** 令牌声明, 与 hxoa internal/server/overview.go 的 OverviewClaims 同形。 */
export type OverviewClaims = {
  v: 1;
  acct: string;
  // 能看的 hxoa 工作区名, "*" 为全部
  spaces: string[];
  // 能看的 AIOA 群 (Hub 转来的行, P3)
  grps?: string[];
  // 能连的主机 (Host 头)
  hosts: string[];
  // 能读令牌事件审计 (含对方 IP) 的接入 id (#1355, hxoad GET /v1/overview/audit); 只有接入主人的令牌带
  audit?: string[];
  iat: number;
  exp: number;
  jti: string;
};

/** 一台可直连的 hxoad: name 是接入名, base 是它的地址 (浏览器连 base + /v1/overview)。 */
export type OverviewHost = { conn: string; name: string; base: string };

/** 连接令牌是谁 (#1667): hxoad 行名只是连接令牌的身份名 (中文被去掉, 如 agent-23), 客户端按它换成接入名, 同一接入的几行并成一行。 */
export type OverviewWho = { grant: string; name: string };

/** who: hxoad 连接令牌 id (行 id 冒号前那段) → 接入; 只含经映射颁发的令牌。 */
export type OverviewTokenReply = { token: string; exp: number; hosts: OverviewHost[]; who?: Record<string, OverviewWho> };

// Hub 顺带推给 hxoad 的总览事件 (#1115 P3, hxoad POST /v1/overview/events, 推送密钥签名): 外接 Agent 等 hxoad 自己看不到的行
export const OVERVIEW_EVENTS_PATH = "/v1/overview/events";
export const OVERVIEW_EXT_PREFIX = "ext:";
// 同一个 Agent 状态没变时至多这么久推一次 (处理中续期)
export const OVERVIEW_FORWARD_MIN_MS = 60_000;
export type OverviewEvent = { id: string; label: string; agent?: string; space?: string; state: "working" | "idle" | "quiet"; step?: string; step_title?: string; attention?: number; at: string };
