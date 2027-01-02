import { FRONTEND_SLOTS, frontendSrc, PLUGIN_FRONTENDS_POINT, type FrontendDecl, type FrontendSlot } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Puzzle, RefreshCw } from "lucide-react";
import { useMemo } from "react";
import { link } from "../../core/link";
import { PLUGIN_WEB, type FrameIo } from "../../core/plugin-frontend";
import { KitNotice, KitPage, KitQuiet } from "../kit";
import { kitToast } from "../kit/feedback";
import { FrameHost } from "./FrameHost";

// ?mock=frame&plugin=<插件 id> (#2624): 不登录看插件自带前端。宿主外框 + 真 iframe (dev 下 /plugin-web/* 读 dist, 先跑一次 pnpm -C client/web build),
// 桥换成假的: call 按样例回, act 按样例或回 {}; 样例是 protocol/fixtures/plugin-frontend/<插件 id>/*.json, 每个文件一张表
// { "GET /api/v1/x/list?type=3": <回包>, "GET /api/v1/x/list": <不看查询串时的回包>, "POST /api/v1/x/mark": <回包>, "act <界面 id> <动作>": <ViewReply> }
// 查询串按键排序; 读不到的 GET 回 404, 写操作回 {}; 回包写成 { "$echo": true, ...其余 } 时把请求体并进去 (进度类写操作回的值跟着点的那一下走)。&frontend=<id> 选一个前端, &delay=<毫秒> 每次请求延迟, &theme=light 看浅色
const params = new URLSearchParams(location.search);
const PLUGIN = params.get("plugin") ?? "";
const WANT = params.get("frontend");
const DELAY = Number(params.get("delay") ?? 0);
const MANIFESTS = import.meta.glob<{ id: string; version: string; contributes?: Record<string, unknown[]> }>("../../../../../plugins/*/plugin.json", { eager: true, import: "default" });
const FIXTURES = import.meta.glob<Record<string, unknown>>("../../../../../protocol/fixtures/plugin-frontend/*/*.json", { eager: true, import: "default" });

const manifest = Object.values(MANIFESTS).find((m) => m.id === PLUGIN);
const decls = (manifest?.contributes?.[PLUGIN_FRONTENDS_POINT] ?? []) as FrontendDecl[];
const decl = decls.find((d) => !WANT || d.id === WANT) ?? null;
const table: Record<string, unknown> = Object.assign({}, ...Object.entries(FIXTURES).filter(([p]) => p.includes(`/plugin-frontend/${PLUGIN}/`)).map(([, t]) => t));
const sortedQuery = (q?: Record<string, string>) => (q && Object.keys(q).length ? `?${new URLSearchParams(Object.entries(q).sort(([a], [b]) => a.localeCompare(b)))}` : "");
const wait = () => new Promise((r) => setTimeout(r, DELAY));
const CAPS = ["ui.webview"];
const echo = (v: unknown, body: unknown) => {
  if (!v || typeof v !== "object" || !("$echo" in v)) return v;
  const { $echo: _, ...rest } = v as Record<string, unknown>;
  return { ...(body && typeof body === "object" ? body : {}), ...rest };
};

const fakeIo: FrameIo = {
  async call(m) {
    await wait();
    const exact = `${m.method} ${m.path}${sortedQuery(m.query)}`;
    const loose = `${m.method} ${m.path}`;
    console.info("[frame call]", exact, m.body ?? "");
    if (exact in table) return echo(table[exact], m.body);
    if (loose in table) return echo(table[loose], m.body);
    if (m.method === "GET") throw new Error(`样例里没有 ${exact}`);
    return {};
  },
  async act(m) {
    await wait();
    console.info("[frame act]", m.view, m.action, m.args ?? "");
    return table[`act ${m.view} ${m.action}`] ?? {};
  },
  nav: (href) => kitToast.info(`跳转 ${href}`),
  toast: (kind, text) => void (kind === "ok" ? kitToast.success(text) : kind === "error" ? kitToast.error(text) : kitToast.info(text)),
};

export default function FrameHarness() {
  const web = PLUGIN_WEB[PLUGIN];
  const slot: FrontendSlot = decl && (FRONTEND_SLOTS as readonly string[]).includes(decl.slot) ? decl.slot : "space.page";
  const src = useMemo(() => (decl && web ? frontendSrc(PLUGIN, web.version, decl.entry) : ""), [web]);
  const body = !decl ? (
    <KitQuiet>{PLUGIN ? `${PLUGIN} 的清单没有 contributes.frontends` : "地址加 &plugin=<插件 id>"}</KitQuiet>
  ) : !web ? (
    <KitNotice tone="warning" title="这次构建没带它的前端包">清单要有权限 ui.webview 且 entry 文件在; 改了清单要重启 vite</KitNotice>
  ) : (
    <FrameHost plugin={PLUGIN} frontend={decl.id} title={decl.title} slot={slot} src={src} io={fakeIo} caps={CAPS} allow={web.allow} />
  );
  return (
    <div className="h-dvh bg-background">
      <KitPage
        title={decl?.title ?? "插件自带前端"}
        sub={PLUGIN}
        icon={<Puzzle />}
        fill
        actions={
          <Button size="sm" variant="ghost" onClick={() => link.frames.emit({ t: "pdata_sync", plugin: PLUGIN } as never)}>
            <RefreshCw />
            模拟数据变化
          </Button>
        }
      >
        {body}
      </KitPage>
    </div>
  );
}
