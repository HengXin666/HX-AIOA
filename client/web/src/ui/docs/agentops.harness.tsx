import { OPS } from "@hx-aioa/protocol";
import { useLoc } from "../../app/router";
import { KitBlock } from "../kit";
import AgentOps, { OpOpen } from "./AgentOps";

// ?mock=agentops: Agent 能力文档页 (#1042), 不要服务端 (内容全是协议登记表); 地址带 #/docs/agent/<分组> 直接看某组;
// &open=<op id,...> 只画这几个 op 展开后的详情 (无头截图点不开行)
export default function AgentOpsHarness() {
  const loc = useLoc();
  const open = new URLSearchParams(location.search).get("open");
  if (open)
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6">
        {OPS.filter((o) => open.split(",").includes(o.id)).map((o) => (
          <KitBlock key={o.id} title={o.title}>
            <OpOpen op={o} />
          </KitBlock>
        ))}
      </div>
    );
  return (
    <div className="h-screen bg-background">
      <AgentOps seg={loc.area === "docs" ? loc.path[1] : undefined} />
    </div>
  );
}
