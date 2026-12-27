import type { ViewAction, ViewBadge, ViewCell, ViewLink, ViewNode, ViewRow, ViewTone } from "./plugin-view";
import type { BoardRow } from "./todo-board-model";
import { REVIEW_ART_REAL, REVIEW_ART_SKETCH, REVIEW_CALL_LABEL, REVIEW_LEVEL_LABEL, REVIEW_NO_OWNER, REVIEW_RULE, REVIEW_STATE_LABEL, reviewLastReject, reviewRejects, type ReviewState, type TodoReview } from "./todo-review";

// 评审件 (#2025) 的界面: 待办看板 "待我评审" 看法, 其它看法顶部的横幅, 详情里的评审段; 只出通用节点, Web 与安卓同一份
export const REVIEW_AXIS = "review";
export const REVIEW_VIEW_CALL = { submit: "rv.submit", resubmit: "rv.resubmit", approve: "rv.approve", reject: "rv.reject", retract: "rv.retract", open: "open" } as const;
// 队列里各栏的顺序: 等主人的在前, 点头了的折在最后
const ORDER: ReviewState[] = ["pending", "draft", "rejected", "approved"];
const TONE: Record<ReviewState, ViewTone> = { pending: "warning", draft: "muted", rejected: "danger", approved: "success" };
const DAY_MS = 86_400_000;
const CHAT_HREF = "#/chat/";
const MAX_QUOTE = 120;
const MAX_LOG_ROWS = 20;

export type ReviewRow = BoardRow & { rv: TodoReview };
export const reviewRows = (rows: readonly BoardRow[]): ReviewRow[] => rows.flatMap((r) => (r.t.review ? [{ ...r, rv: r.t.review }] : []));
const cut = (s: string, n = MAX_QUOTE) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const quoteHref = (room: string, seq: number) => `${CHAT_HREF}${room}/${seq}`;
const lastAt = (rv: TodoReview) => rv.log[rv.log.length - 1]?.at ?? 0;

/** 卡住提示: 待出图 / 待评审超过 24 小时。 */
export function reviewStuck(rv: TodoReview, now: number): string | null {
  if (rv.st !== "draft" && rv.st !== "pending") return null;
  const d = Math.floor((now - lastAt(rv)) / DAY_MS);
  return d >= 1 ? `${REVIEW_STATE_LABEL[rv.st]}已 ${d} 天` : null;
}

/** 一行评审件的状态标签 (待评审 · L3 等), 看板依赖流行与消息 chip 的次行用。 */
export const reviewMeta = (rv: TodoReview): string => `评审件 ${REVIEW_STATE_LABEL[rv.st]} · L${rv.lv}`;

function artBadge(rv: TodoReview): ViewBadge | null {
  if (!rv.art.length) return null;
  return rv.art.every((a) => a.real) ? { text: "实截", tone: "success" } : { text: "含示意", tone: "warning" };
}

function queueRow(r: ReviewRow, now: number): ViewRow {
  const rv = r.rv;
  const stuck = reviewStuck(rv, now);
  const art = artBadge(rv);
  const badges: ViewBadge[] = [{ text: REVIEW_STATE_LABEL[rv.st], tone: TONE[rv.st] }, { text: `L${rv.lv}`, tone: rv.lv === 3 ? "danger" : "muted" }, ...(art ? [art] : []), ...(stuck ? [{ text: stuck, tone: "warning" as const }] : [])];
  const q = rv.from[rv.from.length - 1];
  const rej = reviewRejects(rv);
  const facts: ViewCell[] = [
    { label: "负责人", value: rv.owner || REVIEW_NO_OWNER, ...(rv.owner ? {} : { tone: "danger" as const }) },
    { label: "版本", value: `第 ${rv.ver} 版` },
    ...(rej ? [{ label: "驳回", value: `${rej} 次`, tone: "danger" as const }] : []),
    ...(rv.flag ? [{ label: "注意", value: cut(rv.flag, 60), tone: "warning" as const }] : []),
  ];
  const links: ViewLink[] = [...(rv.link ? [{ label: "直接链接", url: rv.link }] : []), ...(q && q.seq ? [{ label: "原话", url: quoteHref(q.room, q.seq) }] : [])];
  return {
    id: r.key,
    title: r.t.title,
    ...(q ? { subtitle: `「${cut(q.text, 60)}」` } : {}),
    badges: badges.slice(0, 4),
    facts,
    time: { at: lastAt(rv), fmt: "ago", label: "上次变动 " },
    pin: true,
    actions: [{ call: REVIEW_VIEW_CALL.open, label: "打开", icon: "eye", args: { id: r.key } }],
    ...(links.length ? { note: links.map((l) => l.label).join(" · ") } : {}),
  };
}

