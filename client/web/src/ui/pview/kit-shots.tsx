import type { PluginView, ViewNode } from "@hx-aioa/protocol";
import raw from "../../../../../docs/api/plugin-ui/gallery.json?raw";
import { ActCtx, NowCtx } from "./ctx";
import { Nodes } from "./nodes";

// 只在 vite dev 且地址带 ?kitshots=<件名> 时由 main.tsx 加载 (#219): 组件库里那一个件的样例单独画在 400 宽的白底上,
// 给 tools/kit-shots.ts 用无头 Chromium 截图; 数据来自 pnpm run gen:kit-gallery, 与安卓截图同一份
const data = JSON.parse(raw) as { now: number; view: PluginView };
const name = new URLSearchParams(location.search).get("kitshots") ?? "";
const kit = data.view.nodes[0]?.t === "tabs" ? data.view.nodes[0].items[0]?.nodes ?? [] : [];
const pick = kit.find((n): n is Extract<ViewNode, { t: "section" }> => n.t === "section" && n.title === name);

export default function KitShots() {
  if (!pick) return <p className="p-4 text-sm text-destructive">组件库里没有 {name}</p>;
  return (
    <ActCtx.Provider value={async () => true}>
      <NowCtx.Provider value={data.now}>
        <div className="@container flex w-[400px] min-w-0 flex-col gap-3 bg-background p-4">
          {/* 每段最后是 用在 / 别这样 / 节点 的说明格子, 截图只要样例 */}
          <Nodes nodes={pick.nodes.slice(0, -1)} />
        </div>
      </NowCtx.Provider>
    </ActCtx.Provider>
  );
}
