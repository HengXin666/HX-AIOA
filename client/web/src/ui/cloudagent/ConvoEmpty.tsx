import type { CloudAgentProject } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import type { ReactNode } from "react";
import { EmptyState } from "../kit/Panes";
import { TXT_CA_NO_MSG } from "./constants";
import { friendly } from "./errors";

type Props = { session: string; projects: CloudAgentProject[] | null; projErr: string; loaded: boolean; loadErr: string; count: number; busy: boolean; retry: () => void };

/** 对话页线程区没内容时画什么 (加载会话 / 加载中 / 取不到可重试 / 没有消息); 有内容给 null。 */
export function convoEmpty(p: Props): ReactNode {
  if (!p.session) return <EmptyState>{p.projects === null ? "加载会话中" : p.projErr ? `会话列表取不到: ${p.projErr}` : "这个账号还没有会话, 新建一个项目对话开始"}</EmptyState>;
  if (!p.loaded) return <EmptyState>加载中</EmptyState>;
  if (p.loadErr && !p.count)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-sm">
        <span className="text-destructive">消息取不到: {friendly(p.loadErr)}</span>
        <Button size="sm" variant="outline" onClick={p.retry}>
          重试
        </Button>
      </div>
    );
  return !p.count && !p.busy ? <EmptyState>{TXT_CA_NO_MSG}</EmptyState> : null;
}