/** 看板 "待我评审" 看法: 头上一排计数, 再按 待评审 / 待出图 / 已驳回 / 已点头 分栏 (已点头折起)。 */
export function reviewQueueNodes(rows: readonly BoardRow[], now: number): ViewNode[] {
  const all = reviewRows(rows);
  const count = (st: ReviewState) => all.filter((r) => r.rv.st === st).length;
  const stats: ViewNode = { t: "stats", items: ORDER.map((st) => ({ label: REVIEW_STATE_LABEL[st], value: String(count(st)), tone: TONE[st] })) };
  if (!all.length) return [stats, { t: "empty", text: "还没有评审件。主人说 评审 / 给我看 / 图例 / 效果图 / 定版 这类话时自动登记。" }];
  const groups = ORDER.map((st): ViewNode | null => {
    const own = all.filter((r) => r.rv.st === st).sort((a, b) => b.rv.lv - a.rv.lv || lastAt(a.rv) - lastAt(b.rv));
    if (!own.length) return null;
    const list: ViewNode = { t: "list", rows: own.map((r) => queueRow(r, now)) };
    return { t: "section", title: `${REVIEW_STATE_LABEL[st]} ${own.length} 件`, ...(st === "approved" ? { fold: true } : {}), ...(st === "rejected" ? { summary: "退回负责人, 等它重新提交" } : {}), nodes: [list] };
  });
  return [stats, ...groups.filter((g): g is ViewNode => !!g), { t: "text", text: REVIEW_RULE, tone: "muted", size: "s" }];
}

/** 别的看法顶上的横幅: 有待评审的才出, 点了切到 待我评审。 */
export function reviewBanner(rows: readonly BoardRow[], pick: ViewAction): ViewNode[] {
  const all = reviewRows(rows);
  const pending = all.filter((r) => r.rv.st === "pending").length;
  const draft = all.filter((r) => r.rv.st === "draft").length;
  if (!pending && !draft) return [];
  return [{ t: "banner", tone: pending ? "warning" : "default", title: `待我评审 ${pending} 件`, text: draft ? `另有 ${draft} 件待出图, 负责人还没交图` : "图都交了, 等你点头或驳回", action: pick }];
}

function artNodes(rv: TodoReview): ViewNode[] {
  if (!rv.art.length) return [{ t: "banner", tone: "danger", title: "还没有图", text: "空壳不进待评审: 负责人交图 (标实截或示意), 链接, 决策选项后才能提交" }];
  return rv.art.flatMap((a, i): ViewNode[] => [
    { t: "kv", items: [{ label: `图 ${i + 1}`, value: a.real ? REVIEW_ART_REAL : REVIEW_ART_SKETCH, tone: a.real ? "success" : "warning", ...(a.note ? { hint: cut(a.note, 80) } : {}) }] },
    { t: "image", url: a.url, alt: `${a.real ? REVIEW_ART_REAL : REVIEW_ART_SKETCH} ${i + 1}` },
    { t: "link", label: "打开原图", url: a.url },
  ]);
}

const logRow = (l: TodoReview["log"][number], i: number): ViewRow => ({
  id: `log${i}`,
  title: `${REVIEW_CALL_LABEL[l.call]} → ${REVIEW_STATE_LABEL[l.to]}`,
  subtitle: [l.by, `第 ${l.ver} 版`, l.why ? `理由: ${cut(l.why)}` : "", l.diff ? `改了: ${cut(l.diff)}` : ""].filter(Boolean).join(" · "),
  time: { at: l.at, fmt: "datetime" },
  ...(l.call === "reject" ? { tone: "danger" as const } : l.call === "approve" ? { tone: "success" as const } : {}),
});

