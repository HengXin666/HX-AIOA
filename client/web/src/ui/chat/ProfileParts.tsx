import { useNotifyView } from "../../core/notify";
import { domainOfChat, findProject, projectKeyOf, useProjects } from "../../core/projects";

// 页头资料键的名字 (#412): 右栏标题与它同名
export const PROFILE_GROUP = "群信息";
export const PROFILE_DM = "聊天信息";

/** 页头次行: 群在哪个项目哪个域, 免打扰; 不在项目里不写位置。 */
export function usePlaceLine(channel: string): string {
  const { view } = useProjects();
  const nv = useNotifyView();
  const p = findProject(view, projectKeyOf(view, channel));
  const domain = domainOfChat(view, channel);
  const dname = domain ? p?.domains.find((d) => d.id === domain)?.name : undefined;
  const place = p && !p.builtin ? [p.name, dname].filter(Boolean).join(" / ") : "";
  return [place, nv.modeOf(channel) === "mute" ? "免打扰" : ""].filter(Boolean).join(" · ");
}
