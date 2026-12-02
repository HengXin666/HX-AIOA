import { m } from "motion/react";
import { issueOf } from "../../../../agentgui/issue";
import { guiLink, ISSUES } from "../parts";
import { IssueGlyph } from "./IssueGlyph";


/** 会话顶栏: 这个会话是从哪个 issue 开的, 点了回到 Issue 页的详情 */
export function IssueChip({ host, sid }: { host: string; sid: string }) {
  const ref = issueOf(host, sid);
  if (!ref) return null;
  return (
    <m.a initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} href={guiLink(ISSUES, String(ref.number))} title={`来自 issue #${ref.number}: ${ref.title}`} className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary">
      <IssueGlyph kind="open" className="size-3" />
      <span className="num">#{ref.number}</span>
    </m.a>
  );
}
