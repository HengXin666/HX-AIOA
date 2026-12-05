import { CTX_SETTING_ISSUER_PREFIX, CTX_SETTING_TTL, PATH_SETTINGS, type CtxGrant } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Field } from "@hx/ui/ui/field";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@hx/ui/ui/item";
import { Switch } from "@hx/ui/ui/switch";
import { AtSign, BotMessageSquare, Ellipsis, KeyRound, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { nav } from "../../../app/router";
import { api } from "../../../core/auth";
import { LOCALE, TXT_LOADING } from "../../../core/constants";
import { ctx, useCtxGrants } from "../../../core/ctx";
import { issueChannel } from "../../chat/agent-kinds";
import { KitBlock, KitFacts, KitQuiet, type KitCell } from "../../kit";
import { errText } from "../parts";
import { CtxFilters } from "./CtxFilters";
import { CtxIssue } from "./CtxIssue";
import { MentionDialog, useNameOf } from "./CtxMention";
import { useScopeOptions } from "./CtxScope";
import { PERM_LABEL, isExpired, mentionLabel, scopeLabel, sortGrants } from "./ctx-model";

const DATE: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric" };
const TIME: Intl.DateTimeFormatOptions = { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false };
// User-Agent 只显示第一段 (hxaioa/0.7.4), 全文放悬停
const clientName = (ua: string) => ua.split(" ")[0] ?? ua;
type Instance = { prefix: boolean; ttl?: number };

/** 主人才能读写实例设置: 名字前缀开关与默认有效期。 */
function useInstance(owner: boolean): [Instance | null, (prefix: boolean) => void] {
  const [inst, setInst] = useState<Instance | null>(null);
  useEffect(() => {
    if (!owner) return;
    void api<{ settings?: Record<string, unknown> }>(PATH_SETTINGS).then(
      (r) => {
        const ttl = Number(r.settings?.[CTX_SETTING_TTL]);
        setInst({ prefix: r.settings?.[CTX_SETTING_ISSUER_PREFIX] !== false, ...(ttl > 0 ? { ttl } : {}) });
      },
      () => setInst({ prefix: true }),
    );
  }, [owner]);
  const setPrefix = (prefix: boolean) => {
    const prev = inst;
    setInst((x) => (x ? { ...x, prefix } : x));
    void api(PATH_SETTINGS, { method: "PATCH", body: JSON.stringify({ [CTX_SETTING_ISSUER_PREFIX]: prefix }) }).catch((e) => {
      setInst(prev);
      toast.error(errText(e));
    });
  };
  return [inst, setPrefix];
}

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
    <Item className={`items-start ${expired ? "opacity-70" : ""}`} data-ctx-grant={g.id}>
      <ItemContent>
        <ItemTitle className="gap-2">
          {g.name}
          <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{g.prefix}…</span>
          {expired && (
            <Badge variant="outline" dot="destructive" className="ml-2">
              已过期
            </Badge>
          )}
        </ItemTitle>
        <ItemDescription lines={2}>
          {scopeLabel(g.scope, options)} · {g.perms.map((p) => PERM_LABEL[p]).join(" ")} · @ {mentionLabel(g.mention, nameOf)}
        </ItemDescription>
        <ItemDescription>
          <KitFacts items={facts} inline />
        </ItemDescription>
      </ItemContent>
      <ItemActions reveal="always">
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
      </ItemActions>
    </Item>
  );
}

// 我 → 外接令牌 (#350): 令牌列表与颁发, 过滤器, 主人的名字前缀开关
// arg = issue:<群>: 从群资料 "我的本地 Agent" 来, 打开颁发并预填这个群; 关掉弹层回到 #/me/ctx
export default function CtxPage({ owner, arg }: { owner: boolean; arg?: string }) {
  const grants = useCtxGrants();
  const [inst, setPrefix] = useInstance(owner);
  const preset = issueChannel(arg);
  const [issuing, setIssuing] = useState(false);
  const setIssue = (o: boolean) => {
    setIssuing(o);
    if (!o && preset) nav("me", "ctx");
  };
  const [editing, setEditing] = useState<CtxGrant | null>(null);
  const [revoking, setRevoking] = useState<CtxGrant | null>(null);
  const now = Date.now();
  const list = grants ? sortGrants(grants, now) : null;
  const live = list?.filter((g) => !isExpired(g, now)).length ?? 0;

  return (
    <>
      <KitBlock
        title="外接令牌"
        icon={<KeyRound />}
        count={live}
        hint="让 Codex, Claude Code 等本地 Agent 读群聊上下文, 被 @ 时开工并回帖"
        action={
          <Button size="sm" onClick={() => setIssuing(true)} data-ctx-issue="">
            <Plus />
            颁发
          </Button>
        }
      >
        {!list ? (
          <p className="py-3 text-xs text-muted-foreground">{TXT_LOADING}</p>
        ) : list.length ? (
          <ItemGroup className="-mx-2">
            {list.map((g) => (
              <GrantRow key={g.id} g={g} now={now} onMention={() => setEditing(g)} onRevoke={() => setRevoking(g)} />
            ))}
          </ItemGroup>
        ) : (
          <KitQuiet icon={<KeyRound />}>还没有外接令牌, 点右上角颁发一个</KitQuiet>
        )}
      </KitBlock>
      <CtxFilters grants={grants ?? []} />
      {owner && (
        <KitBlock title="本地 Agent 名字" icon={<BotMessageSquare />} hint="对本实例所有外接令牌生效, 已发出的消息保留原名">
          <Field label="本地 Agent 名字带颁发者前缀" description='开: "小明的助手"; 关: 只显示 "助手", 别人更难看出是谁的 Agent' orientation="horizontal">
            <Switch checked={inst?.prefix ?? true} disabled={!inst} onCheckedChange={setPrefix} data-ctx-prefix="" />
          </Field>
        </KitBlock>
      )}
      <CtxIssue open={issuing || preset !== null} onOpenChange={setIssue} ttlDefault={inst?.ttl} room={preset} />
      <MentionDialog grant={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={revoking && isExpired(revoking, now) ? `删除 ${revoking.name}?` : `吊销 ${revoking?.name ?? ""}?`}
        description="立刻失效并断开它的监听, 本地 Agent 再用这个令牌会收到 401; 不能恢复, 要用就重新颁发。"
        confirmLabel={revoking && isExpired(revoking, now) ? "删除" : "吊销"}
        tone="destructive"
        onConfirm={async () => {
          if (!revoking) return;
          await ctx.revoke(revoking.id);
          toast.success(`已吊销 ${revoking.name}`);
          setRevoking(null);
        }}
      />
    </>
  );
}
