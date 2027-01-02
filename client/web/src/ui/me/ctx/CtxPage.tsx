import { type CtxGrant } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { AtSign, Ellipsis, KeyRound, Trash2 } from "lucide-react";
import { useState } from "react";
import { kitToast } from "../../kit/feedback";
import { LOCALE } from "../../../core/constants";
import { ctx, useCtxGrants } from "../../../core/ctx";
import { KitBlock, type KitCell, KitQuiet, KitRow, KitRowGroup, KitFacts, KitLoading, KitConfirm } from "../../kit";
import { DispatchPauseBlock } from "../../overview/DispatchPause";
import { CtxFilters } from "./CtxFilters";
import { CtxInstance, useInstance } from "./CtxInstance";
import { MentionDialog, useNameOf } from "./CtxMention";
import { useScopeOptions } from "./CtxScope";
import { PERM_LABEL, isExpired, mentionLabel, scopeLabel, sortGrants } from "./ctx-model";

const DATE: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric" };
const TIME: Intl.DateTimeFormatOptions = { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false };
// User-Agent 只显示第一段 (hxaioa/0.7.4), 全文放悬停
const clientName = (ua: string) => ua.split(" ")[0] ?? ua;

function GrantRow({ g, now, onMention, onRevoke }: { g: CtxGrant; now: number; onMention: () => void; onRevoke: () => void }) {
  const options = useScopeOptions();
  const nameOf = useNameOf();
  const expired = isExpired(g, now);
  const facts: KitCell[] = [
    { label: "最近使用", value: g.used ? new Date(g.used).toLocaleString(LOCALE, TIME) : "没用过" },
    ...(g.client ? [{ label: "客户端", value: clientName(g.client), hint: g.client }] : []),
    { label: expired ? "过期于" : "到期", value: new Date(g.expires).toLocaleDateString(LOCALE, DATE), ...(expired ? { tone: "danger" as const } : {}) },
  ];
  return (
    <KitRow
      title={g.name}
      attrs={{ "data-ctx-grant": g.id }}
      dim={expired}
      value={`${g.prefix}…`}
      badges={expired ? [{ text: "已过期", tone: "danger" }] : undefined}
      sub={`${scopeLabel(g.scope, options)} · ${g.perms.map((p) => PERM_LABEL[p]).join(" ")} · @ ${mentionLabel(g.mention, nameOf)}`}
      facts={facts}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" aria-label="更多" data-ctx-more={g.id}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!expired && (
              <DropdownMenuItem onSelect={onMention}>
                <AtSign />
                改谁能 @
              </DropdownMenuItem>
            )}
            <DropdownMenuItem variant="destructive" onSelect={onRevoke}>
              <Trash2 />
              {expired ? "删除" : "吊销"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    />
  );
}

// 我 → 外接令牌 (#350): 已颁发令牌的列表 (改谁能 @, 吊销), 过滤器, 主人的实例设置; 颁发在会话输入卡 + 与群成员的 + 里 (#534 #565)
export default function CtxPage({ owner }: { owner: boolean; arg?: string }) {
  const grants = useCtxGrants();
  const instance = useInstance(owner);
  const [editing, setEditing] = useState<CtxGrant | null>(null);
  const [revoking, setRevoking] = useState<CtxGrant | null>(null);
  const now = Date.now();
  const list = grants ? sortGrants(grants, now) : null;
  const live = list?.filter((g) => !isExpired(g, now)).length ?? 0;

  return (
    <>
      {/* 全局急停 (#2491): 主人才画, 放在最上面一眼能按 */}
      <DispatchPauseBlock />
      <KitBlock
        title="外接令牌"
        icon={<KeyRound />}
        count={live}
        hint="本地 Agent 与用户触发的云 Agent 拿的令牌; 接入在群聊输入框左边的 + 里"
      >
        {!list ? (
          <KitLoading />
        ) : list.length ? (
          <KitRowGroup empty={false}>
            {list.map((g) => (
              <GrantRow key={g.id} g={g} now={now} onMention={() => setEditing(g)} onRevoke={() => setRevoking(g)} />
            ))}
          </KitRowGroup>
        ) : (
          <KitQuiet icon={<KeyRound />}>还没有外接令牌; 在群聊输入框左边的 + 里接入 Agent</KitQuiet>
        )}
      </KitBlock>
      <CtxFilters grants={grants ?? []} />
      {owner && <CtxInstance {...instance} />}
      <MentionDialog grant={editing} onClose={() => setEditing(null)} />
      <KitConfirm
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={revoking && isExpired(revoking, now) ? `删除 ${revoking.name}?` : `吊销 ${revoking?.name ?? ""}?`}
        description="立刻失效并断开它的监听, 本地 Agent 再用这个令牌会收到 401; 不能恢复, 要用就重新颁发。"
        action={revoking && isExpired(revoking, now) ? "删除" : "吊销"}
        danger
        onConfirm={async () => {
          if (!revoking) return;
          await ctx.revoke(revoking.id);
          kitToast.success(`已吊销 ${revoking.name}`);
          setRevoking(null);
        }}
      />
    </>
  );
}
