import type { HostPageId } from "@hx-aioa/protocol";
import { BellRing, ChartColumn, Cloud, Container, HardDrive, Mail, Monitor, SquareTerminal, UserX, type LucideIcon } from "lucide-react";
import { AgentIcon, GithubIcon } from "../kit/agent-icon";
import type { ResNavEntry } from "../../core/res-nav";

// 宿主原生页的默认图标 (#1359), 漏登记某个原生页 tsc 报错; 插件挂载写了 icon 才换成它 (UI_ICONS 名)
export const HOST_PAGE_ICONS = {
  "res.hosts": Monitor,
  "res.cf": Cloud,
  "res.gh": GithubIcon,
  "res.drive": HardDrive,
  "res.term": SquareTerminal,
  "res.docker": Container,
  "cloud-agent.space": AgentIcon,
  "mail.space": Mail,
  "dispatch.stats": ChartColumn,
  "dispatch.fails": UserX,
  "receipt.stats": BellRing,
} as const satisfies Record<HostPageId, LucideIcon>;

/** 资源子项转成侧栏子项; iconName 是插件给的图标名, 用户自选的仍优先。 */
export const resSub = (e: ResNavEntry) => ({ host: e.host, id: e.id, label: e.label, icon: HOST_PAGE_ICONS[e.host] as LucideIcon, path: [e.path], ...(e.owner ? { owner: true } : {}), ...(e.icon ? { iconName: e.icon } : {}) });
