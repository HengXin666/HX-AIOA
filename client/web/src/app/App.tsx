import { useTheme } from "@hx/ui/theme";
import { Spin } from "@hx/ui/ui/spin";
import { Toaster } from "@hx/ui/ui/sonner";
import { useEffect, useState } from "react";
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
import { AppGate } from "../ui/AppGate";
import { Login } from "../ui/Login";
import { Shell } from "../ui/Shell";
import { useLayout, useUser } from "./hooks";
import { PluginExtHost } from "../ui/PluginExtHost";
import { ShareSheetHost } from "../ui/share/ShareSheet";

const SKIN = "ink";

export function App() {
  const user = useUser();
  const narrow = useLayout() === "narrow";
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
    if (!user || narrow) return;
    const offs = [chats.attach(), presence.attach(), resources.attach(), feed.attach(), faces.attach(), todos.attach(), shares.attach(), agHub.attach(user.role === "owner")];
    // 列表先读本地缓存, 再走 HTTP (带 ETag) 校验, 不等长连接; 连上后 welcome 再校验一次
    void chats.loadChats().catch(() => undefined);
    link.start();
    return () => {
      for (const off of offs) off();
      link.stop();
    };
  }, [user, narrow]);

  // 手机宽度: 不登录也不连接, 直接给 App 下载页
  if (narrow) return <AppGate />;
  if (booting) {
    return (
      <div className="flex h-full items-center justify-center bg-background">
        <Spin mode="fixed" />
      </div>
    );
  }
  return (
    <>
      {user ? <Shell /> : <Login />}
      {user && <PluginExtHost />}
      {user && <ShareSheetHost />}
      <Toaster />
    </>
  );
}
