import { VIEW_FETCH_TIMEOUT_MS, type BgmMine, type BgmReview, type ViewFetch } from "@hx-aioa/protocol";
import { API, EP_MAX, EP_WATCHED, OAUTH_TOKEN, SUBJECT_ANIME, USER_AGENT, WRITE_TIMEOUT_MS } from "./constants";
import { type Grant, calendarOf, collectionsOf, episodesOf, grantOf, searchOf, usernameOf, detailOf, mineOf, castOf } from "./model";

/** bgm 没取到: status 是 bgm 的 HTTP 状态 (0 表示网络不通或超时), 401 表示令牌失效; retryAfter 是 429 时 bgm 要求等的毫秒数。 */
export class BgmError extends Error {
  constructor(
    readonly status: number,
    text: string,
    readonly retryAfter = 0,
  ) {
    super(text);
  }
}

/** Retry-After 头: 秒数或 HTTP 日期, 转成从 now 起要等的毫秒数; 没有或认不出是 0。 */
export function retryAfterOf(v: string | null, now: number): number {
  if (!v) return 0;
  const sec = Number(v);
  if (Number.isFinite(sec)) return Math.max(sec * 1000, 0);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(at - now, 0) : 0;
}

const failText = (status: number) => (status === 401 ? "bgm 令牌无效或已过期" : status === 429 ? "bgm.tv 限流 (429), 稍后再写" : `bgm.tv 返回 ${status}`);

export type OAuthApp = { id: string; secret: string; redirect: string };

/** 公开只读请求的写法 (#1097): 服务端自己取与交给客户端直连共用同一份, 都不带令牌。 */
export type BgmReq = Omit<ViewFetch, "key">;
const JSON_POST = { "Content-Type": "application/json" };
export const bgmReq = {
  calendar: (): BgmReq => ({ url: `${API}/calendar` }),
  search: (keyword: string, limit: number, offset: number, extra: { filter: Record<string, string[]>; sort?: string } = { filter: {} }): BgmReq => ({
    url: `${API}/v0/search/subjects?limit=${limit}&offset=${offset}`,
    method: "POST",
    headers: JSON_POST,
    body: JSON.stringify({ keyword, ...(extra.sort ? { sort: extra.sort } : {}), filter: { ...extra.filter, type: [SUBJECT_ANIME] } }),
  }),
  collections: (user: string, type: number | undefined, limit: number, offset: number): BgmReq => {
    const q = new URLSearchParams({ subject_type: String(SUBJECT_ANIME), limit: String(limit), offset: String(offset) });
    if (type) q.set("type", String(type));
    return { url: `${API}/v0/users/${encodeURIComponent(user)}/collections?${q}` };
  },
};
// 收藏回包里有私密条目: 不带令牌的直连看不到它们, 这个账号的收藏就只由服务端带令牌取
export const hasPrivate = (raw: unknown): boolean => {
  const d = (raw as { data?: unknown } | null)?.data;
  return Array.isArray(d) && d.some((x) => (x as { private?: unknown } | null)?.private === true);
};
const send = (r: BgmReq): RequestInit => ({ method: r.method ?? "GET", ...(r.headers ? { headers: r.headers } : {}), ...(r.body ? { body: r.body } : {}) });

/** 只管和 bgm 说话 (出网经宿主按清单放行的 fetch), 回包在这里解析成自己的类型。 */
export class BgmClient {
  constructor(private readonly fetch: typeof globalThis.fetch) {}

