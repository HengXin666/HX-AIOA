import { bellModel } from "../../core/bell-model";
import { MOCK_BELL } from "../../core/bell-mock";
import { stripRows } from "../../core/data-strip";
import { mockStripInput } from "../../core/data-strip-mock";
import { BellView } from "./Bell";
import { setBellTab, useBellTab } from "./use-bell";

// ?mock=bell&bell=collab|data: 顶栏右上的铃铛弹层 (#270), 假数据照需求例子 (Git, CI, 主机告警, @我, 审批); &quiet 是一条告警都没有时的数据道 (#426)
const QUIET = new URLSearchParams(location.search).has("quiet");
const MODEL = bellModel(QUIET ? { ...MOCK_BELL, items: [] } : MOCK_BELL);
const STRIP = stripRows(mockStripInput(QUIET));

export default function BellHarness() {
  const tab = useBellTab();
  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <h1 className="flex-1 text-sm font-medium">消息</h1>
        <BellView model={MODEL} strip={STRIP} tab={tab} onTab={setBellTab} />
      </header>
    </div>
  );
}
