import { deployCapsCore, deployTargetOf, PATH_AVATAR, PATH_DEPLOY_CAPS, PATH_SETTINGS, type TaskSnapshot } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_ITEMS, MOCK_WAITING } from "../../core/bell-mock";
import { chats } from "../../core/chats";
import { feed } from "../../core/feed";
import { link } from "../../core/link";
import { MOCK_HOSTS, overviewRoute, pinMockCard } from "../../core/overview-mock";
import { projects } from "../../core/projects";
import { resources } from "../../core/resources";
import { MOCK_USERS } from "../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { adminRoute } from "../project/admin-mock";
import { Shell } from "../Shell";
import { KitImagePicker } from "../kit";
import { newVersion } from "../../core/version";
import { checkNotes, primeNotes } from "../../core/release-notes";
import { mockNotes } from "../../core/release-notes-mock";
import { promptsRoute } from "./prompts-mock";
import { convergeRoute } from "./converge-mock";
import { sendersRoute } from "../chat/senders-mock";
import { flowsRoute } from "../workflow/flows-mock";
import { avatarMock } from "../../core/avatar-state-mock";
import { PluginExtHost } from "../PluginExtHost";
import { THEMES_PARAM } from "../dev/themes-mock";

// ?mock=settings: 整个外壳 (应用侧栏 + 栏), 主人账号, 默认 #/me/prompts (#393 验收截图)。
// &update=auto|manual 顶部新版本条 (#760), &feed 灌一份总览快照 (需要我 / 进行中有数, #736), &side=icon 侧栏收起;
// &notes=popup|entry|page 更新说明弹窗, 侧栏入口的版本号与更新页 (#787, page 配 &hash=%23/updates); &hash=<地址> 看别的页 (如 %23/chat/_ws/w:hxoa; %23/res/gh 与 %23/overview 带 GitHub, 设备, CF 假数据; %23/res/gh 加 &ghsync=stale|partial 看走势的落后 / 部分失败, #2074), &open=switch 打开项目切换, &menu=<工作区 id> 再开该工作区头的菜单, &cards 勾上示例插件卡片;
// &hash=%23/me/avatars 看头像页 (#2123, 假服务端 core/avatar-state-mock.ts: 猫猫组, 像素风, Hark 主号等; &migrate=before 看迁移前, 默认迁移后; 其余参数见 Avatars.tsx 头注);
// &hash=%23/me/converge 看域迁成项目 (#2541, &converge=applied|failed|rolled 预置一条执行记录);
// &hash=%23/me/deploy 看部署页 (#1480), &target=cf|docker 换部署目标 (默认 docker; 绑定照 compose: FILES, WORKFLOW_DB, TEMP_MAIL_DB)
const params = new URLSearchParams(location.search);
const ENTER = "j:product";
const OPEN_DELAY_MS = 700;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const RUNNING = { id: "t2", title: "整理本周 issue", agent: "Claude Code", state: "running", updated: Date.now() - 60_000, progress: 0.4 } as unknown as TaskSnapshot;

const AVATARS = avatarMock();

mockApi(MOCK_USERS[0]!, (path, init, url) => {
  const av = AVATARS.route(path, init);
  if (av !== undefined) return av;
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path === PATH_DEPLOY_CAPS) return deployCapsCore(deployTargetOf(params.get("target") ?? "docker"), { FILES: true, WORKFLOW_DB: true, TEMP_MAIL_DB: true });
  const r = convergeRoute(path, init) ?? promptsRoute(path, init, url) ?? flowsRoute(path) ?? sendersRoute(path, init) ?? adminRoute(path, init, url) ?? overviewRoute(path);
  if (r === undefined && (init?.method === "PUT" || init?.method === "PATCH")) return {};
  return r;
});

async function boot(): Promise<void> {
  await mockSignIn();
  chats.attach();
  projects.attach();
  resources.attach();
  if (params.has("cards")) pinMockCard();
  if (params.has("feed")) {
    feed.attach();
    link.frames.emit({ t: "overview", overview: { generatedAt: Date.now(), layers: { need_me: MOCK_ITEMS.filter((i) => i.ev.priority === "need_me") }, tasks: [...MOCK_WAITING, RUNNING] } });
  }
  await projects.reload();
  link.frames.emit({ t: "hosts", hosts: MOCK_HOSTS });
  link.frames.emit({ t: "probes", subjects: MOCK_HOSTS.map((h) => h.subject) });
  projects.enter(ENTER);
  await chats.loadChats().catch(() => undefined);
  location.hash = params.get("hash") ?? "#/me/prompts";
  // &update=auto|manual: 顶部 "新版本已就绪" 条 (#760)
  const update = params.get("update");
  if (update) setTimeout(() => newVersion.emit(update !== "manual"), OPEN_DELAY_MS);
  mockReleaseNotes(params.get("notes"));
}

// &notes=popup 打开时弹更新说明 (上次看到的是第 3 版, 弹新的两版, ⚙ 上一个点, 菜单里 更新动态 标版本号), &notes=entry 只标 ⚙, &notes=page 配 &hash=%23/updates 看更新页 (上次弹过的两版标 新) (#787), &notes=file 读 public 下真的 release-notes.json (#1498)
const NOTES_SEEN = "aioa.notes.seen";
// &notes=file 不换假数据, 读 public/release-notes.json (放一份部署生成的, 看真数据的更新页, #1498)
function mockReleaseNotes(mode: string | null): void {
  if (!mode || mode === "file") return;
  const data = mockNotes();
  primeNotes(data);
  const older = data.notes[2]?.at ?? 0;
  const fresh = mode === "popup" || mode === "entry";
  localStorage.setItem(NOTES_SEEN, JSON.stringify(fresh ? { at: older } : { at: data.notes[0]?.at ?? 0, prev: older }));
  if (fresh) setTimeout(() => void checkNotes(mode === "popup"), OPEN_DELAY_MS);
}

// 侧栏展开时没有切换弹层, 工作区菜单在侧栏项目树的工作区行上 (点 ⋯ 出菜单)
function openForShot(): void {
  if (params.get("side") === "icon") window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true }));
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
      <KitImagePicker>
        {/* &themes: 主题走插件路径 (假 /plugin-contrib/themes -> PluginExtHost -> ThemeHost), 配本机外观里选中的主题截图 */}
        {params.has(THEMES_PARAM) && <PluginExtHost />}
        <Shell />
      </KitImagePicker>
    </div>
  ) : null;
}
