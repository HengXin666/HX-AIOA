import { bellModel } from "../../core/bell-model";
import { MOCK_BELL } from "../../core/bell-mock";
import { BellView } from "./Bell";
import { setBellTab, useBellTab } from "./use-bell";

// ?mock=bell&bell=collab|data: 顶栏右上的铃铛弹层 (#270), 假数据照需求例子 (Git, CI, 主机告警, @我, 审批)
const MODEL = bellModel(MOCK_BELL);

export default function BellHarness() {
  const tab = useBellTab();
  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <h1 className="flex-1 text-sm font-medium">消息</h1>
        <BellView model={MODEL} tab={tab} onTab={setBellTab} />
      </header>
    </div>
  );
}
