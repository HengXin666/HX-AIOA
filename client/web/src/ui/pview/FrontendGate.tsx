import type { FrontendDecl, FrontendSlot } from "@hx-aioa/protocol";
import type { ReactNode } from "react";
import { frontendOf, PLUGIN_WEB, useFrontendDecl } from "../../core/plugin-frontend";
import { KitLoading } from "../kit";
import { FrameHost } from "./FrameHost";

/**
 * 整页插槽 (app.page / space.page) 的分岔 (#2624, 切点 ui.plugin.frontend): 插件声明了自带前端且这端能画, 画沙箱 iframe (外框仍是宿主的 KitPage);
 * 否则画声明式界面: view 为空串是宿主原来的界面, 否则是清单里的 fallback。这次部署没带这个插件的前端包时不等贡献点, 原界面不慢一拍。
 */
export function FrontendGate({ plugin, slot, ctx, frame, views }: { plugin?: string; slot: FrontendSlot; ctx?: string; frame: (body: ReactNode, decl: FrontendDecl) => ReactNode; views: (view: string) => ReactNode }) {
  const { ready, decl } = useFrontendDecl(plugin, slot);
  if (!plugin) return views("");
  if (!ready && PLUGIN_WEB[plugin]) return <KitLoading />;
  const out = frontendOf(plugin, decl, slot, ctx);
  if (out.kind === "views" || !decl) return views(out.kind === "views" ? out.view : "");
  return frame(<FrameHost plugin={plugin} frontend={decl.id} title={decl.title} slot={slot} src={out.src} ctx={ctx} />, decl);
}
