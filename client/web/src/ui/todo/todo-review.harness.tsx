import { TODO_BOARD_VIEW, TODO_PLUGIN, type PluginView } from "@hx-aioa/protocol";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import FX from "../../../../../protocol/fixtures/plugin-view/todo-review.json";
import { mockApi, mockSignIn } from "../dev/harness";
import { KitToaster } from "../kit";
import { PluginView as View } from "../pview/PluginView";

// ?mock=todo-review: 评审件 (#2025) 的截图入口, 画服务端单测出的样例 protocol/fixtures/plugin-view/todo-review.json,
// 安卓 desktopTest (TodoReviewShot.kt) 画同一份; &view=queue (待我评审, 默认) | banner (别的看法顶部横幅) | pending | rejected | draft (详情) | focus (总览重点卡)
// 1:1 同视口验收: 两端都按手机 412x915 截, 动作只回一句提示
const VIEWS = FX as unknown as Record<string, PluginView>;

export default function TodoReviewHarness() {
  const view = new URLSearchParams(location.search).get("view") ?? "queue";
  const fx = VIEWS[view] ?? VIEWS.queue!;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    mockApi({ id: "u1", name: "hx", display: "Heng_Xin", role: "owner", status: "active", created: 1 }, async (path, init) => {
      if (path.includes("/plugin-view/")) return init?.method === "POST" ? { toast: "已记下" } : fx;
      return { ok: true };
    });
    void mockSignIn().then(() => setReady(true));
  }, [fx]);
  return (
    <TooltipProvider>
      {ready && (
        <div className="mx-auto min-h-screen max-w-[412px] px-4 py-2">
          <View plugin={TODO_PLUGIN} view={TODO_BOARD_VIEW} bare opts={{ initial: fx }} />
        </div>
      )}
      <KitToaster />
    </TooltipProvider>
  );
}
