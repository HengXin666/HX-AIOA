// 自助线上测试口 (#1195): 外接令牌建一次性测试群, 在里面颁限时群密钥, 验群密钥链路不用主账号凭证
// 密钥只进这个测试群, 群和密钥到期一起删; 每把令牌同时最多一个测试群, 全站同时最多 E2E_ROOMS_MAX 个
import { API_V1 } from "./constants";

export const PATH_CTX_E2E_ROOMS = `${API_V1}/ctx/e2e-rooms`;
export const PATH_CTX_E2E_ROOM = `${PATH_CTX_E2E_ROOMS}/{channel}`;
export const PATH_CTX_E2E_SAY = `${PATH_CTX_E2E_ROOM}/messages`;
export const PATH_CTX_E2E_KEYS = `${PATH_CTX_E2E_ROOM}/keys`;
export const PATH_CTX_E2E_KEY = `${PATH_CTX_E2E_KEYS}/{keyId}`;
// 测试成员与测试员登录 (#1295): 群里造一次性账号验成员相关界面 (@ 名单, 成员列表), 测试员拿一对令牌登已部署 Web; 账号与群同删
export const PATH_CTX_E2E_MEMBERS = `${PATH_CTX_E2E_ROOM}/members`;
export const PATH_CTX_E2E_SESSION = `${PATH_CTX_E2E_ROOM}/session`;

// 测试群 id 前缀: 只认这个前缀, 而且只认测试口自己建的, 真实群一律进不去
export const E2E_ROOM_PREFIX = "e2e-ctx-";
export const E2E_TTL_DEFAULT_S = 600;
export const E2E_TTL_MAX_S = 1800;
export const E2E_ROOMS_MAX = 3;
export const E2E_ROOMS_PER_GRANT = 1;
export const E2E_KEYS_PER_ROOM = 2;
export const E2E_MEMBERS_MAX = 80;

export type CtxE2eRoomRequest = { ttl?: number };
export type CtxE2eKeyRequest = { name?: string };
export type CtxE2eSayRequest = { text: string; mention?: boolean };
// names: 按顺序给的显示名 (进群时间按这个顺序), 不够 count 的写 "测试成员 NN"
export type CtxE2eMembersRequest = { count: number; names?: string[] };
export type CtxE2eMembersAdded = { members: { id: string; name: string; display: string }[]; total: number };
// 测试员: 群管理员身份的一次性账号, refresh 写进 Web 的 localStorage (aioa.refresh) 即登录
export type CtxE2eSession = { user: { id: string; name: string; display: string }; access: string; refresh: string };

export type CtxE2eKeyView = { keyId: string; name: string; expires: number; ws: number; next: number };

/** 测试群现在的样子: 剩几把 key, 谁在监听, 每把 key 走旧入口的次数 (role=chat 长连记在 ws)。 */
export type CtxE2eRoomView = {
  channel: string;
  title: string;
  expires: number;
  keys: CtxE2eKeyView[];
  listening: string[];
  messages: number;
};

export type CtxE2eKeyCreated = { key: string; keyId: string; name: string; expires: number };

/** 删测试群的结果: 删了多少条消息, 删完后还剩的密钥与 Agent (应都是 0)。 */
export type CtxE2eCleared = { channel: string; deleted: number; keysLeft: number; agentsLeft: number; messagesLeft: number; usersLeft?: number };
