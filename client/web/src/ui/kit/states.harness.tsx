import { Button } from "@hx/ui/ui/button";
import { Inbox, Plus } from "lucide-react";
import { KitBlock, KitError, KitLoading, KitQuiet } from ".";

// ?mock=states: 三态 (#537) 在区块里的样子: 加载骨架, 出错带重试, 空态带一个动作; 列表里的骨架带分隔线
export default function StatesHarness() {
  return (
    <div className="mx-auto grid max-w-5xl grid-cols-2 gap-4 p-6">
      <KitBlock title="加载 KitLoading">
        <KitLoading />
      </KitBlock>
      <KitBlock title="出错 KitError">
        <KitError title="读不到令牌" reason="HTTP 502: 服务端暂时不可用" onRetry={() => undefined} />
      </KitBlock>
      <KitBlock title="空 KitQuiet">
        <KitQuiet
          icon={<Inbox />}
          hint="在群聊输入框左边的 + 里接入本地 Agent 或云 Agent, 令牌会列在这里。"
          action={
            <Button size="sm" variant="outline">
              <Plus />
              接入
            </Button>
          }
        >
          还没有令牌
        </KitQuiet>
      </KitBlock>
      <KitBlock title="列表加载 KitLoading divided">
        <KitLoading divided rows={4} />
      </KitBlock>
    </div>
  );
}
