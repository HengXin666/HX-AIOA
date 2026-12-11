import { PATH_AVATAR, PATH_SETTINGS } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { chats } from "../../core/chats";
import { link } from "../../core/link";
import { MOCK_HOSTS, overviewRoute, pinMockCard } from "../../core/overview-mock";
import { projects } from "../../core/projects";
import { resources } from "../../core/resources";
import { MOCK_USERS } from "../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { adminRoute } from "../project/admin-mock";
import { Shell } from "../Shell";
import { promptsRoute } from "./prompts-mock";
import { sendersRoute } from "../chat/senders-mock";

// ?mock=settings: 整个外壳 (应用侧栏 + 栏), 主人账号, 默认 #/me/prompts (#393 验收截图)。
// &hash=<地址> 看别的页 (如 %23/chat/_ws/w:hxoa; %23/res/gh 与 %23/overview 带 GitHub, 设备, CF 假数据), &open=switch 打开项目切换, &menu=<工作区 id> 再开该工作区头的菜单, &cards 勾上示例插件卡片
const params = new URLSearchParams(location.search);
const ENTER = "j:product";
const OPEN_DELAY_MS = 700;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");

mockApi(MOCK_USERS[0]!, (path, init, url) => {
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_SETTINGS) return { settings: {} };
  const r = promptsRoute(path, init, url) ?? sendersRoute(path, init) ?? adminRoute(path, init, url) ?? overviewRoute(path);
  if (r === undefined && (init?.method === "PUT" || init?.method === "PATCH")) return {};
  return r;
});

async function boot(): Promise<void> {
  await mockSignIn();
  chats.attach();
  projects.attach();
  resources.attach();
  if (params.has("cards")) pinMockCard();
  await projects.reload();
  link.frames.emit({ t: "hosts", hosts: MOCK_HOSTS });
  link.frames.emit({ t: "probes", subjects: MOCK_HOSTS.map((h) => h.subject) });
  projects.enter(ENTER);
  await chats.loadChats().catch(() => undefined);
  location.hash = params.get("hash") ?? "#/me/prompts";
}

// 侧栏展开时没有切换弹层, 工作区菜单在侧栏项目树的工作区行上 (点 ⋯ 出菜单)
function openForShot(): void {
  if (params.get("open") !== "switch") return;
  document.querySelector<HTMLElement>("[aria-label='切换项目']")?.click();
  const ws = params.get("menu");
  if (!ws) return;
  setTimeout(() => {
    const el = document.querySelector<HTMLElement>(`[data-ws-menu='${ws}']`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
    if (el.closest("[data-sidebar=content]")) el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: r.left, clientY: r.bottom }));
  }, OPEN_DELAY_MS / 2);
}

export default function SettingsHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void boot().then(() => setReady(true)), []);
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(openForShot, OPEN_DELAY_MS);
    return () => clearTimeout(t);
  }, [ready]);
  return ready ? (
    <div className="h-screen w-full bg-background">
      <Shell />
    </div>
  ) : null;
}
