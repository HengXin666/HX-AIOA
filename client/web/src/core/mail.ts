import {
  MAIL_PAGE_DEFAULT,
  PATH_MAIL,
  PATH_MAIL_BODY,
  PATH_MAIL_FACETS,
  PATH_MAIL_FORWARD,
  QUERY_ACCOUNT,
  QUERY_BEFORE,
  QUERY_CATEGORY,
  QUERY_LIMIT,
  QUERY_MAIL_SEARCH,
  QUERY_VENDOR,
  type MailBody,
  type MailFacets,
  type MailList,
} from "@hx-aioa/protocol";
import { api, fill } from "./auth";

export type MailQuery = { vendor?: string; category?: string; account?: string; q?: string; before?: number };

// 邮件群 (对照安卓 MailApi.kt): 列表与筛选走服务端索引, 正文另取
export function mailList(p: MailQuery): Promise<MailList> {
  const qs = new URLSearchParams({ [QUERY_LIMIT]: String(MAIL_PAGE_DEFAULT) });
  if (p.vendor) qs.set(QUERY_VENDOR, p.vendor);
  if (p.category) qs.set(QUERY_CATEGORY, p.category);
  if (p.account !== undefined) qs.set(QUERY_ACCOUNT, p.account);
  if (p.q) qs.set(QUERY_MAIL_SEARCH, p.q);
  if (p.before) qs.set(QUERY_BEFORE, String(p.before));
  return api<MailList>(`${PATH_MAIL}?${qs}`);
}

export const mailFacets = (): Promise<MailFacets> => api<MailFacets>(PATH_MAIL_FACETS);

export async function mailBody(id: string): Promise<string> {
  return (await api<MailBody>(fill(PATH_MAIL_BODY, id))).html;
}

export async function mailForward(id: string, channel: string): Promise<void> {
  await api(fill(PATH_MAIL_FORWARD, id), { method: "POST", body: JSON.stringify({ channel }) });
}


// 已读 (对照安卓 MailSeen): 本机记, 第一次用之前的信都算读过; 最多记这么多条
const SEEN_KEY = "aioa.mail.seen";
const SEEN_MAX = 2000;
type Seen = { since: number; ids: string[] };
function readSeen(): Seen {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null") as Seen | null;
    if (v && typeof v.since === "number" && Array.isArray(v.ids)) return v;
  } catch {
    // 坏数据当没有
  }
  const fresh = { since: Date.now(), ids: [] };
  localStorage.setItem(SEEN_KEY, JSON.stringify(fresh));
  return fresh;
}
let seen = readSeen();
let seenSet = new Set(seen.ids);
const saveSeen = () => localStorage.setItem(SEEN_KEY, JSON.stringify(seen));

export const mailUnread = (id: string, ts: number): boolean => ts > seen.since && !seenSet.has(id);
export function markMailSeen(id: string): void {
  if (seenSet.has(id)) return;
  seen = { since: seen.since, ids: [...seen.ids, id].slice(-SEEN_MAX) };
  seenSet = new Set(seen.ids);
  saveSeen();
}
/** 全部已读: 把起点挪到现在。 */
export function markAllMailSeen(): void {
  seen = { since: Date.now(), ids: [] };
  seenSet = new Set();
  saveSeen();
}
