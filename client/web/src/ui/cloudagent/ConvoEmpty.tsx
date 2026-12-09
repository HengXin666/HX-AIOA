import type { CloudAgentProject } from "@hx-aioa/protocol";
import type { ReactNode } from "react";
import { TXT_CA_NO_MSG } from "./constants";
import { friendly } from "./errors";
import { KitLoading, KitQuiet, KitError } from "../kit";

type Props = { session: string; projects: CloudAgentProject[] | null; projErr: string; loaded: boolean; loadErr: string; count: number; busy: boolean; retry: () => void };

/** 对话页线程区没内容时画什么 (加载会话 / 加载中 / 取不到可重试 / 没有消息); 有内容给 null。 */
export function convoEmpty(p: Props): ReactNode {
  if (!p.session) return p.projects === null ? <KitLoading /> : p.projErr ? <KitError title="会话列表取不到" reason={p.projErr} /> : <KitQuiet>这个账号还没有会话, 新建一个项目对话开始</KitQuiet>;
  if (!p.loaded) return <KitLoading />;
  if (p.loadErr && !p.count) return <KitError title="消息取不到" reason={friendly(p.loadErr)} onRetry={p.retry} />;
  return !p.count && !p.busy ? <KitQuiet>{TXT_CA_NO_MSG}</KitQuiet> : null;
}