/** 主人能点的: 待评审时点头 / 驳回 (驳回必填理由); 负责人能点的: 交图提交, 驳回后重新提交 (带 diff), 待评审时撤下。 */
function actNodes(rv: TodoReview, main: boolean, ro: boolean): ViewNode[] {
  if (ro) return [];
  const out: ViewNode[] = [];
  if (rv.st === "pending" && main) {
    out.push({ t: "actions", items: [{ call: REVIEW_VIEW_CALL.approve, label: "点头", tone: "success", icon: "check", confirm: "点头后负责人可以按这版图实现, 合入后要同视口截图对照验收" }] });
    out.push({ t: "form", id: "rv-reject", fields: [{ name: "why", label: "驳回理由", type: "textarea", placeholder: "原样发给负责人, 进它的待办" }], actions: [{ call: REVIEW_VIEW_CALL.reject, label: "驳回, 退回负责人", tone: "danger" }] });
  }
  const content = [
    { name: "art", label: "图链接 (一行一张, 末尾写 |实截 或 |示意)", type: "textarea" as const, value: rv.art.map((a) => `${a.url}|${a.real ? "实截" : "示意"}`).join("\n") },
    { name: "link", label: "直接链接", type: "text" as const, value: rv.link ?? "" },
    { name: "owner", label: "负责人", type: "text" as const, value: rv.owner ?? "" },
    { name: "opts", label: "决策选项 (一行一条)", type: "textarea" as const, value: rv.opts.join("\n") },
  ];
  if (rv.st === "draft") out.push({ t: "section", title: "交图并提交评审", fold: !main, nodes: [{ t: "form", id: "rv-submit", fields: content, actions: [{ call: REVIEW_VIEW_CALL.submit, label: "提交评审", tone: "primary" }] }] });
  if (rv.st === "rejected") out.push({ t: "section", title: "重新提交", nodes: [{ t: "form", id: "rv-resubmit", fields: [...content, { name: "diff", label: "这一版改了什么", type: "textarea" }], actions: [{ call: REVIEW_VIEW_CALL.resubmit, label: "重新提交", tone: "primary" }] }] });
  if (rv.st === "pending") out.push({ t: "section", title: "撤下 (内容有问题, 退回待出图)", fold: true, nodes: [{ t: "form", id: "rv-retract", fields: [{ name: "why", label: "撤下理由", type: "text" }], actions: [{ call: REVIEW_VIEW_CALL.retract, label: "撤下" }] }] });
  return out;
}

/** 详情最上面的评审段: 状态与等级, 原话 (点回原消息), 图 (带实截 / 示意标), 直接链接, 决策选项, 驳回理由, 上一版, 流转记录, 动作。 */
export function reviewDetailNodes(rv: TodoReview, now: number, main: boolean, ro: boolean): ViewNode[] {
  const rej = reviewLastReject(rv);
  const stuck = reviewStuck(rv, now);
  const kv: ViewCell[] = [
    { label: "状态", value: REVIEW_STATE_LABEL[rv.st], tone: TONE[rv.st] },
    { label: "等级", value: REVIEW_LEVEL_LABEL[rv.lv] },
    { label: "负责人", value: rv.owner || REVIEW_NO_OWNER, ...(rv.owner ? {} : { tone: "danger" as const }) },
    { label: "版本", value: `第 ${rv.ver} 版` },
    ...(stuck ? [{ label: "卡住", value: stuck, tone: "warning" as const }] : []),
  ];
  const nodes: ViewNode[] = [{ t: "kv", items: kv }];
  if (rv.flag) nodes.push({ t: "banner", tone: "warning", title: "注意", text: cut(rv.flag, 300) });
  if (rv.st === "rejected" && rej?.why) nodes.push({ t: "banner", tone: "danger", title: `第 ${rej.ver} 版被驳回, 已退回 ${rv.owner || REVIEW_NO_OWNER}`, text: cut(rej.why, 300) });
  const quotes: ViewNode[] = rv.from.flatMap((q): ViewNode[] => [{ t: "text", text: `「${cut(q.text, 300)}」` }, ...(q.seq ? [{ t: "link" as const, label: "回到原话", url: quoteHref(q.room, q.seq) }] : [])]);
  nodes.push({ t: "section", title: `原话 ${rv.from.length} 句`, nodes: quotes.length ? quotes : [{ t: "text", text: "没有绑原话", tone: "muted" }] });
  nodes.push({ t: "section", title: `图 · 第 ${rv.ver} 版`, nodes: artNodes(rv) });
  if (rv.link) nodes.push({ t: "link", label: `直接链接 ${rv.link}`, url: rv.link });
  if (rv.opts.length) nodes.push({ t: "section", title: "决策选项", nodes: rv.opts.map((o) => ({ t: "text" as const, text: `· ${o}` })) });
  if (rv.prev?.art.length) nodes.push({ t: "section", title: `上一版 (第 ${rv.prev.ver} 版) 的图`, fold: true, nodes: rv.prev.art.map((a, i) => ({ t: "link" as const, label: `第 ${rv.prev!.ver} 版图 ${i + 1} · ${a.real ? "实截" : "示意"}`, url: a.url })) });
  nodes.push(...actNodes(rv, main, ro));
  nodes.push({ t: "text", text: REVIEW_RULE, tone: "muted", size: "s" });
  const log = [...rv.log].reverse().slice(0, MAX_LOG_ROWS).map(logRow);
  nodes.push({ t: "section", title: `流转记录 ${rv.log.length} 条`, fold: true, nodes: [{ t: "list", rows: log }] });
  return [{ t: "section", title: `评审件 · ${REVIEW_STATE_LABEL[rv.st]}`, nodes }];
}
