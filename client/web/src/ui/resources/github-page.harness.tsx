import { GITHUB_PLUGIN, MOUNTS_POINT, PATH_AVATAR, PATH_SETTINGS, type PluginView, type SlotItem } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import PAGE_FX from "../../../../../protocol/fixtures/plugin-view/github-page.json";
import BRANCH_FX from "../../../../../protocol/fixtures/plugin-view/github-branches.json";
import HEAT_FX from "../../../../../protocol/fixtures/plugin-view/github-heat.json";
import FOOT_FX from "../../../../../protocol/fixtures/plugin-view/github-footprint.json";
import { chats } from "../../core/chats";
import { projects } from "../../core/projects";
import { MOCK_USERS } from "../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { Shell } from "../Shell";

// ?mock=github-page (#1361): 整个外壳打开 GitHub 页 #/res/gh, 页面全是 github 插件的界面 (服务端单测出的样例): res.detail 额度 / 仓库 / 足迹, overview.card 今天 / 未合入分支 / 每日动态;
// &page=pick 打开选择仓库 (app.page); 插槽按构建号放行, dev 下用 GITHUB_RUN_NUMBER=999 起 vite 才画
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const params = new URLSearchParams(location.search);
type Mount = Omit<SlotItem, "plugin" | "view$"> & { view$: unknown };
const item = (m: Mount): SlotItem => ({ ...m, plugin: GITHUB_PLUGIN, view$: m.view$ as PluginView });
const id = (s: string) => `${GITHUB_PLUGIN}.${s}`;
const RES: SlotItem[] = [
  item({ id: id("quota"), slot: "res.detail", view: id("quota"), title: "Actions 额度", icon: "gauge", summary: "本月 Actions 分钟, 按天走势与分仓库排行", order: 10, view$: PAGE_FX.quota }),
  item({ id: id("repos"), slot: "res.detail", view: id("repos"), title: "仓库", icon: "github", summary: "关注的仓库按最近推送排, 每个仓库的最新 CI", order: 20, view$: PAGE_FX.repos }),
  item({ id: id("footprint"), slot: "res.detail", view: id("footprint"), title: "足迹", icon: "star", order: 30, view$: FOOT_FX.data }),
];
const CARDS: SlotItem[] = [
  item({ id: id("today"), slot: "overview.card", view: id("today"), title: "GitHub 今天", icon: "github", view$: PAGE_FX.today }),
  item({ id: id("branches"), slot: "overview.card", view: id("branches"), title: "未合入分支", icon: "git-branch", view$: BRANCH_FX.data }),
  item({ id: id("daily"), slot: "overview.card", view: id("daily"), title: "每日动态", icon: "activity", view$: HEAT_FX.data }),
];
const PICK = item({ id: id("pick"), slot: "app.page", view: id("pick"), title: "选择仓库", icon: "list-checks", summary: "勾选要在 GitHub 页显示的仓库", view$: PAGE_FX.pick });
const NAV = { id: id("nav"), slot: "res.nav", host: "res.gh", title: "GitHub", order: 30, plugin: GITHUB_PLUGIN };
const ALL = [...RES, ...CARDS, PICK];

mockApi(MOCK_USERS[0]!, (path, init) => {
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path.endsWith(`/plugin-contrib/${MOUNTS_POINT}`)) return { items: [...ALL.map((m) => ({ ...m, view$: undefined })), NAV] };
  if (path.includes("/plugin-slot/res.detail")) return { slot: "res.detail", items: RES };
  if (path.includes("/plugin-slot/overview.card")) return { slot: "overview.card", items: CARDS };
  if (path.includes("/plugin-view/") && init?.method === "POST") return { toast: "已同步 4 个仓库" };
  if (path.includes("/plugin-view/")) return ALL.find((m) => path.endsWith(`/${encodeURIComponent(m.view ?? "")}`))?.view$ ?? PAGE_FX.repos;
  if (init?.method === "PUT" || init?.method === "PATCH" || init?.method === "POST") return {};
  return undefined;
});

async function boot(): Promise<void> {
  await mockSignIn();
  chats.attach();
  projects.attach();
  await projects.reload().catch(() => undefined);
  location.hash = params.get("page") === "pick" ? `#/plugins/${GITHUB_PLUGIN}/${PICK.id}` : "#/res/gh";
}

export default function GithubPageHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void boot().then(() => setReady(true)), []);
  return ready ? (
    <div className="h-screen w-full bg-background">
      <Shell />
    </div>
  ) : null;
}
