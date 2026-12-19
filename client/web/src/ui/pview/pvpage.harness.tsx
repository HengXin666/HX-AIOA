import { Puzzle } from "lucide-react";
import { mockApi } from "../dev/harness";
import { KitPage } from "../kit";
import AGENTS_FX from "../../../../../protocol/fixtures/plugin-view/agents.json";
import { PluginView } from "./PluginView";

// ?mock=pvpage: 插件页 (app.page 插槽, #/plugins/_page/<挂载>) 同款外框里看任意插件界面; &pvsrc=<地址> 取界面 JSON (插件单测里 JSON.stringify(view) 存成文件), 没给用 1.3 Agent 样例
const params = new URLSearchParams(location.search);
const SRC = params.get("pvsrc");
const TITLE = params.get("title") ?? "插件页";
const SUB = params.get("sub") ?? undefined;
const real = window.fetch.bind(window);

mockApi({ id: "u1", name: "hx", display: "HX" } as never, async (path, init) => {
  if (!path.includes("/plugin-view/")) return undefined;
  if (init?.method === "POST") return {};
  return SRC ? real(SRC) : AGENTS_FX.view;
});

export default function PluginPageHarness() {
  return (
    <div className="h-dvh bg-background">
      <KitPage title={TITLE} sub={SUB} icon={<Puzzle />} back={() => undefined}>
        <PluginView plugin="hengxin666.demo" view="page" bare opts={{ slot: "app.page" }} />
      </KitPage>
    </div>
  );
}
