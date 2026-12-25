import { API_V1 } from "./constants";
import type { MentionDelivery } from "./ctx";

// 一次问一个群里自己发的多条 @ 的投递状态 (#1578): ?seqs=1,2,3, 最多 MENTION_STATUS_BATCH_MAX 条; 每条同 PATH_CHAT_MENTION_STATUS, 问不到的 seq (不存在, 不在本群, 不是自己发的) 不给
export const PATH_CHAT_MENTION_STATUSES = `${API_V1}/chats/{channel}/mentions`;
export const MENTION_STATUS_SEQS_Q = "seqs";
export const MENTION_STATUS_BATCH_MAX = 50;
export type MentionDeliveriesAt = { at: Record<string, MentionDelivery[]> };

