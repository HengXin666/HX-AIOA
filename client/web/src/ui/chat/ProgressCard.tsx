import { progressFace, type ProgressCard } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ArrowUpRight } from "lucide-react";
import { EXTERNAL } from "../../core/constants";
import { KitAgentCard } from "../kit";
import { KitCopy } from "../kit/feedback";
import { cellsOf } from "../pview/nodes";
import { lineOf } from "../pview/ViewAgent";

/** 派活进度卡 (切点 ui.chat.card.progress): 协议 progressFace 给显示模型, 画成 KitAgentCard; Hark 那一句收在折叠段里, 展开可复制。 */
export function ProgressCardView({ card }: { card: ProgressCard }) {
  const f = progressFace(card);
  const links = f.links.map((l) => (
    <Button key={l.url} asChild size="xs" variant="outline">
      <a href={l.url} {...EXTERNAL}>
        <ArrowUpRight />
        {l.label}
      </a>
    </Button>
  ));
  return (
    <div className="w-[26rem] max-w-full">
      <KitAgentCard
        title={f.title}
        prefix={f.prefix}
        state={f.state}
        series={f.series}
        plan={f.plan}
        ckpt={lineOf(f.ckpt)}
        now={lineOf(f.now)}
        err={lineOf(f.err)}
        facts={cellsOf(f.facts)}
        actions={links.length ? links : undefined}
        fold={f.manual?.line}
      >
        {f.manual && <KitCopy field multiline title={f.manual.line} value={f.manual.text} />}
      </KitAgentCard>
    </div>
  );
}
