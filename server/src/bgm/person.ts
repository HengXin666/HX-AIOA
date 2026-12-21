import type { PluginView, ViewAction, ViewCell, ViewNode, ViewPoster } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { BgmError } from "./client";
import { API, TTL } from "./constants";
import type { BgmService } from "./service";

// 声优页第一片 (#967): 读 bgm 公开接口 /v0/persons/{id} 与 /v0/persons/{id}/characters, 走本插件 cache 表一天;
// 顶部资料 (照片, 名字, 性别生日职业, 简介), 下面配音作品海报墙 (按作品合并, 先动画, 最多 24), 点卡进详情;
// 入口是角色段 (#961 cast.ts) 里声优的 personAction, 本文件不碰 cast
export const PERSON_CALL = "person";
const MAX = 24;
const SUMMARY_MAX = 300;
const ANIME = 2;
const CAREER: Record<string, string> = { seiyu: "声优", actor: "演员", mangaka: "漫画家", artist: "艺术家", producer: "制作人", writer: "作家", illustrator: "插画家" };
const GENDER: Record<string, string> = { male: "男", female: "女" };

export type BgmPerson = { id: number; name: string; nameCn: string; photo?: string; gender?: string; birth?: string; career: string[]; summary: string };
export type BgmPersonWork = { subject: number; type?: number; title: string; cover?: string; roles: string[]; lead: boolean };

/** 角色段里点声优用这个动作 (from 是当前详情的条目, 声优页的返回回到它)。 */
export const personAction = (id: number, name: string, from?: number): ViewAction => ui.action(PERSON_CALL, name, { args: { person: id, ...(from ? { from } : {}) } });

const obj = (v: unknown): Record<string, unknown> | undefined => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const https = (v: unknown) => {
  const s = str(v);
  if (!s) return undefined;
  try {
    const u = new URL(s.startsWith("//") ? `https:${s}` : s);
    u.protocol = "https:";
    return u.toString();
  } catch {
    return undefined;
  }
};
const imageOf = (v: unknown) => {
  const i = obj(v);
  return https(i?.medium) ?? https(i?.large) ?? https(i?.grid) ?? https(i?.small);
};

/** 人物回包按白名单读; 中文名取 infobox 的 "简体中文名"。 */
export function personOf(v: unknown): BgmPerson | null {
  const p = obj(v);
  const id = num(p?.id);
  if (!p || id === undefined) return null;
  const box = Array.isArray(p.infobox) ? p.infobox.map(obj) : [];
  const nameCn = str(box.find((x) => str(x?.key) === "简体中文名")?.value);
  const out: BgmPerson = { id, name: str(p.name), nameCn, career: (Array.isArray(p.career) ? p.career : []).map((c) => CAREER[str(c)] ?? "").filter(Boolean), summary: str(p.summary) };
  const photo = imageOf(p.images);
  if (photo) out.photo = photo;
  const g = GENDER[str(p.gender)];
  if (g) out.gender = g;
  const [y, m, d] = [num(p.birth_year), num(p.birth_mon), num(p.birth_day)];
  if (m && d) out.birth = `${y ? `${y}-` : ""}${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return out;
}

/** 配音角色回包: 同一部作品合成一项 (角色名合并, 有主角算主角); 坏条目丢掉; 先动画, 其余保持回包顺序。 */
export function worksOf(v: unknown): BgmPersonWork[] {
  const by = new Map<number, BgmPersonWork>();
  for (const x of Array.isArray(v) ? v : []) {
    const c = obj(x);
    const subject = num(c?.subject_id);
    if (!c || subject === undefined) continue;
    const role = str(c.name);
    const w = by.get(subject);
    if (w) {
      if (role && !w.roles.includes(role)) w.roles.push(role);
      w.lead ||= str(c.staff) === "主角";
      w.cover ??= imageOf(c.images);
      continue;
    }
    const type = num(c.subject_type);
    const cover = imageOf(c.images);
    by.set(subject, { subject, ...(type !== undefined ? { type } : {}), title: str(c.subject_name_cn) || str(c.subject_name) || `#${subject}`, ...(cover ? { cover } : {}), roles: role ? [role] : [], lead: str(c.staff) === "主角" });
  }
  const all = [...by.values()];
  return [...all.filter((w) => w.type === ANIME), ...all.filter((w) => w.type !== ANIME)];
}

