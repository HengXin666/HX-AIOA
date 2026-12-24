import { DispatchFailsBlock } from "../cloudagent/DispatchFails";
import { FAILS_MOCK } from "../cloudagent/fails-mock";
import { mockApi } from "../dev/harness";
import { MOCK_USERS } from "../../core/projects-mock";

// ?mock=dispatchfails: 不登录看总览的 派活没接成 一块 (#1294 截图自检), 假数据见 fails-mock.ts, 生产包里剔除
mockApi(MOCK_USERS[0]!, (path) => (path.endsWith("/dispatch/fails") ? FAILS_MOCK : undefined));

export default function DispatchFailsHarness() {
  return (
    <div className="min-h-screen bg-sem-background p-6">
      <div className="mx-auto max-w-3xl">
        <DispatchFailsBlock />
      </div>
    </div>
  );
}
