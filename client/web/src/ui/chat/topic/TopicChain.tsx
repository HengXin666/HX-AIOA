import { POINT_TOPIC_CHAIN, TOPIC_DELIVERY_TEXT, acceptanceSource, TOPIC_PASSES_TEXT, TOPIC_STATES, TOPIC_STATE_TEXT, topicChain, topicTreeView, type Topic, type TopicAcceptance, type TopicChainKey, type TopicDelivery, type TopicPatch, type TopicState } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ChevronRight } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { link } from "../../../app/router";
import { KIT_BADGE, KitQuiet, KitRow, KitRowGroup, KitSegment, kitToast, type KitTone } from "../../kit";
import { topicWhen } from "./parts";

// 议题卡证据链 (#2423, 切点 ui.topic.card.chain, core 是协议 topicChain; 安卓 TopicTrack.kt 与 TopicChainViews.kt 同名): 原话 → 验收 → 负责人 → 交付 → 实测, 缺环标红写缺什么, 点一环看明细
// 证据链下面是关卡与子项两行 (#2543), 数据由看板写入与评审件流转经 #2495 写进议题
// 状态五选一 (在做 / 等主人 / 等外部 / 待验收 / 已结) 取代 "现在" 里写的 【等主人】; 系统只读这两样, 不解析 "现在"
const UNSET = "未填";
const STATE_OPTIONS = TOPIC_STATES.map((v) => ({ value: v, label: TOPIC_STATE_TEXT[v] }));
const PASS_TONE: Record<TopicAcceptance["passes"], KitTone> = { yes: "success", no: "danger", unknown: "muted" };

/** 状态: 五选一的分段; 进已结被服务端拒 (验收没全过, 或不是验收路径) 时原样提示。 */
export function TopicStateLine({ topic: t, save }: { topic: Topic; save: (p: TopicPatch) => Promise<void> }) {
  const pick = (v: TopicState) => void save({ state: v }).catch((e: Error) => kitToast.error(e.message));
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2" data-topic-state={t.state ?? ""}>
      <KitSegment label="议题状态" options={STATE_OPTIONS} value={t.state ?? null} onChange={pick} />
      {!t.state && <span className="text-xs text-muted-foreground">{UNSET}</span>}
    </span>
  );
}

/** 证据链一行, 点一环在下面展开那一环的明细 (再点收起)。 */
export function TopicChain({ topic: t, now = Date.now() }: { topic: Topic; now?: number }) {
  const [open, setOpen] = useState<TopicChainKey | null>(null);
  const chain = topicChain(t, now);
  return (
    <div className="flex min-w-0 flex-col gap-2" data-point={POINT_TOPIC_CHAIN} data-topic-chain={t.id}>
      <span className="flex min-w-0 flex-wrap items-center gap-1">
        {chain.map((c, i) => (
          <Fragment key={c.key}>
            {i > 0 && <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />}
            <Button size="xs" variant={open === c.key ? "secondary" : "ghost"} className="gap-1.5 px-1.5" aria-expanded={open === c.key} onClick={() => setOpen(open === c.key ? null : c.key)} data-chain-link={c.key} data-chain-ok={c.ok ? "1" : "0"}>
              <Badge variant="outline" dot={KIT_BADGE[c.ok ? "success" : "danger"]}>
                {c.label}
              </Badge>
              <span className={c.ok ? "text-muted-foreground" : "text-destructive"}>{c.text}</span>
            </Button>
          </Fragment>
        ))}
      </span>
      {open && <ChainDetail topic={t} k={open} now={now} />}
    </div>
  );
}

const deliveryRow = (d: TopicDelivery) => (
  <KitRow key={`${d.kind}:${d.ref}`} size="sm" title={`${TOPIC_DELIVERY_TEXT[d.kind]} ${d.ref}`} sub={topicWhen(d.at)} badges={[{ text: d.state }]} {...(d.url ? { href: d.url, external: true } : { arrow: false })} attrs={{ "data-chain-delivery": d.ref }} />
);

