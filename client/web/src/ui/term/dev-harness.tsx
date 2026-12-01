import type { DkContainer } from "@hx-aioa/protocol";
import { Toaster } from "@hx/ui/ui/sonner";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useState } from "react";
import type { DkList } from "../../term/docker";
import type { Tab } from "../../term/tabs";
import { DockerPanel } from "./DockerPanel";
import { SideSwitch, type SidePane } from "./SideSwitch";

// 只在 vite dev 且地址带 ?dkmock 时由 main.tsx 加载: 不登录, 用假容器看终端左栏的 Docker 页 (#206), 截图自检用, 生产包里剔除
const C = (id: string, name: string, image: string, state: string, status: string, extra: Partial<DkContainer> = {}): DkContainer => ({
  id,
  name,
  image,
  state,
  status,
  created: 0,
  ports: [],
  mounts: [],
  ...extra,
});
const LIST: DkList = {
  available: true,
  containers: [
    C("a1", "site-web-1", "nginx:1.27", "running", "Up 3 hours", {
      project: "site",
      service: "web",
      ports: [
        { priv: 80, pub: 8080, ip: "0.0.0.0", type: "tcp" },
        { priv: 443, pub: 8443, ip: "0.0.0.0", type: "tcp" },
      ],
      mounts: [{ type: "bind", src: "/srv/www", dst: "/usr/share/nginx/html", rw: false }],
      cmd: "nginx -g 'daemon off;'",
    }),
    C("a2", "site-db-1", "postgres:16", "exited", "Exited (0) 2 days ago", { project: "site", service: "db", mounts: [{ type: "volume", src: "site_pg", dst: "/var/lib/postgresql/data", rw: true }] }),
    C("a3", "site-cache-1", "redis:7", "restarting", "Restarting (1) 5 seconds ago", { project: "site", service: "cache" }),
    C("b1", "hx-aioa-probe", "ghcr.io/hengxin666/probe:latest", "running", "Up 9 days", { ports: [{ priv: 9100, type: "tcp" }] }),
  ],
};
const session = { status: "live", reason: "", live: true, changed: { on: () => () => undefined }, input: () => undefined };
const dk = { list: async () => LIST, action: async () => undefined, logs: async () => ({ stop: () => undefined }) };
const TAB = { id: "t1", subject: "nas", title: "nas", session, dk } as unknown as Tab;

export default function DockerHarness() {
  const [pane, setPane] = useState<SidePane>("docker");
  return (
    <TooltipProvider>
      <div className="flex h-screen w-[300px] flex-col border-r bg-sidebar/40">
        <SideSwitch value={pane} onChange={setPane} />
        {pane === "docker" && <DockerPanel tab={TAB} />}
        <Toaster />
      </div>
    </TooltipProvider>
  );
}
