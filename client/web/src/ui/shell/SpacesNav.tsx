import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@hx/ui/ui/sidebar";
import { LayoutGrid } from "lucide-react";
import { link, useLoc } from "../../app/router";
import { useNavSpaces } from "../../core/spaces";
import { NavIcon } from "./NavIcon";

// 插件工作台 (#170): 插件声明的空间就是它的入口, 按服务端下发的画 (不写死哪个插件); 用户的自选图标优先
export function SpacesNav() {
  const list = useNavSpaces();
  const loc = useLoc();
  if (!list.length) return null;
  return (
    <SidebarGroup>
      <SidebarGroupLabel>插件</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {list.map((s) => {
            const active = loc.area === "space" && loc.path[0] === s.id;
            return (
              <SidebarMenuItem key={s.id}>
                <SidebarMenuButton asChild isActive={active} tooltip={s.title}>
                  <a href={link("space", s.id)} aria-current={active ? "page" : undefined}>
                    <NavIcon icon={s.state?.icon ?? s.icon} fallback={LayoutGrid} />
                    <span>{s.title}</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
