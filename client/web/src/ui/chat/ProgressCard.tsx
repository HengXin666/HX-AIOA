import { progressFace, type ProgressCard } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ArrowUpRight } from "lucide-react";
import { EXTERNAL } from "../../core/constants";
import { KitAgentCard } from "../kit";
import { cellsOf } from "../pview/nodes";
import { lineOf } from "../pview/ViewAgent";

/** 派活进度卡 (切点 ui.chat.card.progress): 协议 progressFace 给显示模型 (正在做的计划项, 上一步, 最近动作), 画成 KitAgentCard。 */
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
    <div className="w-[32rem] max-w-full">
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
      />
    </div>
  );
}