  /** timeout 默认按界面取数的上限; 写回在后台跑, 用 WRITE_TIMEOUT_MS (bgm 写接口常要好几秒)。 */
  async call(url: string, init: RequestInit = {}, token?: string, empty = false, timeout = VIEW_FETCH_TIMEOUT_MS): Promise<unknown> {
    const headers = new Headers(init.headers);
    headers.set("User-Agent", USER_AGENT);
    headers.set("Accept", "application/json");
    if (token) headers.set("Authorization", `Bearer ${token}`);
    let res: Response;
    try {
      res = await this.fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeout) });
    } catch (e) {
      const late = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      throw new BgmError(0, late ? `bgm.tv ${timeout / 1000} 秒没响应` : `连不上 bgm.tv: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok) throw new BgmError(res.status, failText(res.status), res.status === 429 ? retryAfterOf(res.headers.get("Retry-After"), Date.now()) : 0);
    if (empty) return null;
    try {
      return await res.json();
    } catch {
      throw new BgmError(res.status, "bgm.tv 回包不是 JSON");
    }
  }

  calendar = async () => calendarOf(await this.call(bgmReq.calendar().url));

  /** extra 是筛选 (#969): 并进 filter 的条件与 sort; 只搜动画。 */
  search = async (keyword: string, limit: number, offset: number, extra: { filter: Record<string, string[]>; sort?: string } = { filter: {} }) => {
    const r = bgmReq.search(keyword, limit, offset, extra);
    return searchOf(await this.call(r.url, send(r)));
  };

  me = async (token: string) => usernameOf(await this.call(`${API}/v0/me`, {}, token));

  /** 带令牌取收藏 (含私密条目); priv 表示里面有私密条目。 */
  collections = async (token: string, user: string, type: number | undefined, limit: number, offset: number) => {
    const raw = await this.call(bgmReq.collections(user, type, limit, offset).url, {}, token);
    return { page: collectionsOf(raw), priv: hasPrivate(raw) };
  };

  /** 我对这部番正片的章节收藏, 按集排好 (正片最多 EP_MAX 集一页取完); 写回前核对时传 WRITE_TIMEOUT_MS。 */
  episodes = async (token: string, subject: number, timeout?: number) => episodesOf(await this.call(`${API}/v0/users/-/collections/${subject}/episodes?episode_type=0&limit=${EP_MAX}&offset=0`, {}, token, false, timeout));

  /** 把这些集标成看过 (bgm 会顺带重算条目的完成度); 成功回 204。 */
  markWatched = async (token: string, subject: number, ids: number[]) => {
    await this.call(`${API}/v0/users/-/collections/${subject}/episodes`, { method: "PATCH", headers: JSON_POST, body: JSON.stringify({ episode_id: ids, type: EP_WATCHED }) }, token, true, WRITE_TIMEOUT_MS);
  };

  /** 条目详情 (公开)。 */
  subject = async (id: number) => {
    const d = detailOf(await this.call(`${API}/v0/subjects/${id}`));
    if (!d) throw new BgmError(502, "bgm 条目回包缺 id");
    return d;
  };

  /** 条目的角色与声优 (公开)。 */
  characters = async (id: number) => castOf(await this.call(`${API}/v0/subjects/${id}/characters`));

  /** 我对这部番的收藏; 没收藏 bgm 回 404。 */
  mine = async (token: string, user: string, subject: number): Promise<BgmMine> => {
    try {
      return mineOf(await this.call(`${API}/v0/users/${encodeURIComponent(user)}/collections/${subject}`, {}, token));
    } catch (e) {
      if (e instanceof BgmError && e.status === 404) return null;
      throw e;
    }
  };

  /** 设收藏状态 (想看, 在看 ...); 没收藏时新建, 成功回 202 或 204。 */
  collect = async (token: string, subject: number, type: number) => {
    await this.call(`${API}/v0/users/-/collections/${subject}`, { method: "POST", headers: JSON_POST, body: JSON.stringify({ type }) }, token, true, WRITE_TIMEOUT_MS);
  };

  /** 改已收藏条目的评分, 短评, 标签 (#947); 没收藏 bgm 回 404。 */
  review = async (token: string, subject: number, r: BgmReview) => {
    await this.call(`${API}/v0/users/-/collections/${subject}`, { method: "PATCH", headers: JSON_POST, body: JSON.stringify({ rate: r.rate, comment: r.comment, tags: r.tags, ...(r.private === undefined ? {} : { private: r.private }) }) }, token, true, WRITE_TIMEOUT_MS);
  };

  /** 单集状态 (#942): 1 想看, 2 看过, 3 抛弃, 0 取消; 成功回 204。 */
  episode = async (token: string, ep: number, type: number) => {
    await this.call(`${API}/v0/users/-/collections/-/episodes/${ep}`, { method: "PUT", headers: JSON_POST, body: JSON.stringify({ type }) }, token, true, WRITE_TIMEOUT_MS);
  };

  /** 授权码换令牌, 或用 refresh 续期; client_secret 只在这一个请求体里出现。 */
  async grant(app: OAuthApp, by: { code: string; state: string } | { refresh: string }, now: number): Promise<Grant> {
    const form = new URLSearchParams({ client_id: app.id, client_secret: app.secret, redirect_uri: app.redirect });
    if ("code" in by) {
      form.set("grant_type", "authorization_code");
      form.set("code", by.code);
      form.set("state", by.state);
    } else {
      form.set("grant_type", "refresh_token");
      form.set("refresh_token", by.refresh);
    }
    const body = await this.call(OAUTH_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString() });
    const g = grantOf(body, now);
    if (!g) throw new BgmError(502, "bgm 换令牌的回包缺 access_token");
    return g;
  }
}
