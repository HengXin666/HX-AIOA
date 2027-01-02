// 插件界面局部更新自测 (#2623): node --import tsx src/ui/pview/live.check.tsx (不进应用包)
// happy-dom 里真挂 React: 改一个节点只重画它, 时钟走一秒不重画节点, 重取后折叠/输入/DOM 保住, 切子页不闪骨架
import type { PluginView, ViewNode } from "@hx-aioa/protocol";
import { Window } from "happy-dom";

const win = new Window({ url: "http://localhost/" });
const g = globalThis as unknown as Record<string, unknown>;
const w = win as unknown as Record<string, unknown>;
for (const k of Object.getOwnPropertyNames(win)) if (!(k in g)) g[k] = w[k];
// node 自带同名的也换成 DOM 那份: React 事件与文档要同一套
for (const k of ["window", "document", "navigator", "location", "localStorage", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "InputEvent", "FocusEvent"]) Object.defineProperty(g, k, { value: w[k], configurable: true, writable: true });
g.IS_REACT_ACT_ENVIRONMENT = true;

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Nodes, pvProbe } = await import("./nodes");
const { nowClock } = await import("./ctx");
const { shareView } = await import("../../core/pview-merge");
const { PluginView: Board } = await import("./PluginView");
const { STORAGE_REFRESH } = await import("../../core/constants");
const { pluginViewPath, PATH_AUTH_REFRESH, QUERY_SLOT_CTX } = await import("@hx-aioa/protocol");

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const SEC_MS = 1000;
const LOADING_SEL = '[aria-busy="true"][aria-label="正在读取"]';
const FOLD_TITLE = "折叠段";
const FOLD_BODY = "折叠里的字";
const TYPED = "abc";
const B2 = "乙改";
const C1 = "丙";
const INPUT = "input";
const MOCK = "mock";
const UID = "u1";
const BUSY_SEL = '[aria-busy="true"]';
const PAGE_A = "页 a";

// 每个节点画了几次, 按 key 记
const renders = new Map<string, number>();
pvProbe.node = (x) => void renders.set(x.key ?? x.t, (renders.get(x.key ?? x.t) ?? 0) + 1);
const count = () => [...renders.values()].reduce((a, b) => a + b, 0);

const BASE = Date.parse("2027-01-02T10:00:00Z");
const realNow = Date.now;
let clock = BASE;
Date.now = () => clock;

const text = (key: string, t: string): ViewNode => ({ t: "text", key, text: t }) as ViewNode;
const mk = (b: string, c: string): PluginView =>
  ({
    v: 1,
    nodes: [
      text("a", "甲"),
      text("b", b),
      { t: "section", key: "fold", title: FOLD_TITLE, fold: true, nodes: [text("in", FOLD_BODY)] },
      { t: "section", key: "sec", title: "一段", nodes: [text("c", c)] },
      { t: "kv", key: "time", items: [{ label: "更新", time: { at: BASE - 65 * SEC_MS, fmt: "ago" } }] },
      { t: "form", key: "form", id: "f", fields: [{ name: "q", label: "关键词", type: "text" }], actions: [{ call: "go", label: "搜" }] },
    ],
  }) as PluginView;
// 每次都是新对象, 像网络刚解出来的一样
const fresh = (b: string, c: string): PluginView => JSON.parse(JSON.stringify(mk(b, c))) as PluginView;

const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host as unknown as Element);
const show = async (v: PluginView) => act(async () => root.render(<Nodes nodes={v.nodes} />));

let shown = fresh("乙", C1);
await show(shown);
ok(renders.get("b") === 1 && renders.get("a") === 1, "首次每个节点画一次");

// (a) 只改一个节点: 结构共享后只有它重画, 兄弟不动
renders.clear();
const next = shareView(shown, fresh(B2, C1));
ok(next.nodes[0] === shown.nodes[0] && next.nodes[3] === shown.nodes[3] && next.nodes[1] !== shown.nodes[1], "没变的节点沿用旧引用");
await show(next);
ok(renders.get("b") === 1 && count() === 1, `只有改了的节点重画 (实际 ${JSON.stringify([...renders])})`);
ok(host.textContent?.includes(B2), "改的字画上了");
shown = next;

// 同样的数据再来一份: 一个节点都不重画
renders.clear();
const same = shareView(shown, fresh(B2, C1));
ok(same === shown, "数据没变返回原界面");
await show(same);
ok(count() === 0, "数据没变不重画节点");

