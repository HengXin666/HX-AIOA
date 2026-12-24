// 自助线上测试口 (#1195): 外接令牌建一次性测试群, 在里面颁限时群密钥, 验群密钥链路不用主账号凭证
// 密钥只进这个测试群, 群和密钥到期一起删; 每把令牌同时最多一个测试群, 全站同时最多 E2E_ROOMS_MAX 个
import { API_V1 } from "./constants";

export const PATH_CTX_E2E_ROOMS = `${API_V1}/ctx/e2e-rooms`;
export const PATH_CTX_E2E_ROOM = `${PATH_CTX_E2E_ROOMS}/{channel}`;
export const PATH_CTX_E2E_SAY = `${PATH_CTX_E2E_ROOM}/messages`;
export const PATH_CTX_E2E_KEYS = `${PATH_CTX_E2E_ROOM}/keys`;
export const PATH_CTX_E2E_KEY = `${PATH_CTX_E2E_KEYS}/{keyId}`;

// 测试群 id 前缀: 只认这个前缀, 而且只认测试口自己建的, 真实群一律进不去
export const E2E_ROOM_PREFIX = "e2e-ctx-";
export const E2E_TTL_DEFAULT_S = 600;
export const E2E_TTL_MAX_S = 1800;
export const E2E_ROOMS_MAX = 3;
export const E2E_ROOMS_PER_GRANT = 1;
export const E2E_KEYS_PER_ROOM = 2;

export type CtxE2eRoomRequest = { ttl?: number };
export type CtxE2eKeyRequest = { name?: string };
export type CtxE2eSayRequest = { text: string; mention?: boolean };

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
export type CtxE2eCleared = { channel: string; deleted: number; keysLeft: number; agentsLeft: number; messagesLeft: number };
