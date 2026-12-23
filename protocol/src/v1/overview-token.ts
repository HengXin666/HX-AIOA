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
  iat: number;
  exp: number;
  jti: string;
};

/** 一台可直连的 hxoad: name 是接入名, base 是它的地址 (浏览器连 base + /v1/overview)。 */
export type OverviewHost = { conn: string; name: string; base: string };

export type OverviewTokenReply = { token: string; exp: number; hosts: OverviewHost[] };
