import { SidebarProvider } from "@hx/ui/ui/sidebar";
import { useEffect, useState } from "react";
import { parseLoc, type Loc } from "../../app/router";
import { chats } from "../../core/chats";
import { PROJECTS_FRAME } from "../../core/projects-const";
import { projects } from "../../core/projects";
import { mockSignIn } from "../dev/harness";
import ChatArea from "../chat";
import MeArea from "../me";
import { ADMIN_VIEW, installAdminMock } from "./admin-mock";
import { NewProject } from "./NewProject";

// ?mock=admin&scene=<名>: 建项目, 项目设置, 工作区设置, 邀请 (#348 验收截图); 项目与工作区设置在消息栏详情区 (#393); 场景按真实点击打开弹层与菜单; project-icon 开项目换图标 (#411); project-invite 生成项目邀请码 (#416)
type Step = () => void;
type Scene = { hash: string; steps?: Step[]; newProject?: string };

const STEP_MS = 450;
const pointer = (el: Element | null | undefined) => el?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
const click = (el: Element | null | undefined) => (el as HTMLElement | null | undefined)?.click();
const byText = (sel: string, text: string) => [...document.querySelectorAll(sel)].find((e) => e.textContent?.trim() === text);
// 某一行 (按标题找) 里的 ⋯ 按钮
const moreOf = (title: string) => [...document.querySelectorAll("[data-slot=item]")].find((row) => row.querySelector("[data-slot=item-title]")?.textContent?.trim() === title)?.querySelector("[data-more]");
const typeInto = (sel: string, text: string) => {
  const el = document.querySelector<HTMLInputElement>(sel);
  if (!el) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

const PROJECT = "#/chat/_project/j:product";
const HXOA = "#/chat/_ws/w:hxoa";
const SCENES: Record<string, Scene> = {
  new: { hash: "#/chat", newProject: "w:design", steps: [() => typeInto("[role=dialog] input", "品牌升级")] },
  "new-ws-menu": { hash: "#/chat", newProject: "w:design", steps: [() => typeInto("[role=dialog] input", "品牌升级"), () => pointer(document.querySelector("[role=dialog] [data-menu-row=工作区]"))] },
  project: { hash: PROJECT },
  "project-access": { hash: PROJECT, steps: [() => pointer(document.querySelector("[data-menu-row=可见性]"))] },
  "project-icon": { hash: PROJECT, steps: [() => click(byText("[data-slot=item-title] button", "图标"))] },
  "project-people": { hash: PROJECT, steps: [() => click(document.querySelector("[aria-label=添加成员]")), () => pointer(document.querySelector("[data-people-role]"))] },
  "project-member-menu": { hash: PROJECT, steps: [() => pointer(moreOf("小明"))] },
  "project-domain-drop": { hash: PROJECT, steps: [() => pointer(moreOf("需求")), () => click(byText("[role=menuitem]", "删除"))] },
  "project-move": {
    hash: PROJECT,
    steps: [() => click(byText("[data-slot=item-title] button", "移动群")), () => click(document.querySelectorAll("[cmdk-item]")[0]),
      () => click(document.querySelectorAll("[cmdk-item]")[3]), () => pointer(document.querySelector("[data-move-target]"))],
  },
  "project-invite": { hash: PROJECT, steps: [() => click(byText("[data-slot=item-title] button", "项目邀请码"))] },
  "project-delete": { hash: PROJECT, steps: [() => click(byText("[data-slot=item-title] button", "删除项目"))] },
  "ws-hxoa": { hash: HXOA, steps: [() => pointer(moreOf("运营组"))] },
  "ws-mode": { hash: HXOA, steps: [() => pointer(document.querySelector("[data-menu-row=谁能新建项目]"))] },
  "ws-novice": { hash: "#/chat/_ws/w:novice" },
  invite: { hash: "#/me/members", steps: [() => pointer(document.querySelector("[data-invite-ws]"))] },
};

function useLoc(): Loc {
  const [loc, setLoc] = useState(() => parseLoc(location.hash));
  useEffect(() => {
    const on = () => setLoc(parseLoc(location.hash));
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return loc;
}

const sceneName = new URLSearchParams(location.search).get("scene") ?? "project";
const scene = SCENES[sceneName] ?? SCENES.project!;
installAdminMock();
location.hash = scene.hash;

function Admin() {
  const loc = useLoc();
  const [newOpen, setNewOpen] = useState(Boolean(scene.newProject));
  useEffect(() => {
    const timers = (scene.steps ?? []).map((s, i) => setTimeout(s, STEP_MS * (i + 2)));
    return () => timers.forEach(clearTimeout);
  }, []);
  return (
    <SidebarProvider className="h-screen w-full bg-background">
      {loc.area === "chat" ? <ChatArea loc={loc} layout="wide" /> : <MeArea loc={loc} layout="wide" />}
      {scene.newProject && <NewProject open={newOpen} onOpenChange={setNewOpen} workspace={scene.newProject} />}
    </SidebarProvider>
  );
}

export default function AdminHarness() {
  const [ready, setReady] = useState(false);
  useEffect(
    () =>
      void mockSignIn().then(async () => {
        projects.receive({ t: PROJECTS_FRAME, full: ADMIN_VIEW });
        await chats.loadChats().catch(() => undefined);
        setReady(true);
      }),
    [],
  );
  return ready ? <Admin /> : null;
}
