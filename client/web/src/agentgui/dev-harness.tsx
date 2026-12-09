import { SidebarInset, SidebarProvider } from "@hx/ui/ui/sidebar";
import { KitToaster } from "../ui/kit/feedback";
import { useLayout } from "../app/hooks";
import { SHELL_INSET } from "../core/constants";
import { useLoc } from "../app/router";
import { useEffect, useState } from "react";
import AgentGui from "../ui/agent/gui";
import { AppSidebar, TopBar } from "../ui/shell/Sidebar";
import { deviceKey } from "./keys";
import { putPair } from "./pairs";

// ?agpair=<地址>: 联调用, 绕过 Hub 直接让本地探针脚本登记这台浏览器 (脚本在 /pair 上调 ag_pair)
async function devPair(url: string): Promise<void> {
  const k = await deviceKey();
  const r = await fetch(`${url}/pair`, { method: "POST", body: JSON.stringify({ id: k.id, name: "dev 浏览器", pub: k.pub }) });
  const p = (await r.json()) as { host: string; pub: JsonWebKey; routes: { kind: "local"; url: string }[] };
  putPair({ host: p.host, pub: p.pub, routes: p.routes, at: Date.now() });
}

// 只在 vite dev 且地址带 ?agmock 时由 main.tsx 加载: 不登录, 套上与线上相同的外壳 (侧栏 + 顶栏), 用内存模拟主机看工作台
export default function DevHarness() {
  const loc = useLoc();
  const layout = useLayout();
  const pairUrl = new URLSearchParams(location.search).get("agpair");
  const [ready, setReady] = useState(!pairUrl);
  useEffect(() => {
    if (pairUrl) void devPair(pairUrl).finally(() => setReady(true));
  }, [pairUrl]);
  if (!ready) return null;
  const page = <AgentGui loc={loc.area === "agent" ? loc : { area: "agent", path: ["gui"] }} layout={layout} />;
  if (layout === "narrow")
    return (
      <SidebarProvider className="h-full min-h-0 bg-background">
        <KitToaster />
        {page}
      </SidebarProvider>
    );
  return (
    <SidebarProvider defaultOpen={layout === "wide"} className="h-full min-h-0">
      <KitToaster />
      <AppSidebar area="agent" />
      <SidebarInset className={`min-h-0 min-w-0 overflow-hidden ${SHELL_INSET}`}>
        <TopBar area="agent" onSearch={() => undefined} />
        <div className="flex min-h-0 flex-1">{page}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