/** 读穿 cache 表: 新鲜不出网; 取不到有旧的回旧的并带原因; 都没有抛出。 */
async function cachedGet<T>(svc: BgmService, key: string, url: string, read: (v: unknown) => T, now: number): Promise<{ data: T; stale?: string }> {
  const hit = svc.store.cached(key);
  if (hit && now - hit.at < TTL.detail) return { data: JSON.parse(hit.body) as T };
  try {
    const data = read(await svc.bgm.call(url));
    svc.store.putCache(key, "", now, JSON.stringify(data));
    return { data };
  } catch (e) {
    if (!(e instanceof BgmError)) throw e;
    if (hit) return { data: JSON.parse(hit.body) as T, stale: e.message };
    throw e;
  }
}

function poster(w: BgmPersonWork): ViewPoster {
  const p: ViewPoster = { id: String(w.subject), title: w.title, action: ui.action("detail", "看详情", { args: { subject: w.subject } }) };
  if (w.cover) p.cover = w.cover;
  if (w.roles.length) p.sub = `配 ${w.roles.join(", ")}`;
  p.badge = ui.badge(w.lead ? "主角" : "配角", w.lead ? "primary" : "default");
  return p;
}

const back = (from?: number) => (from ? ui.action("detail", "返回作品详情", { args: { subject: from } }) : ui.action("home", "返回番剧记录"));
const cut = (s: string) => ([...s].length > SUMMARY_MAX ? `${[...s].slice(0, SUMMARY_MAX).join("")}…` : s);

/** 声优页: 资料读不到整页给错误条带重试; 作品读不到只在作品段提示, 资料照常。未连接也能看。 */
export async function personView(svc: BgmService, id: number, from?: number, now = Date.now()): Promise<PluginView> {
  const retry = ui.action(PERSON_CALL, "重试", { args: { person: id, ...(from ? { from } : {}) } });
  try {
    const [p, works] = await Promise.all([
      cachedGet(svc, `per:${id}`, `${API}/v0/persons/${id}`, personOf, now),
      cachedGet(svc, `perw:${id}`, `${API}/v0/persons/${id}/characters`, worksOf, now).then((r) => ({ ok: true as const, ...r }), (e: unknown) => ({ ok: false as const, e })),
    ]);
    const info = p.data;
    if (!info) throw new BgmError(404, "bgm.tv 上没有这位");
    const facts: ViewCell[] = [];
    if (info.gender) facts.push(ui.cell("性别", info.gender));
    if (info.birth) facts.push(ui.cell("生日", info.birth));
    if (info.career.length) facts.push(ui.cell("职业", info.career.join(" / ")));
    const top: ViewNode[] = [...(info.photo ? [ui.image(info.photo, info.nameCn || info.name)] : []), ...(facts.length ? [ui.kv(facts)] : []), info.summary ? ui.text(cut(info.summary)) : ui.empty("bgm.tv 上还没有简介。")];
    const title = info.nameCn && info.name && info.nameCn !== info.name ? `${info.nameCn} · ${info.name}` : info.nameCn || info.name || `#${id}`;
    const stale = p.stale ?? (works.ok ? works.stale : undefined);
    const head = stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次的资料。${stale}`, { action: retry })] : [];
    let wall: ViewNode;
    if (works.ok) {
      const all = works.data;
      const more = all.length > MAX ? [ui.text(`还有 ${all.length - MAX} 部在 bgm.tv`, { tone: "muted", size: "s" })] : [];
      wall = ui.group("配音作品", [ui.posters(all.slice(0, MAX).map(poster), "bgm.tv 上还没有这位的配音作品。"), ...more], { count: `${all.length} 部` });
    } else {
      const why = works.e instanceof Error ? works.e.message : String(works.e);
      wall = ui.group("配音作品", [ui.banner("warning", `配音作品暂时取不到: ${why}`, { action: retry })]);
    }
    return ui.view([...head, ui.section(title, top), wall, ui.actions([back(from)])], { title });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return ui.view([ui.banner("danger", `读不到这位的资料: ${why}`, { title: "bgm.tv 出错", action: retry }), ui.actions([back(from)])]);
  }
}

/** 动作 person {person, from}: 打开声优页。 */
export async function actPerson(svc: BgmService, args: ViewArgs) {
  const id = args.person;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少人物");
  const from = typeof args.from === "number" && Number.isInteger(args.from) && args.from > 0 ? args.from : undefined;
  return { view: await personView(svc, id, from) };
}
