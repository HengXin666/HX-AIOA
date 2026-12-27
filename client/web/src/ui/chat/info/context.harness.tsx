import type { ContextView } from "@hx-aioa/protocol";
import { PATH_CHATS } from "@hx-aioa/protocol";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import { chats } from "../../../core/chats";
import { MOCK_ME, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import InfoPage from "./InfoPage";

// ?mock=context&scene=files|page (#2127): 群文件顶部置顶 "共享上下文/" 与它的子页; 数据照线上群 100008 第 2 版 (一个 Agent 已重载, 一个落后待重载)
const CH = "100008";
const MIN = 60_000;
const now = Date.now();
const scene = new URLSearchParams(location.search).get("scene") === "page" ? "context" : "files";
const TEXT = "## 能做\n\n- 读仓库与群上下文, 在自己的 worker 分支改代码\n- 合入前跑 typecheck, 单测, check:kit, check-aop\n\n## 不能做\n\n- 不推共享分支, 不替换 VPS 上在跑的 BotArk 实例\n- 不在 VPS 上构建, 构建只在自己的容器里\n\n## 交付标准 (锁定)\n\n- PR 正文写 Closes #N, 附 SVG 流程图\n- 合入后跑服务端部署, 核 version.json\n";
const by = { id: MOCK_ME, name: "恒心" };
const VIEW: ContextView = {
  room: CH,
  rev: 2,
  sha: "12846e65",
  text: TEXT,
  sections: [
    { key: "能做", title: "能做", level: "room", rev: 2, locked: false, blocked: [] },
    { key: "不能做", title: "不能做", level: "room", rev: 2, locked: false, blocked: [] },
    { key: "交付标准", title: "交付标准 (锁定)", level: "room", rev: 2, locked: true, blocked: [] },
  ],
  layers: [{ level: "room", rev: 2, text: TEXT, editable: true }],
  history: [
    { scope: `room:${CH}`, level: "room", rev: 2, file: "f2", sha: "b1", by, reason: "补明构建在自己容器", added: 1, removed: 1, at: now - 4 * MIN },
    { scope: `room:${CH}`, level: "room", rev: 1, file: "f1", sha: "a1", by, reason: "首版: 需求开发总群的约束规章", added: 9, removed: 0, at: now - 6 * MIN },
  ],
  last: { scope: `room:${CH}`, level: "room", rev: 2, by, reason: "补明构建在自己容器", at: now - 4 * MIN, lines: { added: ["- 不在 VPS 上构建, 构建只在自己的容器里"], removed: ["- 不在 VPS 上构建"] } },
  impact: { agents: 2, acked: 1, behind: 1 },
  acks: [
    { who: "ctx:ctx_c9cce156ec84fc97", name: "架构开发-经验沉淀落地", rev: 2, sha: "12846e65", mode: "delta", at: now - 3 * MIN, current: true },
    { who: "ctx:ctx_b", name: "需求开发-前端", rev: 1, sha: "8f477ab7", mode: "full", at: now - 5 * MIN, current: false },
  ],
} as unknown as ContextView;

mockApi(MOCK_USERS[0]!, (path) => {
  if (path === PATH_CHATS) return { chats: [{ channel: CH, title: "需求开发总群", updated: now, role: "owner", members: 8 }] };
  if (path.endsWith(`/chats/${CH}/context`)) return VIEW;
  if (path.includes("/messages")) return { messages: [], head: 0 };
  if (path.endsWith("/presence")) return { online: [MOCK_ME], seen: {} };
  if (path.endsWith(`/chats/${CH}/members`)) return { members: MOCK_USERS.slice(0, 3).map((u, i) => ({ id: u.id, name: u.name, display: u.display, role: i ? "member" : "owner", joined: now })) };
  return undefined;
});

export default function ContextHarness() {
  const [ready, setReady] = useState(false);
  useEffect(
    () =>
      void mockSignIn().then(async () => {
        await chats.loadChats().catch(() => undefined);
        setReady(true);
      }),
    [],
  );
  return (
    <TooltipProvider>
      {ready ? (
        <div className="flex h-dvh w-full">
          <div className="flex min-w-0 flex-1 flex-col">
            <InfoPage channel={CH} page={scene} />
          </div>
        </div>
      ) : null}
    </TooltipProvider>
  );
}
