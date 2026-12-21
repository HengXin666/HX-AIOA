import type { BgmMine, BgmReview } from "@hx-aioa/protocol";
import { API, EP_MAX, EP_WATCHED, OAUTH_TOKEN, SUBJECT_ANIME, USER_AGENT } from "./constants";
import { type Grant, calendarOf, collectionsOf, episodesOf, grantOf, searchOf, usernameOf, detailOf, mineOf, castOf } from "./model";

/** bgm 没取到: status 是 bgm 的 HTTP 状态 (0 表示网络不通), 401 表示令牌失效。 */
export class BgmError extends Error {
  constructor(
    readonly status: number,
    text: string,
  ) {
    super(text);
  }
}

export type OAuthApp = { id: string; secret: string; redirect: string };

/** 只管和 bgm 说话 (出网经宿主按清单放行的 fetch), 回包在这里解析成自己的类型。 */
export class BgmClient {
  constructor(private readonly fetch: typeof globalThis.fetch) {}

  async call(url: string, init: RequestInit = {}, token?: string, empty = false): Promise<unknown> {
    const headers = new Headers(init.headers);
    headers.set("User-Agent", USER_AGENT);
    headers.set("Accept", "application/json");
    if (token) headers.set("Authorization", `Bearer ${token}`);
    let res: Response;
    try {
      res = await this.fetch(url, { ...init, headers });
    } catch (e) {
      throw new BgmError(0, `连不上 bgm.tv: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok) throw new BgmError(res.status, res.status === 401 ? "bgm 令牌无效或已过期" : `bgm.tv 返回 ${res.status}`);
    if (empty) return null;
    try {
      return await res.json();
    } catch {
      throw new BgmError(res.status, "bgm.tv 回包不是 JSON");
    }
  }

  calendar = async () => calendarOf(await this.call(`${API}/calendar`));

  /** extra 是筛选 (#969): 并进 filter 的条件与 sort; 只搜动画。 */
  search = async (keyword: string, limit: number, offset: number, extra: { filter: Record<string, string[]>; sort?: string } = { filter: {} }) =>
    searchOf(
      await this.call(`${API}/v0/search/subjects?limit=${limit}&offset=${offset}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyword, ...(extra.sort ? { sort: extra.sort } : {}), filter: { ...extra.filter, type: [SUBJECT_ANIME] } }),
      }),
    );

  me = async (token: string) => usernameOf(await this.call(`${API}/v0/me`, {}, token));

  collections = async (token: string, user: string, type: number | undefined, limit: number, offset: number) => {
    const q = new URLSearchParams({ subject_type: String(SUBJECT_ANIME), limit: String(limit), offset: String(offset) });
    if (type) q.set("type", String(type));
    return collectionsOf(await this.call(`${API}/v0/users/${encodeURIComponent(user)}/collections?${q}`, {}, token));
  };

  /** 我对这部番正片的章节收藏, 按集排好 (正片最多 EP_MAX 集一页取完)。 */
  episodes = async (token: string, subject: number) => episodesOf(await this.call(`${API}/v0/users/-/collections/${subject}/episodes?episode_type=0&limit=${EP_MAX}&offset=0`, {}, token));

  /** 把这些集标成看过 (bgm 会顺带重算条目的完成度); 成功回 204。 */
  markWatched = async (token: string, subject: number, ids: number[]) => {
    await this.call(`${API}/v0/users/-/collections/${subject}/episodes`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ episode_id: ids, type: EP_WATCHED }) }, token, true);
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
    await this.call(`${API}/v0/users/-/collections/${subject}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type }) }, token, true);
  };

  /** 改已收藏条目的评分, 短评, 标签 (#947); 没收藏 bgm 回 404。 */
  review = async (token: string, subject: number, r: BgmReview) => {
    await this.call(`${API}/v0/users/-/collections/${subject}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rate: r.rate, comment: r.comment, tags: r.tags }) }, token, true);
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
