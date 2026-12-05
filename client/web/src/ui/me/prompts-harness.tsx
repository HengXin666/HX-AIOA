import { PageHeader } from "../kit/Panes";
import { mockApi } from "../dev/harness";
import Prompts from "./Prompts";
import { promptsRoute } from "./prompts-mock";

// 只在 vite dev 且地址带 ?prmock 时由 main.tsx 加载: 不登录, 用仓库里的默认正文看提示词页 (#313), 截图自检用, 生产包里剔除
mockApi({ id: "u1", name: "hx", display: "HX", role: "owner", status: "active", created: 0 }, promptsRoute);

export default function PromptsHarness() {
  return (
    <div className="flex h-screen flex-col bg-background">
      <PageHeader title="提示词" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl p-3 pb-6">
          <Prompts />
        </div>
      </div>
    </div>
  );
}
