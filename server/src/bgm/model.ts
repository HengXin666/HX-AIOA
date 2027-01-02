import type { BgmCast, BgmCollection, BgmCollectionType, BgmDay, BgmMine, BgmPage, BgmReply, BgmSubject, BgmSubjectDetail } from "@hx-aioa/protocol";
import { BGM_COLLECTION_TYPES, BGM_SUBJECT_TAGS, MAX_VIEW_TEXT } from "@hx-aioa/protocol";
import { COVER_HOST } from "./constants";

// bgm 回包在边界解析成自己的类型: 缺字段, 类型不对的丢掉, 不让一条坏数据弄坏整页
type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** 封面只收 lain.bgm.tv 的地址, 统一成 https (界面直接加载, 不经别的域)。 */
export function coverOf(images: unknown): string | undefined {
  const im = obj(images);
  const raw = str(im?.common) || str(im?.large) || str(im?.medium);
  if (!raw) return undefined;
  try {
    const u = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
    if (u.hostname !== COVER_HOST) return undefined;
    u.protocol = "https:";
    return u.toString();
  } catch {
    return undefined;
  }
}

export function subjectOf(v: unknown): BgmSubject | null {
  const s = obj(v);
  const id = num(s?.id);
  if (!s || id === undefined) return null;
  const out: BgmSubject = { id, name: str(s.name), nameCn: str(s.name_cn) };
  const cover = coverOf(s.images);
  if (cover) out.cover = cover;
  const date = str(s.date) || str(s.air_date);
  if (date) out.date = date;
  const score = num(obj(s.rating)?.score) ?? num(s.score);
  if (score) out.score = score;
  const eps = num(s.eps) ?? num(s.total_episodes);
  if (eps) out.eps = eps;
  const tags = arr(s.tags)
    .map((t) => (typeof t === "string" ? t : str(obj(t)?.name)))
    .filter(Boolean)
    .slice(0, BGM_SUBJECT_TAGS);
  if (tags.length) out.tags = tags;
  return out;
}

// 简介截到协议的单段文字上限 (#2271), 连省略号不超; 缓存里旧的 600 字简介渲染时再截一次
export function clipSummary(s: string): string {
  if (s.length <= MAX_VIEW_TEXT) return s;
  let out = "";
  for (const ch of s) {
    if (out.length + ch.length > MAX_VIEW_TEXT - 1) break; // 按字符截, 不把 emoji 切成半个
    out += ch;
  }
  return `${out}…`;
}

/** 详情 (#939): 简介过长截断, 排名与评分人数 bgm 给了才有。 */
export function detailOf(v: unknown): BgmSubjectDetail | null {
  const base = subjectOf(v);
  if (!base) return null;
  const s = obj(v);
  const rating = obj(s?.rating);
  const summary = str(s?.summary).trim();
  const out: BgmSubjectDetail = { ...base, summary: clipSummary(summary) };
  const rank = num(rating?.rank) ?? num(s?.rank);
  if (rank) out.rank = rank;
  const votes = num(rating?.total);
  if (votes) out.votes = votes;
  return out;
}

/** 我对一部番的收藏 (没收藏 bgm 回 404, 由调用方变成 null)。 */
export function mineOf(v: unknown): BgmMine {
  const c = obj(v);
  if (!c || !isType(c.type)) return null;
  return { type: c.type, ep: num(c.ep_status) ?? 0, rate: num(c.rate) ?? 0, comment: str(c.comment), tags: arr(c.tags).filter((t): t is string => typeof t === "string"), ...(c.private === true ? { private: true } : {}) };
}

// bgm 角色的 relation: 主角在前, 再配角, 客串与其他最后
const CAST_RANK: Record<string, number> = { 主角: 0, 配角: 1 };

