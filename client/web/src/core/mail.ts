import {
  MAIL_PAGE_DEFAULT,
  PATH_MAIL,
  PATH_MAIL_BODY,
  PATH_MAIL_FACETS,
  PATH_EVENT_BY_SEQ,
  PATH_MAIL_FORWARD,
  PATH_MAIL_ITEM,
  QUERY_MODE,
  QUERY_ACCOUNT,
  QUERY_BEFORE,
  QUERY_CATEGORY,
  QUERY_LIMIT,
  QUERY_MAIL_SEARCH,
  QUERY_VENDOR,
  type MailBody,
  type MailFacets,
  type MailForwardInput,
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
  await api(fill(PATH_MAIL_FORWARD, id), { method: "POST", body: JSON.stringify({ channel } satisfies MailForwardInput) });
}

/** 转发到已验证的邮箱 (#2284): 服务端发纯文本, 不带附件。 */
export async function mailForwardEmail(id: string, email: string): Promise<void> {
  await api(fill(PATH_MAIL_FORWARD, id), { method: "POST", body: JSON.stringify({ email } satisfies MailForwardInput) });
}


// 已读 (对照安卓 MailSeen): 本机记, 第一次用之前的信都算读过; 最多记这么多条
const SEEN_KEY = "aioa.mail.seen";
const SEEN_MAX = 2000;
type Seen = { since: number; ids: string[]; unseen?: string[] };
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

export const mailUnread = (id: string, ts: number): boolean => Boolean(seen.unseen?.includes(id)) || (ts > seen.since && !seenSet.has(id));
export function markMailSeen(id: string): void {
  if (seenSet.has(id) && !seen.unseen?.includes(id)) return;
  seen = { since: seen.since, ids: [...seen.ids.filter((x) => x !== id), id].slice(-SEEN_MAX), unseen: seen.unseen?.filter((x) => x !== id) };
  seenSet = new Set(seen.ids);
  saveSeen();
}
/** 标为未读 (右键菜单): 单独记下, 打开时再清掉。 */
export function markMailUnseen(id: string): void {
  seen = { ...seen, ids: seen.ids.filter((x) => x !== id), unseen: [...(seen.unseen ?? []).filter((x) => x !== id), id].slice(-SEEN_MAX) };
  seenSet = new Set(seen.ids);
  saveSeen();
}
/** 全部已读: 把起点挪到现在。 */
export function markAllMailSeen(): void {
  seen = { since: Date.now(), ids: [], unseen: [] };
  seenSet = new Set();
  saveSeen();
}

/** 删除一封: 存在邮件插件后端的信 (#1594, 没有 seq) 走邮件接口, 改前的旧信和删消息同一个接口。 */
export async function mailRemove(m: { id: string; seq: number }): Promise<void> {
  if (!m.seq) return void (await api(fill(PATH_MAIL_ITEM, m.id), { method: "DELETE" }));
  await api(`${fill(PATH_EVENT_BY_SEQ, String(m.seq))}?${QUERY_MODE}=delete`, { method: "DELETE" });
}
