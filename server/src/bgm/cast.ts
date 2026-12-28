import type { BgmCast, ViewNode, ViewRow } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { personAction } from "./person";
import type { BgmService } from "./service";

// 角色与声优 (#960): 公开资料, 未连接也显示; 详情里默认收起, 一角色一行, 有声优 id 的行点开进第一位声优的声优页 (#967)
export const CAST_MAX = 12;
const TITLE = "角色与声优";

export function castRow(c: BgmCast, subject?: number): ViewRow {
  const r: ViewRow = { id: String(c.id), title: c.name };
  if (c.cv.length) r.subtitle = `CV ${c.cv.join(", ")}`;
  if (c.main) r.badges = [ui.badge("主角", "primary")];
  if (c.cvId && c.cv[0]) Object.assign(r, { actions: [personAction(c.cvId, c.cv[0], subject)], pin: true });
  return r;
}

/** 详情里的 "角色与声优" 段: 收起, 摘要写主角; 主角在前, 至多 CAST_MAX 行; 读不到只坏这一段, 给提示与重试。 */
export async function castNodes(svc: BgmService, id: number): Promise<ViewNode[]> {
  const retry = ui.action("detail", "重试", { args: { subject: id } });
  try {
    const r = await svc.cast(id);
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次的角色资料。${r.error ?? ""}`, { action: retry })] : [];
    const all = r.data;
    const list = ui.list(all.slice(0, CAST_MAX).map((c) => castRow(c, id)), "bgm.tv 上还没有这部番的角色资料。");
    const more = all.length > CAST_MAX ? [ui.text(`只列了前 ${CAST_MAX} 个, 共 ${all.length} 个角色。`, { tone: "muted", size: "s" })] : [];
    const main = all.filter((c) => c.main).map((c) => c.name);
    const summary = all.length ? `${all.length} 个角色${main.length ? ` · 主角 ${main.slice(0, 3).join(", ")}` : ""}` : "还没有角色资料";
    return [ui.section(TITLE, [...head, list, ...more], { fold: true, summary })];
  } catch (e) {
    return [ui.section(TITLE, [ui.banner("warning", `读不到角色资料: ${e instanceof Error ? e.message : String(e)}`, { action: retry })], { fold: true, summary: "暂时读不到" })];
  }
}
