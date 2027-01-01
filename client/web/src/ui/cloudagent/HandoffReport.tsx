import { HANDOFF_QUANT_DAYS, HANDOFF_REPORT_FILE, HANDOFF_REPORT_TITLE, HANDOFF_SUGGEST_MIN_N, PATH_HANDOFF_QUANT, handoffFakeText, handoffMissLines, handoffReportMd, handoffSuggest, handoffValueText, type HandoffDist, type HandoffQuant } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Download, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../core/auth";
import { KitError, KitLoading, KitNotice, KitOverlay, KitQuiet, KitSection, KitTable, KitText } from "../kit";
import { msgOf } from "./errors";

// 交接量化十四天报告 (#2540, 数据 #2420): 打开与点刷新各读一次 GET /dispatch/handoff-quant (服务端切点 handoff.quant.read); 建议阈值是协议纯函数, 仍影子模式只记不拦
const NOTE = "每次派活与交接记一行, 按天按件汇成下面的分布; 阈值等满 14 天按 P90 给建议, 由你看过再定, 之前检测器只记不拦。GitHub Actions 每天也生成同样的报告作为产物。";
const EMPTY = "还没有交接观测: 派活或 Agent 接力后第二天起有数。";
const DIST_COLS = ["量", "样本", "P50", "P90", "P95", "最大"];
const SUGGEST_COLS = ["常量", "规则", "取", "值", "样本", "按它拦", "备注"];

function useHandoffQuant(open: boolean) {
  const [data, setData] = useState<HandoffQuant | null>(null);
  const [fail, setFail] = useState("");
  const load = () =>
    void api<HandoffQuant>(`${PATH_HANDOFF_QUANT}?days=${HANDOFF_QUANT_DAYS}`).then(
      (d) => (setFail(""), setData(d)),
      (e) => setFail(msgOf(e)),
    );
  useEffect(() => {
    if (open) load();
  }, [open]);
  return { data, fail, load };
}

function save(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const distRow = (label: string, d: HandoffDist, ms = false) => [label, String(d.n), ...[d.p50, d.p90, d.p95, d.max].map((v) => handoffValueText(ms ? "ms" : "count", v))];

function Report({ q }: { q: HandoffQuant }) {
  const s = handoffSuggest(q);
  const dist = [distRow("转手次数", q.switches), distRow("链路深度 (第几手)", q.hops), distRow("同一对来回", q.pingpong), distRow("回合内最长静默", q.quiet, true), distRow("落定到下一手", q.gaps, true)];
  const rows = s.items.map((i) => [i.key, i.label, i.pct.toUpperCase(), handoffValueText(i.unit, i.value), String(i.n), String(i.over), i.thin ? `样本不足 ${HANDOFF_SUGGEST_MIN_N}` : ""]);
  return (
    <div className="flex flex-col gap-4">
      <KitText size="s" tone="muted">{NOTE}</KitText>
      <KitSection title="分布">
        <KitTable cols={DIST_COLS} rows={dist} />
        <KitText size="s" tone="muted">{`断链 ${q.cuts} 次; 假完成代理 (落定完成后 24 小时内再派或被追问) ${handoffFakeText(q.fake)}; 件数 ${q.topics}`}</KitText>
      </KitSection>
      <KitSection title="阈值建议">
        {!s.ready && <KitNotice tone="primary">{`还差 ${s.need - s.have} 天才满 ${s.need} 天${s.readyOn ? `, 约 ${s.readyOn} 满` : ""}; 下面是到今天为止的预览, 不作数。`}</KitNotice>}
        <KitTable cols={SUGGEST_COLS} rows={rows} />
      </KitSection>
    </div>
  );
}

/** 没有样本: 一句空态, 下面按原因列缺的天 (#2420 无样本原因), 不只说 "还没有"。 */
const Empty = ({ q }: { q: HandoffQuant }) => (
  <div className="flex flex-col gap-2">
    <KitQuiet>{EMPTY}</KitQuiet>
    {handoffMissLines(q).map((l) => (
      <KitText key={l} size="s" tone="muted">
        {l}
      </KitText>
    ))}
  </div>
);

/** 调度统计里进的交接报告弹窗: 分布, 阈值建议, 下载 Markdown / JSON。 */
export function HandoffReportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, fail, load } = useHandoffQuant(open);
  const s = data ? handoffSuggest(data) : null;
  const at = () => new Date().toISOString();
  const body = fail && !data ? <KitError title="交接报告取不到" reason={fail} onRetry={load} /> : !data ? <KitLoading rows={4} /> : data.topics ? <Report q={data} /> : <Empty q={data} />;
  return (
    <KitOverlay open={open} onClose={onClose} title={HANDOFF_REPORT_TITLE} description={s ? `近 ${s.need} 天里有数 ${s.have} 天${s.ready ? ", 已满可定阈值" : ""}` : undefined} size="lg"
      footer={
        <>
          <Button variant="outline" disabled={!data} onClick={() => data && s && save(`${HANDOFF_REPORT_FILE}.md`, handoffReportMd(data, s, at()), "text/markdown")}>
            <Download />
            下载 Markdown
          </Button>
          <Button variant="outline" disabled={!data} onClick={() => data && save(`${HANDOFF_REPORT_FILE}.json`, JSON.stringify({ at: at(), quant: data, suggest: s }, null, 2), "application/json")}>
            <Download />
            下载 JSON
          </Button>
          <Button variant="outline" onClick={load}>
            <RefreshCw />
            刷新
          </Button>
        </>
      }
    >
      {body}
    </KitOverlay>
  );
}
