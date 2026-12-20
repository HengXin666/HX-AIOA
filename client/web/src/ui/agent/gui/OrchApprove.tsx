import { Button } from "@hx/ui/ui/button";
import { ChevronRight, ShieldAlert } from "lucide-react";
import { useMemo } from "react";
import { kitToast } from "../../kit/feedback";
import { KIND_LABEL, OPT_ALLOW_ALWAYS, OPT_ALLOW_ONCE, OPT_REJECT_ONCE, TXT_ALLOW_ALWAYS, TXT_ALLOW_ONCE, TXT_REJECT, TXT_SEND_FAIL } from "../../../agentgui/constants";
import { useAgHub, useAttach, useConn, useSession } from "../../../agentgui/hooks";
import { agHub, cardKey } from "../../../agentgui/hub";
import { TXT_SUBAGENT, type OrchChild } from "../../../agentgui/orch";
import { useOrch } from "../../../agentgui/orch-hooks";
import type { Card } from "../../../agentgui/types";
import { HoldButton, isAllow, optionOf, RiskBadge } from "./Approve";
import { ClientIcon } from "./ClientIcon";
import { useGui } from "./ctx";
import { NavLink } from "../../../app/nav-link";
import { TXT_OPEN_CHILD } from "./Orch";
import { sessionLink } from "./parts";

// 子会话的审批在父会话里也能处理 (对齐 t3code ChildThreadApprovals): 输入框上方一张张紧凑卡, 只用按钮回答 (不抢父会话自己审批卡的快捷键)
// 等审批的子会话才附着 (拿到它的 perms), 批完它回到运行中就解除

function ChildApproval({ kid }: { kid: OrchChild }) {
  const { host } = useGui();
  const c = useConn(host);
  const s = useSession(host, kid.id);
  const hub = useAgHub();
  useAttach(host, kid.id);
  const cards = useMemo(() => {
    const seen = new Set(s.perms.map((p) => p.rid));
    return [...s.perms, ...hub.cards.filter((x) => x.host === host && x.sid === kid.id && !seen.has(x.rid))].sort((a, b) => a.at - b.at);
  }, [s.perms, hub.cards, host, kid.id]);
  const card = cards[0];
  if (!card) return null;
  const busy = Boolean(s.answering[card.rid] || hub.answering[cardKey(card)]);
  const answer = (cd: Card, option: string | null) => {
    const ok = c.state === "ready" && s.perms.some((p) => p.rid === cd.rid) ? c.c.perm(kid.id, cd.rid, option) : agHub.answer(cd, option);
    if (!ok) kitToast.error(TXT_SEND_FAIL);
  };
  const once = optionOf(card, OPT_ALLOW_ONCE);
  const always = optionOf(card, OPT_ALLOW_ALWAYS);
  const reject = optionOf(card, OPT_REJECT_ONCE);
  const high = card.risk === "high";
  const action = card.tool.title || KIND_LABEL[card.tool.kind] || card.tool.kind;
  const allow = [once, always].filter((o): o is NonNullable<typeof o> => Boolean(o));
  return (
    <section aria-label={`${kid.agent} 的审批`} data-testid="orch-child-perm" className={`w-full rounded-xl border bg-card p-3 text-xs ${high ? "border-destructive" : "border-warning/70"}`}>
      <div className="flex min-w-0 items-center gap-2">
        <ShieldAlert className={`size-4 shrink-0 ${high ? "text-destructive" : "text-warning"}`} />
        <span className="shrink-0 text-sm font-semibold text-foreground">{TXT_SUBAGENT} 等你批准</span>
        <ClientIcon of={kid.info ?? kid.agent} className="size-3.5" />
        <span className="shrink-0 font-medium text-foreground">{kid.agent}</span>
        {kid.title && <span className="min-w-0 truncate text-muted-foreground">{kid.title}</span>}
        {card.risk !== "low" && <RiskBadge risk={card.risk} />}
        {cards.length > 1 && <span className="shrink-0 text-muted-foreground">还有 {cards.length - 1} 个</span>}
      </div>
      <p className={`mt-1.5 break-all text-foreground ${card.tool.kind === "execute" ? "rounded-lg bg-muted px-2 py-1.5 font-mono" : "text-sm font-medium"}`}>{action}</p>
      {card.tool.locations.length > 0 && <p className="mt-1 truncate font-mono text-muted-foreground">{card.tool.locations.join(", ")}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {allow.map((o) => {
          const label = o === once ? TXT_ALLOW_ONCE : TXT_ALLOW_ALWAYS;
          if (high && isAllow(o))
            return (
              <HoldButton key={o.optionId} disabled={busy} onDone={() => answer(card, o.optionId)}>
                长按 {label}
              </HoldButton>
            );
          return (
            <Button key={o.optionId} size="sm" variant={o === once ? "default" : "outline"} disabled={busy} onClick={() => answer(card, o.optionId)}>
              {label}
            </Button>
          );
        })}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => answer(card, reject?.optionId ?? null)}>
          {TXT_REJECT}
        </Button>
        <Button asChild size="sm" variant="ghost" className="ml-auto text-muted-foreground">
          <NavLink href={sessionLink(host, kid.id)}>
            {TXT_OPEN_CHILD}
            <ChevronRight />
          </NavLink>
        </Button>
      </div>
    </section>
  );
}

export function ChildApprovals() {
  const kids = useOrch().kids.filter((k) => k.status === "waiting_approval");
  if (!kids.length) return null;
  return (
    <div className="mb-1.5 flex max-h-80 flex-col gap-1.5 overflow-auto">
      {kids.map((k) => (
        <ChildApproval key={k.id} kid={k} />
      ))}
    </div>
  );
}
