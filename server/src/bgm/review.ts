import { BGM_CODE_BAD_TOKEN, BGM_REVIEW_LIMIT, type BgmMine, type BgmReview, type BgmStatus, type PluginView, type ViewNode, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import type { BgmService } from "./service";
import { wbNote } from "./outbox";

// 我的评价 (#947): 评分, 短评, 标签挂在 bgm 收藏上, 只对已收藏的番开放
export const REVIEW_CALL = { save: "review", retry: "reviewRetry" } as const;
// bgm 的评分说法, 下标即分数 (0 不打分)
const RATE_WORDS = ["不打分", "不忍直视", "很差", "差", "较差", "不过不失", "还行", "推荐", "力荐", "神作", "超神作"];
// 十星的说法 (#2204): 星级字段的 options 给每个分值一句, 两端画在星星旁边 ("8 力荐")
const STAR_WORDS = RATE_WORDS.map((w, i) => ({ value: String(i), label: w }));
const STARS = BGM_REVIEW_LIMIT.rate;
const TAG_SPLIT = /[\s,，、]+/;
const RATE_KEY = "rate";

/** 我的评分一行: "★★★★★★★★☆☆ 8 力荐"; 没打分写 "未评分", 不显示 0。 */
export const rateText = (rate: number) => (rate ? `${"★".repeat(rate)}${"☆".repeat(STARS - rate)} ${rate} ${RATE_WORDS[rate]}` : "未评分");

/** 表单值解析成评价: 评分整数 0 到 10, 短评与标签按上限截住, 不合法直接拦。 */
export function reviewOf(args: ViewArgs): BgmReview {
  const rate = Number(args.rate ?? 0);
  if (!Number.isInteger(rate) || rate < 0 || rate > BGM_REVIEW_LIMIT.rate) throw new ApiFail(400, CODE_BAD_REQUEST, `评分只能是 0 到 ${BGM_REVIEW_LIMIT.rate}`);
  const comment = String(args.comment ?? "").trim();
  if (comment.length > BGM_REVIEW_LIMIT.comment) throw new ApiFail(400, CODE_BAD_REQUEST, `短评至多 ${BGM_REVIEW_LIMIT.comment} 字, 现在 ${comment.length} 字`);
  const tags = [...new Set(String(args.tags ?? "").split(TAG_SPLIT).filter(Boolean))];
  if (tags.length > BGM_REVIEW_LIMIT.tags) throw new ApiFail(400, CODE_BAD_REQUEST, `标签至多 ${BGM_REVIEW_LIMIT.tags} 个`);
  if (tags.some((t) => t.length > BGM_REVIEW_LIMIT.tag)) throw new ApiFail(400, CODE_BAD_REQUEST, `每个标签至多 ${BGM_REVIEW_LIMIT.tag} 字`);
  return { rate, comment, tags, ...(typeof args.private === "boolean" ? { private: args.private } : {}) };
}

/** 打分弹层 (#2204): 十星 + 短评 + 标签 + 仅自己可见, 收成一个按钮, 点开弹层 (手机从底部弹出), 保存后关上。 */
function form(id: number, r: BgmReview): ViewNode {
  return ui.form(
    "review",
    [
      { name: "rate", label: "我的评分", type: "stars", value: r.rate, max: STARS, options: STAR_WORDS },
      { name: "comment", label: "短评", type: "textarea", value: r.comment, placeholder: `至多 ${BGM_REVIEW_LIMIT.comment} 字`, hint: "会显示在 bgm.tv 的条目吐槽里" },
      { name: "tags", label: "标签", type: "text", value: r.tags.join(" "), placeholder: "空格分隔, 如 治愈 奇幻" },
      { name: "private", label: "仅自己可见", type: "switch", value: r.private === true },
    ],
    [ui.action(REVIEW_CALL.save, "保存", { tone: "primary", args: { subject: id } })],
    false,
    r.rate ? "★ 改评分 / 短评" : "★ 打分 / 写短评",
  );
}

/** 详情里的 "我的评价" (键 rate): 已收藏给当前评分, 标签, 短评与改评价表单; 本地有没写回的评价给提示与重试; 没收藏引导先加入。 */
export function reviewNodes(svc: BgmService, uid: string, st: BgmStatus, id: number, mine: BgmMine): ViewNode | null {
  if (!st.linked) return null;
  const draft = svc.store.review(uid, id);
  if (!mine && !draft) return ui.section("我的评价", [ui.empty("先加入想看或在看, 再打分, 写短评和标签。")], { key: RATE_KEY });
  const cur: BgmReview = draft ?? { rate: mine!.rate, comment: mine!.comment, tags: mine!.tags, ...(mine!.private ? { private: true } : {}) };
  const head = draft ? [ui.banner("warning", `评价先记在本地, 还没写回 bgm.tv。${wbNote(svc, uid, "r", id, draft.error)}`, { title: "评价待写回", action: ui.action(REVIEW_CALL.retry, "重试写回", { args: { subject: id } }) })] : [];
  const show: ViewNode[] = [ui.text(rateText(cur.rate), cur.rate ? {} : { tone: "muted" })];
  if (cur.tags.length) show.push(ui.chips(cur.tags.map((t) => `#${t}`)));
  show.push(cur.comment ? ui.text(cur.comment) : ui.text("还没写短评。", { tone: "muted", size: "s" }));
  if (cur.private) show.push(ui.text("仅自己可见", { tone: "muted", size: "s" }));
  return ui.section("我的评价", [...head, ...show, form(id, cur)], { key: RATE_KEY });
}

/** review: 保存表单里的评价; reviewRetry: 把本地待写的评价再写一次。界面由调用方按详情重画。 */
export async function actReview(svc: BgmService, uid: string, call: string, args: ViewArgs, detail: (id: number) => Promise<PluginView>): Promise<ViewReply> {
  const id = args.subject;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少条目");
  if (!svc.status(uid).linked) return { view: await detail(id), toast: "先连接 Bangumi, 再打分和写短评" };
  const r = call === REVIEW_CALL.retry ? svc.store.review(uid, id) : reviewOf(args);
  if (!r) return { view: await detail(id), toast: "这部番没有待写回的评价" };
  try {
    const out = await svc.review(uid, id, { rate: r.rate, comment: r.comment, tags: r.tags, ...("private" in r && typeof r.private === "boolean" ? { private: r.private } : {}) });
    return { view: await detail(id), toast: out.synced ? (svc.later ? "已记下评价, 正在写回 bgm.tv" : "评价已写回 bgm.tv") : `评价先记在本地, bgm.tv 没写上 (${out.error ?? ""}), 可以重试写回` };
  } catch (e) {
    if (e instanceof ApiFail && e.code === BGM_CODE_BAD_TOKEN) return { view: await detail(id), toast: e.message };
    throw e;
  }
}
