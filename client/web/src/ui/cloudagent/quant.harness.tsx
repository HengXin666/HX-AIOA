import { DispatchFailsBlock } from "./DispatchFails";
import { DispatchStatsDialog } from "./DispatchStats";
import { HandoffReportDialog } from "./HandoffReport";
import { ReceiptStatsDialog } from "./ReceiptStats";
import { CfTimelinePanel } from "../resources/CfTimeline";
import { mockApi } from "../dev/harness";
import { MOCK_USERS } from "../../core/projects-mock";

// ?mock=quant&view=stats|receipts|fails|cf|handoff: 量化口径 (#1736 重做) 的截图入口, 不登录看四处结论行; 接口数据由截图脚本在页面加载前放进 window.__QUANT__
// (线上取的 JSON 原样, 或服务端同一纯函数算出的), 没放的接口回 404; 生产包里剔除
type QuantData = Partial<Record<"stats" | "receipts" | "fails" | "cf" | "handoff", unknown>>;
const data = (): QuantData => (window as unknown as { __QUANT__?: QuantData }).__QUANT__ ?? {};
const ROUTES: [string, keyof QuantData][] = [["/dispatch/stats", "stats"], ["/receipts/stats", "receipts"], ["/dispatch/fails", "fails"], ["/cf/usage", "cf"], ["/dispatch/handoff-quant", "handoff"]];
mockApi(MOCK_USERS[0]!, (path) => ROUTES.flatMap(([end, k]) => (path.endsWith(end) ? [data()[k]] : []))[0]);

export default function QuantHarness() {
  const view = new URLSearchParams(location.search).get("view") ?? "stats";
  const none = () => undefined;
  return (
    <div className="min-h-screen bg-sem-background p-6">
      <div className="mx-auto max-w-5xl">
        {view === "stats" && <DispatchStatsDialog open onClose={none} />}
        {view === "receipts" && <ReceiptStatsDialog open onClose={none} />}
        {view === "fails" && <DispatchFailsBlock />}
        {view === "cf" && <CfTimelinePanel />}
        {view === "handoff" && <HandoffReportDialog open onClose={none} />}
      </div>
    </div>
  );
}
