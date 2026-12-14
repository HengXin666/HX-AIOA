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
import { dropHxoad, sceneUser, workspaceRoute, WS_CH, WS_SCENES, type WsScene } from "./workspace-mock";
import { MAPPING_TITLE } from "../../project/MappingRow";

// ?mock=workspace&scene=<名> (#612 P5): 群信息 "工作区" 子页与项目 / 域的映射编辑; 场景按真实点击打开确认框与弹层
// root 群信息页的 "工作区" 一行, inherited 继承自项目, override 本群覆盖, offline 读到过之后 hxoad 断了 (旧卡片变灰), pending 刚接入待初始化,
// resetask 重置 Codex 会话的确认框, reset 重置 Hark 的会话 (给要贴的初始化提示), revokeask 吊销确认框, revoke 吊销时 hxoad 离线 (代码权限待收回),
// member 普通成员只看, gone 建映射的人已离开, edit 继承中打开本群映射弹层, overedit 本群覆盖时的弹层 (删除本群映射), drop 删除本群映射的确认框,
// project 项目设置, projectedit 项目映射弹层 (两个工作区, #700), projectempty 项目还没有映射时的弹层, domainmenu 域行 ⋯ 菜单, domain 域菜单的映射弹层
const STEP_MS = 500;
const click = (el: Element | null | undefined) => (el as HTMLElement | null | undefined)?.click();
const pointer = (el: Element | null | undefined) => el?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
const byText = (sel: string, text: string) => [...document.querySelectorAll(sel)].find((e) => e.textContent?.trim() === text);
const pressDialog = (verb: string) => click(byText("[role=alertdialog] button", verb));
const moreOf = (title: string) => [...document.querySelectorAll("[data-slot=item]")].find((row) => row.querySelector("[data-slot=item-title]")?.textContent?.trim() === title)?.querySelector("[data-more]");

const whenThere = (sel: string) => new Promise<Element>((ok) => { const t = setInterval(() => { const el = document.querySelector(sel); if (el) (clearInterval(t), ok(el)); }, 200); });

const raw = new URLSearchParams(location.search).get("scene") ?? "inherited";
const scene: WsScene = (WS_SCENES as readonly string[]).includes(raw) ? (raw as WsScene) : "inherited";
const SETTINGS = scene === "project" || scene === "projectedit" || scene === "projectempty" || scene === "domain" || scene === "domainmenu";
const act = (kind: string, i: number) => () => click(document.querySelectorAll(`[data-ws-act=${kind}]`)[i]);
const openMap = () => click(document.querySelector("[data-ws-map]"));
const STEPS: Partial<Record<WsScene, (() => void)[]>> = {
  offline: [() => (dropHxoad(), document.dispatchEvent(new Event("visibilitychange")))],
  resetask: [act("reset", 1)],
  reset: [act("reset", 0), () => pressDialog("重置")],
  revokeask: [act("revoke", 1)],
  revoke: [act("revoke", 1), () => pressDialog("吊销")],
  edit: [openMap],
  overedit: [openMap],
  // 列表删空后 "保存" 才换成 "删除本群映射"
  drop: [openMap, () => document.querySelectorAll("[data-mapping-unbind]").forEach(click), () => click(document.querySelector("[data-mapping-drop-ask]"))],
  // 项目设置是异步读出来的: 等那一行出现再点
  projectedit: [() => void whenThere("[data-ws-project-map]").then(click)],
  projectempty: [() => void whenThere("[data-ws-project-map]").then(click)],
  domainmenu: [() => pointer(moreOf("前端"))],
  domain: [() => pointer(moreOf("前端")), () => click(byText("[role=menuitem]", MAPPING_TITLE))],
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
