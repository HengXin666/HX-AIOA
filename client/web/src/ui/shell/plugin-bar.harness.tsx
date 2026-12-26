import { MOUNTS_POINT, PATH_CHATS, PATH_FAVORITES, PATH_SETTINGS, PATH_SPACES, type MountDecl, type SpaceWithState } from "@hx-aioa/protocol";
import { SidebarProvider } from "@hx/ui/ui/sidebar";
import { useEffect, useState } from "react";
import bgm from "../../../../../plugins/hengxin666.bgm/plugin.json";
import github from "../../../../../plugins/hengxin666.github/plugin.json";
import kit from "../../../../../plugins/hengxin666.kit/plugin.json";
import metro from "../../../../../plugins/hengxin666.metro/plugin.json";
import todo from "../../../../../plugins/hengxin666.todo/plugin.json";
import hxoa from "../../../../../server/src/hxoa/manifest.json";
import { MOCK_CHATS, MOCK_PROJECTS, MOCK_USERS } from "../../core/projects-mock";
import { PATH_PROJECTS } from "../../core/projects-const";
import { mockApi, mockSignIn } from "../dev/harness";
import { AppSidebar } from "./Sidebar";

// ?mock=plugin-bar (#1738): 侧栏插件栏, 挂载取自仓库里的真实清单; &before 去掉 entry (等于旧清单), 看清理前的样子
// 起 vite 时要 GITHUB_RUN_NUMBER=999, app.page 插槽按构建号放行
const BEFORE = new URLSearchParams(location.search).has("before");
type Manifest = { id: string; space?: { id: string; title: string; icon?: string }; contributes?: { mounts?: unknown[]; widgets?: { panel?: unknown }[] }; group?: { title?: string }; name: string; icon?: string };
const MANIFESTS = [todo, github, kit, metro, bgm, hxoa] as unknown as Manifest[];

const mounts = MANIFESTS.flatMap((m) =>
  ((m.contributes?.mounts ?? []) as MountDecl[]).map(({ entry, ...rest }) => ({ ...rest, ...(BEFORE || entry === undefined ? {} : { entry }), plugin: m.id })),
);
const space = (id: string, title: string, icon?: string): SpaceWithState => ({ id, title, ...(icon ? { icon } : {}), panels: [], state: {} }) as unknown as SpaceWithState;
const spaces = [
  ...MANIFESTS.filter((m) => m.space).map((m) => space(m.space!.id, m.space!.title, m.space!.icon)),
  ...MANIFESTS.filter((m) => m.contributes?.widgets?.some((w) => w.panel)).map((m) => space(`widgets:${m.id}`, m.group?.title ?? m.name, m.icon)),
];

mockApi(MOCK_USERS[0]!, (path) => {
  if (path.includes("/plugin-contrib/")) return { items: path.endsWith(`/${MOUNTS_POINT}`) ? mounts : [] };
  if (path === PATH_SPACES) return { spaces };
  if (path === PATH_CHATS) return { chats: MOCK_CHATS };
  if (path === PATH_PROJECTS) return MOCK_PROJECTS;
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path === PATH_FAVORITES) return { favorites: [] };
  return undefined;
});

export default function PluginBarHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void mockSignIn().then(() => setReady(true));
  }, []);
  if (!ready) return null;
  return (
    <SidebarProvider className="h-screen bg-background">
      <AppSidebar area="plugins" />
      <main className="p-6 text-sm text-muted-foreground">{BEFORE ? "清理前: 清单没有 entry" : "清理后: 待办看板, 选择仓库只作子页"}</main>
    </SidebarProvider>
  );
}
