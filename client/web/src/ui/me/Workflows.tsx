import { Button } from "@hx/ui/ui/button";
import { ChevronLeft } from "lucide-react";
import { nav } from "../../app/router";
import { FlowEditor } from "../workflow/FlowEditor";
import { FlowList } from "../workflow/FlowList";

// 设置 → 工作流 (#819): #/me/workflows 我建的全部, #/me/workflows/<id> 编排器 (群资料里点一条也进这里)
export default function Workflows({ arg }: { owner: boolean; arg?: string }) {
  if (!arg) return <FlowList />;
  return (
    <div className="flex flex-col gap-2">
      <Button size="xs" variant="ghost" className="self-start text-muted-foreground" onClick={() => nav("me", "workflows")}>
        <ChevronLeft />
        全部工作流
      </Button>
      <FlowEditor id={arg} />
    </div>
  );
}
