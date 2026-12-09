import { Markdown } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { BookOpen } from "lucide-react";
import { useState } from "react";
import { KitError, KitLoading, KitOverlay } from "../../../kit";

// 接入说明 (#182) 打进包里, 打开时才加载; 文内的相对链接换成仓库里的地址
const DOC_BASE = "https://github.com/HengXin666/HX-AIOA/blob/main/docs/design/";
const REL_LINK = /\]\((?!https?:|#)([^)\s]+)\)/g;
const loadDoc = () => import("../../../../../../../docs/design/agent-clients.md?raw").then((m) => m.default.replace(REL_LINK, (_, rel: string) => `](${new URL(rel, DOC_BASE).href})`));

/** Agent 实例区块右上的 "接入说明": 侧边抽屉里看 docs/design/agent-clients.md */
export function ClientGuide() {
  const [doc, setDoc] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [shown, setShown] = useState(false);
  const open = () => {
    setShown(true);
    if (doc === null) void loadDoc().then(setDoc, (e: Error) => setErr(e.message));
  };
  return (
    <>
      <Button size="sm" variant="ghost" onClick={open}>
        <BookOpen />
        接入说明
      </Button>
      <KitOverlay open={shown} onClose={() => setShown(false)} kind="drawer" size="lg" title="Agent 客户端接入说明" description="t3code 的驱动与我们的 ACP 探针怎么对应, 怎么新增一个客户端" bodyClass="pb-6 text-sm">
        {err ? <KitError title="读不到说明" reason={err} /> : doc === null ? <KitLoading rows={6} /> : <Markdown>{doc.replace(/^# .*\n/, "")}</Markdown>}
      </KitOverlay>
    </>
  );
}