/** 角色与声优 (#960): 缺 id 或名字的丢掉, 按主角, 配角, 其他排 (同级保持 bgm 的顺序)。 */
export function castOf(v: unknown): BgmCast[] {
  return arr(v)
    .flatMap((x, i) => {
      const c = obj(x);
      const id = num(c?.id);
      const name = str(c?.name);
      if (!id || !name) return [];
      const rel = str(c?.relation);
      const actors = arr(c?.actors).map((a) => ({ id: num(obj(a)?.id), name: str(obj(a)?.name) })).filter((a) => a.name);
      const cv = actors.map((a) => a.name);
      const cvId = actors[0]?.id;
      const img = coverOf(c?.images);
      const one: BgmCast = { id, name, main: rel === "主角", cv, ...(img ? { img } : {}), ...(cvId ? { cvId } : {}) };
      return [{ one, rank: CAST_RANK[rel] ?? 2, i }];
    })
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.one);
}

const subjects = (v: unknown): BgmSubject[] => arr(v).flatMap((x) => subjectOf(x) ?? []);

export function calendarOf(v: unknown): BgmDay[] {
  return arr(v).flatMap((d) => {
    const weekday = num(obj(obj(d)?.weekday)?.id);
    return weekday ? [{ weekday, items: subjects(obj(d)?.items) }] : [];
  });
}

export function searchOf(v: unknown): BgmPage<BgmSubject> {
  const b = obj(v);
  return { total: num(b?.total) ?? 0, items: subjects(b?.data) };
}

const isType = (t: unknown): t is BgmCollectionType => (BGM_COLLECTION_TYPES as readonly unknown[]).includes(t);

export function collectionsOf(v: unknown): BgmPage<BgmCollection> {
  const b = obj(v);
  const items = arr(b?.data).flatMap((x) => {
    const c = obj(x);
    const subject = subjectOf(c?.subject);
    if (!c || !subject || !isType(c.type)) return [];
    const mine = arr(c.tags).filter((t): t is string => typeof t === "string" && t.length > 0);
    return [{ subject, type: c.type, ep: num(c.ep_status) ?? 0, rate: num(c.rate) ?? 0, updatedAt: str(c.updated_at), ...(mine.length ? { tags: mine } : {}) }];
  });
  return { total: num(b?.total) ?? 0, items };
}

/** 一集: id 是 bgm 的章节 id, done 是我标过看过; comments 是这一话的讨论数 (#2204); name / nameCn 是标题 (#2624, 旧缓存里没有)。 */
export type BgmEp = { id: number; sort: number; done: boolean; air?: string; comments?: number; name?: string; nameCn?: string };

/** 章节收藏回包: 只留正片, 按 sort 排好; 坏条目丢掉。 */
export function episodesOf(v: unknown): BgmEp[] {
  return arr(obj(v)?.data)
    .flatMap((x) => {
      const e = obj(obj(x)?.episode);
      const id = num(e?.id);
      if (!e || id === undefined || (num(e.type) ?? 0) !== 0) return [];
      const air = str(e.airdate);
      const comments = num(e.comment);
      const name = str(e.name);
      const nameCn = str(e.name_cn);
      return [{ id, sort: num(e.sort) ?? num(e.ep) ?? 0, done: num(obj(x)?.type) === 2, ...(air ? { air } : {}), ...(comments ? { comments } : {}), ...(name ? { name } : {}), ...(nameCn ? { nameCn } : {}) }];
    })
    .sort((a, b) => a.sort - b.sort);
}

/** OAuth 换令牌 / 续期的回包。 */
export type Grant = { access: string; refresh: string; exp: number };
export function grantOf(v: unknown, now: number): Grant | null {
  const b = obj(v);
  const access = str(b?.access_token);
  const ttl = num(b?.expires_in);
  if (!access || ttl === undefined) return null;
  return { access, refresh: str(b?.refresh_token), exp: now + ttl * 1000 };
}

export const usernameOf = (v: unknown): string => str(obj(v)?.username) || String(num(obj(v)?.id) ?? "");

/** 几份读穿缓存拼成一份回包的头: at 取最旧的, 有一份是旧数据就标旧并带它的原因。 */
export function joined(rs: readonly BgmReply<unknown>[]): Omit<BgmReply<never>, "data"> {
  const at = Math.min(...rs.map((r) => r.at));
  const bad = rs.filter((r) => r.stale);
  const error = bad.map((r) => r.error).filter(Boolean).join("; ");
  return bad.length ? { at, stale: true, ...(error ? { error } : {}) } : { at };
}