function ChainDetail({ topic: t, k, now }: { topic: Topic; k: TopicChainKey; now: number }) {
  const empty = <KitQuiet>{UNSET}</KitQuiet>;
  if (k === "source")
    return (
      <KitRowGroup empty={!t.source?.length && empty}>
        {t.source?.map((s) => <KitRow key={`${s.room}#${s.seq}`} size="sm" title={s.quote || `#${s.seq}`} sub={`${s.by ? `${s.by} · ` : ""}#${s.seq}`} href={link("chat", s.room, String(s.seq))} attrs={{ "data-chain-source": String(s.seq) }} />)}
      </KitRowGroup>
    );
  if (k === "acceptance")
    return (
      <KitRowGroup empty={!t.acceptance?.length && empty}>
        {t.acceptance?.map((a) => <KitRow key={a.id} size="sm" title={a.text} sub={[acceptanceSource(a), a.at && topicWhen(a.at), a.evidence && `证据: ${a.evidence}`].filter(Boolean).join(" · ") || undefined} lines={2} badges={[{ text: TOPIC_PASSES_TEXT[a.passes], tone: PASS_TONE[a.passes] }]} arrow={false} attrs={{ "data-chain-accept": a.id, ...(a.via ? { "data-accept-via": `${a.via.thread}#${a.via.seq}` } : {}) }} />)}
      </KitRowGroup>
    );
  if (k === "owner") {
    const o = t.owner;
    if (!o) return empty;
    const over = o.lease > 0 && o.lease <= now;
    const lease = o.lease ? `${over ? "租约已过期" : "租约到"} ${new Date(o.lease).toLocaleString("zh-CN", { hour12: false })}` : "没设租约";
    return (
      <KitRowGroup>
        <KitRow size="sm" title={o.name} sub={`${lease}${o.parent ? ` · ${over ? "已回到" : "过期交回"} ${o.parent}` : ""}`} badges={over ? [{ text: "过期", tone: "danger" }] : []} arrow={false} attrs={{ "data-chain-owner": o.id }} />
      </KitRowGroup>
    );
  }
  const list = (t.delivery ?? []).filter((d) => (k === "test" ? d.kind === "test" : d.kind !== "test"));
  return <KitRowGroup empty={!list.length && empty}>{list.map(deliveryRow)}</KitRowGroup>;
}

/** 议题卡展开后的一行: 左标签右内容 (议题卡各行共用)。 */
export function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="pt-0.5 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </>
  );
}

/** 议题卡展开后的结构化两行 (#2423): 状态 chip 与证据链。 */
export function TopicTrackRows({ topic: t, save }: { topic: Topic; save: (p: TopicPatch) => Promise<void> }) {
  return (
    <>
      <Line label="状态">
        <TopicStateLine topic={t} save={save} />
      </Line>
      <Line label="证据链">
        <TopicChain topic={t} />
      </Line>
      <TopicTreeRows topic={t} />
    </>
  );
}

const badgeDot = (tone: KitTone) => KIT_BADGE[tone === "default" ? "muted" : tone];

/** 关卡与子项两行 (#2543, L7 验收 3; core 是协议 topicTreeView, 安卓 TopicTree.kt 同名): 议题有关卡 / 子项才出, 点头与改子项仍在评审件与看板里做。 */
export function TopicTreeRows({ topic: t, now = Date.now() }: { topic: Topic; now?: number }) {
  const v = topicTreeView(t);
  const who = v.gate && [v.gate.by, v.gate.at && topicWhen(v.gate.at, now)].filter(Boolean).join(" · ");
  return (
    <>
      {v.gate && (
        <Line label="关卡">
          <span className="flex min-w-0 flex-wrap items-center gap-2" data-topic-gate={t.gate?.state}>
            <Badge variant="outline" dot={badgeDot(v.gate.tone)}>
              {v.gate.text}
            </Badge>
            {who && <span className="text-xs text-muted-foreground">{who}</span>}
          </span>
        </Line>
      )}
      {v.rows.length > 0 && (
        <Line label="子项">
          <div className="flex min-w-0 flex-col gap-1" data-topic-children={t.id}>
            <span className="text-xs text-muted-foreground">{v.summary}</span>
            <KitRowGroup>
              {v.rows.map((r) => (
                <KitRow key={r.id} size="sm" title={r.title} sub={r.sub || undefined} badges={[{ text: r.state, tone: r.tone }]} arrow={false} attrs={{ "data-topic-child": r.id }} />
              ))}
            </KitRowGroup>
          </div>
        </Line>
      )}
    </>
  );
}
