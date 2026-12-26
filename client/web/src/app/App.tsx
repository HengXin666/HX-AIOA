import { Spin } from "@hx/ui/ui/spin";
import { KitToaster } from "../ui/kit/feedback";
import { lazy, Suspense, useEffect, useState } from "react";
import { hasRefresh, refresh } from "../core/auth";
import { chats } from "../core/chats";
import { topicRefs } from "../core/topic-refs";
import { topics } from "../core/topics";
import { feed } from "../core/feed";
import { agHub } from "../agentgui/hub";
import { todos } from "../core/todos";
import { shares } from "../core/shares";
import { faces } from "../core/faces";
import { link } from "../core/link";
import { presence } from "../core/presence";
import { liveTurns } from "../core/live-turns";
import { resources } from "../core/resources";
import { probeUpdates } from "../core/probe-updates";
import { projects } from "../core/projects";
import { AppGate } from "../ui/AppGate";
import { Login } from "../ui/Login";
import { Shell } from "../ui/Shell";
import { useLayout, useUser } from "./hooks";
import { useLoc } from "./router";
import { PluginExtHost } from "../ui/PluginExtHost";
import { ShareSheetHost } from "../ui/share/ShareSheet";
import { KitImagePicker } from "../ui/kit/image-picker";
import { callbackOf } from "../ui/bgm/oauth-model";

// 手机浏览器只开放终端页 (#126) 与 Docker 页 (#206): 其余页面仍给 App 下载页
const TermPage = lazy(() => import("../ui/term/TermPage"));
const DockerPage = lazy(() => import("../ui/docker/DockerPage"));
// bgm 授权回调 (#931): 地址带 ?bgm=callback 时整页是回调页, 手机宽度也给 (先深链回 App)
const BgmOAuthCallback = lazy(() => import("../ui/bgm/OAuthCallback").then((m) => ({ default: m.BgmOAuthCallback })));
const BGM_CB = callbackOf(location.search);

export function App() {
  const user = useUser();
  const narrow = useLayout() === "narrow";
  const loc = useLoc();
  const termOnly = narrow && loc.area === "res" && (loc.path[0] === "term" || loc.path[0] === "docker");
  const [booting, setBooting] = useState(hasRefresh);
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
    const offs = [chats.attach(), topics.attach(), topicRefs.attach(), projects.attach(), presence.attach(), liveTurns.attach(), resources.attach(), feed.attach(), faces.attach(), todos.attach(), shares.attach(), agHub.attach(user.role === "owner"), probeUpdates.attach()];
    // 列表先读本地缓存, 再走 HTTP (带 ETag) 校验, 不等长连接; 连上后 welcome 再校验一次
    void chats.loadChats().catch(() => undefined);
    link.start();
    return () => {
      for (const off of offs) off();
      link.stop();
    };
  }, [user, narrow]);

  const spin = (
    <div className="flex h-full items-center justify-center bg-background">
      <Spin mode="fixed" />
    </div>
  );
  // 手机交给 App 不用登录; 浏览器里完成要登录态, 宽屏没登录先登录, 登录后接着交
  if (BGM_CB) {
    if (booting) return spin;
    return (
      <Suspense fallback={spin}>
        {!narrow && !user ? <Login /> : <BgmOAuthCallback cb={BGM_CB} phone={narrow} />}
        <KitToaster />
      </Suspense>
    );
  }
  // 手机宽度: 不登录也不连接, 直接给 App 下载页
  if (narrow && !termOnly) return <AppGate />;
  if (booting) return spin;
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
