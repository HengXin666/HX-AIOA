import { PATH_PLUGIN_IMPORTS, PATH_PLUGIN_SOURCES, type MarketSource, type PluginImportInput } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_NOW, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import { Sources } from "./Sources";

// ?mock=sources: 市场源与导入单个插件 (#118 验收截图), 管理员视角; &open=menu 开加号弹层并展开 "添加什么", &open=paste 切到粘贴并填好;
// #925 第三片: &empty=1 只有官方源且没导入, &err=1 有个源拉取失败, &fail=1 整个列表取不到
const MIN = 60_000;
const SOURCES: MarketSource[] = [
  { id: "official", name: "官方", url: "", link: "https://raw.githubusercontent.com/HengXin666/HX-AIOA/main/plugins", official: true, added: 0, at: MOCK_NOW - 12 * MIN, count: 18 },
  { id: "hengxin666-aioa-private-plugins", name: "HengXin666/aioa-private-plugins", url: "", link: "https://github.com/HengXin666/aioa-private-plugins", private: true, added: 1, at: MOCK_NOW - 12 * MIN, count: 4, trust: { by: "u_me", at: MOCK_NOW - 3 * 86_400_000 } },
  { id: "loli-aioa-market", name: "loli/aioa-market", url: "", link: "https://github.com/loli/aioa-market", added: 2, at: MOCK_NOW - 40 * MIN, count: 6, skipped: ["hengxin666.notes: 官方命名空间"] },
  {
    id: "local",
    name: "本地导入",
    url: "",
    link: "",
    local: true,
    added: 0,
    at: MOCK_NOW - 5 * MIN,
    count: 2,
    imports: [
      { id: "xiaoming.standup", name: "站会助手", version: "1.2.0", at: MOCK_NOW - 2 * 86_400_000, by: "u_me", link: "https://github.com/xiaoming/aioa-standup/tree/main/xiaoming.standup" },
      { id: "xiaohong.weekly", name: "周报整理", version: "0.3.1", at: MOCK_NOW - 5 * MIN, by: "u_me" },
    ],
  },
];
const MANIFEST = `{
  "id": "xiaohong.weekly",
  "name": "周报整理",
  "summary": "每周五把群里的进展整理成周报",
  "version": "0.4.0",
  "readme": "README.md",
  "prompt": "prompt.md",
  "group": { "title": "周报" },
  "api": "2",
  "engines": { "aioa": "^2" }
}`;

const q = new URLSearchParams(location.search);
const listed = (): MarketSource[] => {
  if (q.has("empty")) return [SOURCES[0]!, { ...SOURCES[3]!, count: 0, imports: [] }];
  if (q.has("err")) return SOURCES.map((s) => (s.id === "loli-aioa-market" ? { ...s, error: "404 index.json 不存在", count: 0 } : s));
  return SOURCES;
};

mockApi(MOCK_USERS[0]!, (path, init) => {
  if (path === PATH_PLUGIN_SOURCES) return q.has("fail") ? Response.json({ error: "市场源列表取不到: 服务端 502" }, { status: 502 }) : { sources: listed() };
  if (path === PATH_PLUGIN_IMPORTS) {
    const b = JSON.parse(String(init?.body ?? "{}")) as PluginImportInput;
    return { plugin: { id: "xiaohong.weekly", name: "周报整理", version: "0.4.0", at: MOCK_NOW, by: "u_me", ...(b.link ? { link: b.link } : {}) }, previous: "0.3.1" };
  }
  return undefined;
});

const STEP_MS = 450;
const pointer = (el: Element | null | undefined) => el?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
const click = (el: Element | null | undefined) => (el as HTMLElement | null | undefined)?.click();
const byText = (sel: string, text: string) => [...document.querySelectorAll(sel)].find((e) => e.textContent?.includes(text));
const fill = (el: Element | undefined, text: string) => {
  if (!(el instanceof HTMLTextAreaElement)) return;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const menu = () => pointer(document.querySelector("[role=dialog] [data-menu-row=添加什么]"));
const STEPS: Record<string, (() => void)[]> = {
  menu: [() => click(document.querySelector("[aria-label=添加市场源或导入插件]")), menu],
  paste: [
    () => click(document.querySelector("[aria-label=导入插件]")),
    menu,
    () => click(byText("[role=menuitemradio]", "导入插件 (粘贴)")),
    () => fill(document.querySelectorAll("[role=dialog] textarea")[0], MANIFEST),
    () => fill(document.querySelectorAll("[role=dialog] textarea")[1], "你是周报整理 Agent。每周五 17:00 读本周群消息, 按 项目 / 进展 / 风险 三段写周报, 发到群里。"),
  ],
};

export default function SourcesHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  useEffect(() => {
    if (!ready) return;
    const steps = STEPS[new URLSearchParams(location.search).get("open") ?? ""] ?? [];
    const timers = steps.map((s, i) => setTimeout(s, (i + 2) * STEP_MS));
    return () => timers.forEach(clearTimeout);
  }, [ready]);
  return <div className="min-h-screen w-full bg-background">{ready && <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-6"><Sources onBack={() => undefined} /></div>}</div>;
}