// (b) 时钟走一秒: 节点不重画, 只有时刻文字变
ok(host.textContent?.includes("1 分 5 秒前"), "时刻按当前时间画");
renders.clear();
clock += SEC_MS;
await act(async () => nowClock.tick());
ok(count() === 0, "走一秒不重画任何节点");
ok(host.textContent?.includes("1 分 6 秒前"), "时刻文字跟着走");

// (c) 用户展开折叠, 在表单里打字, 然后重取改了别的节点: 折叠, 输入与没变的 DOM 都保住
const trigger = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(FOLD_TITLE));
ok(trigger, "找到折叠段的标题按钮");
await act(async () => trigger!.click());
ok(host.textContent?.includes(FOLD_BODY), "点开折叠段");
const input = host.querySelector(INPUT) as unknown as HTMLInputElement;
ok(input, "找到表单输入框");
const setValue = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!;
await act(async () => {
  setValue.call(input, TYPED);
  input.dispatchEvent(new win.Event(INPUT, { bubbles: true }) as unknown as Event);
});
const secEl = [...host.querySelectorAll("*")].find((e) => e.textContent === C1);
ok(secEl, "找到没变的段里的字");
renders.clear();
const refetched = shareView(shown, fresh(B2, "丙改"));
await show(refetched);
ok(renders.get("c") === 1 && renders.get("sec") === 1 && count() === 2, "重取只重画改了的段与它里面改了的节点");
ok(host.textContent?.includes(FOLD_BODY), "重取后折叠段仍展开");
ok((host.querySelector(INPUT) as unknown as HTMLInputElement) === input && input.value === TYPED, "重取后输入框还是那个, 打的字还在");
const aEl = [...host.querySelectorAll("*")].find((e) => e.textContent === "甲");
ok(aEl && aEl.isConnected, "没变的节点 DOM 还在页上");
shown = refetched;
await act(async () => root.unmount());

// (d) 整页插槽切子页: 没缓存时留着旧页 (淡色, aria-busy), 新页到了再换, 全程不出骨架
const user = { id: UID, name: UID, display: UID, role: "owner" };
const waits = new Map<string, (v: PluginView) => void>();
const pageOf = (p: string): PluginView => ({ v: 1, nodes: [text("t", `页 ${p}`)] }) as PluginView;
localStorage.setItem(STORAGE_REFRESH, MOCK);
g.fetch = async (input: unknown) => {
  const url = new URL(String(input), "http://localhost/");
  if (url.pathname === PATH_AUTH_REFRESH) return Response.json({ access: MOCK, refresh: MOCK, expiresIn: 3600, session: "s", user });
  if (url.pathname === pluginViewPath("p", "v")) {
    const sub = (JSON.parse(url.searchParams.get(QUERY_SLOT_CTX) ?? "{}") as { path?: string }).path ?? "";
    const v = await new Promise<PluginView>((r) => waits.set(sub, r));
    return Response.json(v);
  }
  return Response.json({ error: "没有这个接口" }, { status: 404 });
};
const settle = async () => {
  for (let i = 0; i < 20; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const host2 = document.createElement("div");
document.body.appendChild(host2);
const root2 = createRoot(host2 as unknown as Element);
const page = (sub: string) => <Board plugin="p" view="v" bare opts={{ slot: "app.page", ctx: { path: sub } }} />;
await act(async () => root2.render(page("a")));
await settle();
ok(host2.querySelector(LOADING_SEL), "第一次进页没缓存, 画骨架");
waits.get("a")!(pageOf("a"));
await settle();
ok(host2.textContent?.includes(PAGE_A) && !host2.querySelector(LOADING_SEL), "页 a 到了");

let flashed = false;
const mo = new win.MutationObserver(() => void (flashed ||= !!host2.querySelector(LOADING_SEL)));
mo.observe(host2 as never, { childList: true, subtree: true, attributes: true });
await act(async () => root2.render(page("b")));
await settle();
ok(host2.textContent?.includes(PAGE_A) && host2.querySelector(BUSY_SEL) && !host2.querySelector(LOADING_SEL), "切到子页 b: 先留着页 a 并标忙");
waits.get("b")!(pageOf("b"));
await settle();
ok(host2.textContent?.includes("页 b") && !host2.textContent?.includes(PAGE_A) && !host2.querySelector(BUSY_SEL), "页 b 到了换上, 不再标忙");
ok(!flashed, "切子页全程没出骨架");
mo.disconnect();
await act(async () => root2.unmount());

Date.now = realNow;
await win.happyDOM.close();
console.log(`live.check: ${n} 项通过`);
