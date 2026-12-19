import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@hx/ui/ui/sidebar";
import { Megaphone } from "lucide-react";
import { link, useLoc } from "../../app/router";
import { useNotesState } from "../../core/release-notes";
import { UPDATES_TITLE, versionLabel } from "./parts";

/**
 * 侧栏底部 (头像行上方) 的 更新动态 (#787, 对照 Multica 左栏底部 帮助 → What's new 的版本号标签): 常驻一行进更新页 #/updates;
 * 有没看过的版本时行尾标最新的版本号 (收成图标栏时是图标右上一个点), 看过 (关掉弹窗或打开更新页) 就消失。
 */
export function UpdatesItem() {
  const { unread } = useNotesState();
  const loc = useLoc();
  const tag = unread[0] ? versionLabel(unread[0]) : "";
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton asChild isActive={loc.area === "updates"} tooltip={tag ? `${UPDATES_TITLE} · ${tag}` : UPDATES_TITLE}>
          <a href={link("updates")} data-updates-entry="">
            <Megaphone />
            <span>{UPDATES_TITLE}</span>
          </a>
        </SidebarMenuButton>
        {tag && (
          <span
            aria-label={`新版本 ${tag}`}
            data-updates-tag=""
            className="pointer-events-none absolute top-1.5 right-2 flex h-5 items-center rounded-full bg-brand px-1.5 text-[11px] leading-none font-medium text-brand-foreground tabular-nums group-data-[collapsible=icon]:top-0.5 group-data-[collapsible=icon]:right-0.5 group-data-[collapsible=icon]:h-2 group-data-[collapsible=icon]:w-2 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:text-[0px]"
          >
            {tag}
          </span>
        )}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
