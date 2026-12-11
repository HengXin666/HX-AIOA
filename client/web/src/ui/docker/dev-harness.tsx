import type { DkComposeFile, DkContainer, DkInspect } from "@hx-aioa/protocol";
import { KitToaster } from "../kit/feedback";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useLayout } from "../../app/hooks";
import type { DkList } from "../../term/docker";
import DockerPage from "./DockerPage";
import { DkSourceCtx, type DkApi, type DkSource } from "./source";

// 只在 vite dev 且地址带 ?dkmock 时由 main.tsx 加载: 不登录, 用假容器看 Docker 页 (#206), 截图自检用, 生产包里剔除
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
const SITE = { project: "site", workdir: "/srv/site", configFiles: ["/srv/site/compose.yaml", "/srv/site/compose.override.yml", "/srv/site/secret.yml"] };
const LIST: DkList = {
  available: true,
  containers: [
    C("a1", "site-web-1", "nginx:1.27", "running", "Up 3 hours", {
      ...SITE,
      service: "web",
      ports: [
        { priv: 80, pub: 8080, ip: "0.0.0.0", type: "tcp" },
        { priv: 443, pub: 8443, ip: "0.0.0.0", type: "tcp" },
      ],
      mounts: [{ type: "bind", src: "/srv/site/www", dst: "/usr/share/nginx/html", rw: false }],
      cmd: "nginx -g 'daemon off;'",
    }),
    C("a2", "site-db-1", "postgres:16", "exited", "Exited (0) 2 days ago", { ...SITE, service: "db", mounts: [{ type: "volume", src: "site_pg", dst: "/var/lib/postgresql/data", rw: true }] }),
    C("a3", "site-cache-1", "redis:7", "restarting", "Restarting (1) 5 seconds ago", { ...SITE, service: "cache" }),
    C("m1", "monitor-grafana-1", "grafana/grafana:11", "running", "Up 9 days", {
      project: "monitor",
      workdir: "/opt/monitor",
      configFiles: ["/opt/monitor/docker-compose.yml"],
      service: "grafana",
      ports: [{ priv: 3000, pub: 3000, ip: "127.0.0.1", type: "tcp" }],
    }),
    C("b1", "hx-aioa-probe", "ghcr.io/hengxin666/probe:latest", "running", "Up 9 days", { ports: [{ priv: 9100, type: "tcp" }] }),
  ],
};
const INSPECT: DkInspect = {
  env: ["PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin", "NGINX_VERSION=1.27.3", "TZ=Asia/Shanghai", "API_TOKEN=sk-live-0123456789"],
  restart: "unless-stopped",
  networks: [{ name: "site_default", ip: "172.18.0.2" }],
  started: "2026-12-01T05:12:00Z",
  health: "healthy",
};
const YAML = `services:
  web:
    image: nginx:1.27
    ports:
      - "8080:80"
      - "8443:443"
    volumes:
      - ./www:/usr/share/nginx/html:ro
    restart: unless-stopped
  db:
    image: postgres:16
    environment:
      POSTGRES_PASSWORD: \${PG_PASSWORD}
    volumes:
      - site_pg:/var/lib/postgresql/data
  cache:
    image: redis:7
volumes:
  site_pg: {}
`;
const FILES: Record<string, DkComposeFile[]> = {
  site: [
    { path: "/srv/site/compose.yaml", text: YAML },
    { path: "/srv/site/compose.override.yml", text: "services:\n  web:\n    environment:\n      TZ: Asia/Shanghai\n" },
    { path: "/srv/site/secret.yml", err: "没有权限读取: 探针以安装用户的权限运行" },
  ],
  monitor: [{ path: "/opt/monitor/docker-compose.yml", err: "文件不存在 (可能已移动或删除)" }],
};
const LOG =
  ["\x1b[32m2026/12/01 13:12:00\x1b[0m [notice] 1#1: nginx/1.27.3", '172.18.0.1 - - "GET / HTTP/1.1" 200 615', '172.18.0.1 - - "GET /favicon.ico HTTP/1.1" \x1b[33m404\x1b[0m 153'].join("\n") + "\n";
const DK: DkApi = {
  list: async () => LIST,
  action: async () => undefined,
  inspect: async () => INSPECT,
  compose: async (p) => FILES[p] ?? [],
  logs: async (_c, _t, onData) => (onData(new TextEncoder().encode(LOG)), { stop: () => undefined }),
};
const MOCK: DkSource = {
  useHosts: () => [
    { subject: "nas", name: "nas", old: false },
    { subject: "vps-old", name: "vps-old", old: true },
  ],
  useConn: (s) => (s === "nas" ? { status: "live", reason: "", dk: DK } : null),
  open: () => true,
  ticket: async () => undefined,
};

export default function DockerHarness() {
  const narrow = useLayout() === "narrow";
  return (
    <TooltipProvider>
      <DkSourceCtx.Provider value={MOCK}>
        <div className="h-screen w-full bg-background">
          <DockerPage narrow={narrow} />
        </div>
      </DkSourceCtx.Provider>
      <KitToaster />
    </TooltipProvider>
  );
}
