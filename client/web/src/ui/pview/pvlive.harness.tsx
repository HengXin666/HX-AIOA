import { Puzzle } from "lucide-react";
import type { PluginView as View, ViewNode } from "@hx-aioa/protocol";
import { mockApi } from "../dev/harness";
import { KitPage } from "../kit";
import BGM_FX from "../../../../../protocol/fixtures/plugin-view/bgm-live.json";
import CR_FX from "../../../../../protocol/fixtures/plugin-view/codereview.json";
import { PluginView } from "./PluginView";

// ?mock=pvlive&src=bgm|cr (#2623): 真插件界面每 3 秒重取一次, 每次只改一个看得见的数, 看局部更新是否只重画变了的节点; cr 加 &view=detail 看 PR 详情; window.__pvTick 是已回的 GET 数
const params = new URLSearchParams(location.search);
const SRC = params.get("src") === "cr" ? "cr" : "bgm";
const DETAIL = params.get("view") === "detail";
const EVERY_SEC = 3;
const TITLES = { bgm: "番剧记录", cr: "代码评审" } as const;

type Tick = { __pvTick: number };
const win = window as unknown as Tick;
win.__pvTick = 0;

type Poster = Extract<ViewNode, { t: "posters" }>["items"][number];
type Row = Extract<ViewNode, { t: "list" }>["rows"][number];

/** 摊平 section / group / tabs 的子节点, 按出现顺序。 */
const flat = (ns: readonly ViewNode[]): ViewNode[] =>
  ns.flatMap((n) => (n.t === "section" || n.t === "group" ? [n, ...flat(n.nodes)] : n.t === "tabs" ? [n, ...flat(n.items.flatMap((p) => p.nodes))] : [n]));

const cycle = (from: number, to: number, tick: number) => from + (tick % (to - from + 1));

// bgm: 在看 "继续观看" 第一张海报看到第几话 +1 (进度条与次行同一个数)
function bumpBgm(v: View, tick: number): void {
  const first = flat(v.nodes).find((n): n is Extract<ViewNode, { t: "posters" }> => n.t === "posters")?.items[0] as Poster | undefined;
  if (!first?.progress) return;
  const i = cycle(first.progress.i, first.progress.n ?? first.progress.i, tick);
  first.progress = { ...first.progress, i };
  first.sub = `看到第 ${i} 话`;
}

// cr 首页: 第一个 PR 行的 "已审 n/m 轮" 轮数变; 详情: 顶上统计里 "待改" 的数变
function bumpCr(v: View, tick: number): void {
  const nodes = flat(v.nodes);
  if (DETAIL) {
    const stats = nodes.find((n): n is Extract<ViewNode, { t: "stats" }> => n.t === "stats");
    const todo = stats?.items.find((s) => s.label === "待改");
    if (todo) todo.value = String(cycle(Number(todo.value), Number(todo.value) + 3, tick));
    return;
  }
  const rows = nodes.flatMap((n): Row[] => (n.t === "tree" ? n.nodes.flatMap((g) => g.rows ?? []) : []));
  const fact = rows[0]?.facts?.find((f) => f.label === "已审");
  const m = fact?.value && /^(\d+)\/(\d+)/.exec(String(fact.value));
  if (fact && m) fact.value = `${cycle(Number(m[1]), Number(m[2]), tick)}/${m[2]} 轮`;
}

const base = (SRC === "bgm" ? BGM_FX.view : DETAIL ? CR_FX.detail : CR_FX.view) as unknown as View;

/** 每次 GET 深拷一份样例, 加上定时刷新, 只改一个数; 其余内容与样例一模一样, 结构合并才能认出同一节点。 */
function served(): View {
  const v = structuredClone(base);
  v.refresh = { ...v.refresh, everySec: EVERY_SEC };
  (SRC === "bgm" ? bumpBgm : bumpCr)(v, win.__pvTick);
  win.__pvTick += 1;
  return v;
}

mockApi({ id: "u1", name: "hx", display: "HX" } as never, async (path, init) => {
  if (!path.includes("/plugin-view/")) return undefined;
  if (init?.method === "POST") return {};
  return served();
});

export default function PluginLiveHarness() {
  return (
    <div className="h-dvh bg-background">
      <KitPage title={TITLES[SRC]} sub={`每 ${EVERY_SEC} 秒重取, 只改一个数`} icon={<Puzzle />} back={() => undefined}>
        <PluginView plugin="hengxin666.demo" view="page" bare opts={{ slot: "app.page" }} />
      </KitPage>
    </div>
  );
}
