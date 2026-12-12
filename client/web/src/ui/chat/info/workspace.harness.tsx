import { SidebarProvider } from "@hx/ui/ui/sidebar";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import { parseLoc } from "../../../app/router";
import { chats } from "../../../core/chats";
import { projects } from "../../../core/projects";
import { PROJECTS_FRAME } from "../../../core/projects-const";
import { mockApi, mockSignIn } from "../../dev/harness";
import ChatArea from "../../chat";
import { ADMIN_VIEW } from "../../project/admin-mock";
import InfoPage from "./InfoPage";
import { sceneUser, workspaceRoute, WS_CH, WS_SCENES, type WsScene } from "./workspace-mock";

// ?mock=workspace&scene=<名> (#612 P5): 群信息 "工作区" 子页与项目 / 域的映射编辑; 场景按真实点击打开确认框与弹层
// root 群信息页的 "工作区" 一行, inherited 继承自项目, override 本群覆盖, offline hxoad 连不上, pending 刚接入待初始化, reset 重置 Hark 的会话 (给要贴的初始化提示),
// revoke 吊销时 hxoad 离线 (代码权限待收回), member 普通成员只看, gone 建映射的人已离开, edit 群主打开映射弹层, project 项目设置, domain 域菜单的映射弹层
const STEP_MS = 500;
const click = (el: Element | null | undefined) => (el as HTMLElement | null | undefined)?.click();
const pointer = (el: Element | null | undefined) => el?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
const byText = (sel: string, text: string) => [...document.querySelectorAll(sel)].find((e) => e.textContent?.trim() === text);
const pressDialog = (verb: string) => click(byText("[role=alertdialog] button", verb));
const moreOf = (title: string) => [...document.querySelectorAll("[data-slot=item]")].find((row) => row.querySelector("[data-slot=item-title]")?.textContent?.trim() === title)?.querySelector("[data-more]");

const raw = new URLSearchParams(location.search).get("scene") ?? "inherited";
const scene: WsScene = (WS_SCENES as readonly string[]).includes(raw) ? (raw as WsScene) : "inherited";
const SETTINGS = scene === "project" || scene === "domain";
const STEPS: Partial<Record<WsScene, (() => void)[]>> = {
  reset: [() => click(document.querySelector("[data-ws-act=reset]")), () => pressDialog("重置")],
  revoke: [() => click(document.querySelectorAll("[data-ws-act=revoke]")[1]), () => pressDialog("吊销")],
  edit: [() => click(byText("[data-slot=item-title] button", "hxoa 工作区"))],
  domain: [() => pointer(moreOf("前端")), () => click(byText("[role=menuitem]", "工作区映射"))],
};

mockApi(sceneUser(scene).user, workspaceRoute(scene));
if (SETTINGS) location.hash = "#/chat/_project/j:dev";

function Page() {
  useEffect(() => {
    const timers = (STEPS[scene] ?? []).map((s, i) => setTimeout(s, STEP_MS * (i + 3)));
    return () => timers.forEach(clearTimeout);
  }, []);
  if (SETTINGS)
    return (
      <SidebarProvider className="h-screen w-full bg-background">
        <ChatArea loc={parseLoc(location.hash)} layout="wide" />
      </SidebarProvider>
    );
  return (
    <div className="flex h-dvh w-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <InfoPage channel={WS_CH} page={scene === "root" ? null : "workspace"} />
      </div>
    </div>
  );
}

export default function WorkspaceHarness() {
  const [ready, setReady] = useState(false);
  useEffect(
    () =>
      void mockSignIn().then(async () => {
        projects.receive({ t: PROJECTS_FRAME, full: ADMIN_VIEW });
        projects.enter("j:dev");
        await chats.loadChats().catch(() => undefined);
        setReady(true);
      }),
    [],
  );
  return <TooltipProvider>{ready ? <Page /> : null}</TooltipProvider>;
}
