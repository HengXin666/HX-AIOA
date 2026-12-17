import { useTheme } from "@hx/ui/theme";
import { Spin } from "@hx/ui/ui/spin";
import { KitToaster } from "../ui/kit/feedback";
import { Suspense, useEffect, useState } from "react";
import { lazyPreload } from "../core/cache";
import { hasRefresh, refresh } from "../core/auth";
import { chats } from "../core/chats";
import { feed } from "../core/feed";
import { agHub } from "../agentgui/hub";
import { todos } from "../core/todos";
import { shares } from "../core/shares";
import { faces } from "../core/faces";
import { link } from "../core/link";
import { presence } from "../core/presence";
import { resources } from "../core/resources";
import { probeUpdates } from "../core/probe-updates";
import { projects } from "../core/projects";
import { hydrateCache, preloadAll, prefetch } from "../core/cache";
import { api } from "../core/auth";
import { listInvites, listUsers, loadGithubBinding, loadMe, loadProfile } from "../core/account";
import * as plugins from "../core/plugins";
import { PATH_FILES, PATH_FILES_MIGRATE, PATH_INTEGRATIONS, PATH_SOURCES, type FileUsage, type MigrateJob } from "@hx-aioa/protocol";
import { AppGate } from "../ui/AppGate";
import { Login } from "../ui/Login";
import { Shell } from "../ui/Shell";
import { useLayout, useUser } from "./hooks";
import { useLoc } from "./router";
import { PluginExtHost } from "../ui/PluginExtHost";
import { ShareSheetHost } from "../ui/share/ShareSheet";
import { KitImagePicker } from "../ui/kit/image-picker";

// 手机浏览器只开放终端页 (#126) 与 Docker 页 (#206): 其余页面仍给 App 下载页
const TermPage = lazyPreload(() => import("../ui/term/TermPage"));
const DockerPage = lazyPreload(() => import("../ui/docker/DockerPage"));

const SKIN = "ink";

export function App() {
  const user = useUser();
  const narrow = useLayout() === "narrow";
  const loc = useLoc();
  const termOnly = narrow && loc.area === "res" && (loc.path[0] === "term" || loc.path[0] === "docker");
  const [booting, setBooting] = useState(hasRefresh);
  const { accent, setAccent } = useTheme();

  // 默认皮肤与安卓一致 (ink); 用户在设置里换过就不动
  useEffect(() => {
    if (!localStorage.getItem("hx-theme") && accent !== SKIN) setAccent(SKIN);
  }, [accent, setAccent]);

  useEffect(() => {
    if (booting) void refresh().finally(() => setBooting(false));
  }, [booting]);

  useEffect(() => {
    if (!user || !termOnly) return;
    const off = resources.attach();
    link.start();
    return () => {
      off();
      link.stop();
    };
  }, [user, termOnly]);

  useEffect(() => {
    if (!user || narrow) return;
    const offs = [chats.attach(), projects.attach(), presence.attach(), resources.attach(), feed.attach(), faces.attach(), todos.attach(), shares.attach(), agHub.attach(user.role === "owner"), probeUpdates.attach()];
    // 列表先读本地缓存, 再走 HTTP (带 ETag) 校验, 不等长连接; 连上后 welcome 再校验一次
    void chats.loadChats().then(() => chats.warm(), () => undefined);
    // 切页不留白 (#738): 懒包空闲时全部取回, 设置各页的数据先进缓存
    preloadAll();
    void hydrateCache(user.id).then(() => warmSettings(user.id, user.role));
    link.start();
    return () => {
      for (const off of offs) off();
      link.stop();
    };
  }, [user, narrow]);

  // 手机宽度: 不登录也不连接, 直接给 App 下载页
  if (narrow && !termOnly) return <AppGate />;
  if (booting) {
    return (
      <div className="flex h-full items-center justify-center bg-background">
        <Spin mode="fixed" />
      </div>
    );
  }
  return (
    <KitImagePicker>
      {!user ? (
        <Login />
      ) : termOnly ? (
        <Suspense fallback={null}>
          {user.role !== "owner" ? (
            <p className="p-6 text-sm text-muted-foreground">只有主账号能用终端与 Docker</p>
          ) : loc.path[0] === "docker" ? (
            <div className="h-full w-full bg-background">
              <DockerPage narrow />
            </div>
          ) : (
            <TermPage narrow openSubject={loc.path[1]} openExec={loc.path[2] === "exec" ? loc.path[3] : undefined} />
          )}
        </Suspense>
      ) : (
        <Shell />
      )}
      {user && !termOnly && <PluginExtHost />}
      {user && !termOnly && <ShareSheetHost />}
      <KitToaster />
    </KitImagePicker>
  );
}

// 设置各页的数据启动时先取进缓存 (#738), 键与各页 useCached 同名; 切到哪页都直接有内容, 页面挂载后照旧重验
function warmSettings(uid: string, role: string): void {
  void prefetch("me", loadMe);
  void prefetch("github", loadGithubBinding);
  void prefetch(`profile:${uid}`, () => loadProfile(uid));
  void prefetch("files", () => api<FileUsage>(PATH_FILES));
  void prefetch("files.migrate", async () => (await api<{ job: MigrateJob | null }>(PATH_FILES_MIGRATE)).job);
  void prefetch("plugins.market", () => plugins.list());
  if (role === "owner" || role === "admin") {
    void prefetch("users", listUsers);
    void prefetch("invites", listInvites);
  }
  if (role === "owner") {
    void prefetch("sources", async () => (await api<{ sources: unknown[] }>(PATH_SOURCES)).sources);
    void prefetch("integrations", async () => (await api<{ integrations: unknown[] }>(PATH_INTEGRATIONS)).integrations);
  }
}
