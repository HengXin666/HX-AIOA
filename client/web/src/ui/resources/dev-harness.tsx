import { Toaster } from "@hx/ui/ui/sonner";
import { STORAGE_REFRESH } from "../../core/constants";
import { HxoaSection } from "./Hxoa";

// 只在 vite dev 且地址带 ?hxmock 时由 main.tsx 加载: 不登录, 用假数据看 hxoa 分组 (关联 home 库, 自动配对的连接), 截图自检用, 生产包里剔除
const NOW = Date.now();
const tok = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ id, label, online: false, ops: 0, ...extra });
const STATE = {
  server: "hxoad/2.9.0",
  publicUrl: "https://fs.example.com",
  tunnel: { mode: "token", state: "running" },
  workspaces: [
    { id: "a1", name: "HX-AIOA", path: "~/code/HX-AIOA", workers: true, exec: true, git: true, branch: "main", home: "h1", online: 1, tokens: [tok("t1", "hark", { online: true, ops: 42, home: "t9", worker: { exists: true, branch: "hxoa/hark-t1", ahead: "2", dirty: ["a.ts"] } }), tok("t2", "codex", { ops: 3, home: "t8" })] },
    { id: "h1", name: "home", path: "~/code/home", workers: false, exec: false, git: true, branch: "main", online: 1, tokens: [tok("t9", "hark", { online: true, ops: 7, auto: true }), tok("t8", "codex", { auto: true })] },
    { id: "b2", name: "hxoa", path: "~/code/hxoa", workers: false, exec: true, git: true, branch: "main", online: 0, tokens: [] },
  ],
};

function route(path: string, method: string): unknown {
  if (path.endsWith("/auth/refresh")) return { access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: { id: "u1", name: "hx", display: "HX" } };
  if (path.endsWith("/state")) return STATE;
  if (path.endsWith("/browse")) return { path: "/home/loli/code", parent: "/home/loli", dirs: ["HX-AIOA", "hxoa", "home"], git: false };
  if (path.endsWith("/prompt")) return { prompt: "hxoa --base https://fs.example.com --login hx_xxxx (示例)" };
  if (path.endsWith("/home")) {
    // 和真接口一样: 加一个 home 工作区并关联上, 刷新后能看到结果
    STATE.workspaces.push({ id: "h2", name: "hxoa-home", path: "~/code/hxoa-home", workers: false, exec: true, git: false, branch: "", online: 0, tokens: [] } as never);
    const w = STATE.workspaces.find((x) => path.includes(`/workspaces/${x.id}/`));
    if (w) (w as { home?: string }).home = "h2";
    return { id: "h2", path: "/home/loli/code/hxoa-home" };
  }
  if (method === "PATCH") return { ok: true };
  return { conns: [{ id: "c1", name: "VPS", base: "https://fs.example.com", at: NOW, kind: "admin", hello: { server: "hxoad/2.9.0", admin: "aioa", publicUrl: "https://fs.example.com" } }, { id: "c2", name: "旧机器", base: "https://old.example.com", at: NOW, kind: "admin", error: "连不上 hxoa: timeout" }] };
}

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/")) return real(input, init);
  return Response.json(route(new URL(url, location.href).pathname, init?.method ?? "GET"));
};
localStorage.setItem(STORAGE_REFRESH, "mock");

export default function HxoaHarness() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-3 pb-6">
      <HxoaSection page />
      <Toaster />
    </div>
  );
}
