import { lazy, Suspense, useEffect } from "react";
import { link, nav } from "../../app/router";
import { PageHeader } from "../kit/Panes";
import Overview from "./Overview";
import { BOT_BOARD_TITLE, BotBoard } from "./BotBoard";
import { AgentBoardBlock } from "../shell/AgentBoard";
import { ProgressPage } from "./Progress";
import { LedgerPage } from "./Ledger";
import type { AreaProps } from "../Shell";

const TodoBoardHost = lazy(() => import("../todo/TodoBoardHost").then((m) => ({ default: m.TodoBoardHost })));

// 总览栏 (默认页, 侧栏树: 日常 #/overview, 服务器 #/overview/server); #/overview/todo 全屏待办看板 (待办插件的插件界面, #1309), #/overview/bots 整页 Agent 看板, #/overview/progress 全局进展 (#2216), #/overview/ledger 落实总账 (#2259)
export default function OverviewArea({ loc }: AreaProps) {
  if (loc.path[0] === "todo") {
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
        <PageHeader title="点子待办" back={link("overview")} />
        <Suspense fallback={null}>
          <TodoBoardHost />
        </Suspense>
      </div>
    );
  }
  if (loc.path[0] === "bots") {
    // Agent 看板整页 (#17938): 侧栏工作台第二项直达, 不用再翻总览找
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
        <PageHeader title={BOT_BOARD_TITLE} back={link("overview")} />
        {/* 块不收缩, 整页滚 (#1667: 可收缩时列表被压扁, 溢出盖到时间轴上); KitBlock 自带 h-full, 在定高的滚动列里会被钉成视口高; 块外面包着 display:contents 的切点层 */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-6 [&>*]:shrink-0 [&>.contents>*]:h-auto [&>.contents>*]:shrink-0">
          <AgentBoardBlock />
          <BotBoard />
        </div>
      </div>
    );
  }
  if (loc.path[0] === "progress") return <ProgressPage path={loc.path} />;
  if (loc.path[0] === "ledger") return <LedgerPage path={loc.path} />;
  if (loc.path[0] === "drive") {
    // 网盘挪到了资源 (#186): 旧地址 #/overview/drive/... 转到 #/res/drive/...
    return <Redirect to={["res", "drive", ...loc.path.slice(1)]} />;
  }
  return <Overview board={loc.path[0] === "server" ? "server" : "daily"} />;
}

function Redirect({ to }: { to: string[] }) {
  const [area, ...rest] = to;
  useEffect(() => nav(area as "res", ...rest), [area, rest.join("/")]);
  return null;
}
