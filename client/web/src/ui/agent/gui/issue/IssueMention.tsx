import type { PromptSuggestion } from "@hx/ui/agent";
import { useCallback, useEffect, useRef } from "react";
import type { HostConn } from "../../../../agentgui/conn";
import { kindOf, KIND_ZH, type IssueDetail, type IssueRow } from "../../../../agentgui/issue";
import { ISSUE_MARK, ISSUE_PEEK, issueBlock, issueRefs, rankIssues } from "../../../../agentgui/issue-mention";
import type { ContentBlock } from "../../../../agentgui/types";
import { IssueGlyph } from "./IssueGlyph";

// 列表缓存一分钟: 每敲一个字都问 gh 太慢
const CACHE_MS = 60_000;
const LIST_PARAMS = { state: "all", sort: "updated" };

const suggestion = (i: IssueRow): PromptSuggestion => ({
  value: `${ISSUE_MARK}${i.number}`,
  label: `${ISSUE_MARK}${i.number} ${i.title}`,
  description: KIND_ZH[kindOf(i)],
  icon: <IssueGlyph kind={kindOf(i)} className="size-3.5" />,
});

/** 输入框的 @#号 引用: 候选从会话仓库的 issue 列表里挑, 发送时取详情带成资源块。探针没有 issue 能力时整个关掉 */
export function useIssueMentions(conn: HostConn, sid: string, on: boolean) {
  const cache = useRef<{ at: number; list: Promise<IssueRow[]> } | null>(null);
  useEffect(() => void (cache.current = null), [sid]);
  const list = useCallback((): Promise<IssueRow[]> => {
    const c = cache.current;
    if (c && Date.now() - c.at < CACHE_MS) return c.list;
    const p = conn.hx<{ list: IssueRow[] }>("issue/list", { sid, ...LIST_PARAMS }).then((r) => r.list ?? []);
    cache.current = { at: Date.now(), list: p };
    p.catch(() => void (cache.current = null));
    return p;
  }, [conn, sid]);

  /** q 是去掉 # 的查询; peek 时只取最近几个。读不到 (没有 gh, 不是 GitHub 仓库) 就没有候选, 发送时再如实报错 */
  const suggest = useCallback(
    async (q: string, peek = false): Promise<PromptSuggestion[]> => {
      if (!on) return [];
      const all = await list().catch(() => [] as IssueRow[]);
      return rankIssues(all, q, peek ? ISSUE_PEEK : undefined).map(suggestion);
    },
    [on, list],
  );

  /** 正文里 @#号 对应的资源块; 有一个读不到就整条报错, 不悄悄少带 */
  const blocks = useCallback(
    async (text: string): Promise<ContentBlock[]> => {
      const refs = on ? issueRefs(text) : [];
      return Promise.all(
        refs.map((n) =>
          conn.hx<IssueDetail>("issue/view", { sid, number: n }).then(issueBlock, (e: Error) => {
            throw new Error(`读不到 issue #${n}: ${e.message}`);
          }),
        ),
      );
    },
    [on, conn, sid],
  );
  return { suggest, blocks };
}
