import type { BgmCast, ViewNode, ViewPoster } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { personAction } from "./person";
import type { BgmService } from "./service";

// 角色与声优 (#960): 公开资料, 未连接也显示; 有声优 id 的卡点开进第一位声优的声优页 (#967)
export const CAST_MAX = 12;

export function castPoster(c: BgmCast, subject?: number): ViewPoster {
  const p: ViewPoster = { id: String(c.id), title: c.name };
  if (c.cvId && c.cv[0]) p.action = personAction(c.cvId, c.cv[0], subject);
  if (c.img) p.cover = c.img;
  if (c.cv.length) p.sub = `CV ${c.cv.join(", ")}`;
  if (c.main) p.badge = ui.badge("主角", "primary");
  return p;
}

/** 详情里的 "角色与声优" 段: 主角在前, 至多 CAST_MAX 个; 读不到只坏这一段, 给提示与重试。 */
export async function castNodes(svc: BgmService, id: number): Promise<ViewNode[]> {
  const retry = ui.action("detail", "重试", { args: { subject: id } });
  try {
    const r = await svc.cast(id);
    const head = r.stale ? [ui.banner("warning", `bgm.tv 暂时连不上, 先显示上次的角色资料。${r.error ?? ""}`, { action: retry })] : [];
    const all = r.data;
    const wall = ui.posters(all.slice(0, CAST_MAX).map((c) => castPoster(c, id)), "bgm.tv 上还没有这部番的角色资料。");
    const more = all.length > CAST_MAX ? [ui.text(`只列了前 ${CAST_MAX} 个, 共 ${all.length} 个角色。`, { tone: "muted", size: "s" })] : [];
    return [ui.section("角色与声优", [...head, wall, ...more])];
  } catch (e) {
    return [ui.section("角色与声优", [ui.banner("warning", `读不到角色资料: ${e instanceof Error ? e.message : String(e)}`, { action: retry })])];
  }
}
