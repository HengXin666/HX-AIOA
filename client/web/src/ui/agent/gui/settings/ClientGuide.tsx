import { Markdown } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@hx/ui/ui/sheet";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { BookOpen } from "lucide-react";
import { useState } from "react";

// 接入说明 (#182) 打进包里, 打开时才加载; 文内的相对链接换成仓库里的地址
const DOC_BASE = "https://github.com/HengXin666/HX-AIOA/blob/main/docs/design/";
const REL_LINK = /\]\((?!https?:|#)([^)\s]+)\)/g;
const loadDoc = () => import("../../../../../../../docs/design/agent-clients.md?raw").then((m) => m.default.replace(REL_LINK, (_, rel: string) => `](${new URL(rel, DOC_BASE).href})`));

/** Agent 实例区块右上的 "接入说明": 侧边抽屉里看 docs/design/agent-clients.md */
export function ClientGuide() {
  const [doc, setDoc] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const open = (v: boolean) => v && doc === null && void loadDoc().then(setDoc, (e: Error) => setErr(e.message));
  return (
    <Sheet onOpenChange={open}>
      <SheetTrigger asChild>
        <Button size="sm" variant="ghost">
          <BookOpen />
          接入说明
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-[44rem] overflow-y-auto sm:max-w-[44rem]">
        <SheetHeader>
          <SheetTitle>Agent 客户端接入说明</SheetTitle>
          <SheetDescription>t3code 的驱动与我们的 ACP 探针怎么对应, 怎么新增一个客户端</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6 text-sm">
          {err ? <p className="text-destructive">读不到说明: {err}</p> : doc === null ? <Skeleton className="h-64" /> : <Markdown>{doc.replace(/^# .*\n/, "")}</Markdown>}
        </div>
      </SheetContent>
    </Sheet>
  );
}
