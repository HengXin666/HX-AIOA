import { type CloudAgentGroup, CONNECT_TARGET_GATEWAY, CONNECT_TARGET_UNGROUPED, CONNECT_TARGET_GO, CONNECT_TARGET_MANAGE, CONNECT_TARGET_NONE, CONNECT_TARGET_PICK, connectQuotaWarn, connectTargetSections, connectTargetStatus, connectTargetsOf, type ConnectTarget } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Input } from "@hx/ui/ui/input";
import { ChevronRight, CircleCheck, Cloud, Search } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { currentUser } from "../../../core/auth";
import { caAccounts, caAddGroupWith, caGateways, caPatchAccount, caWorkspace } from "../../../core/cloud-agent";
import { accountEditItems } from "../../cloudagent/AccountMenu";
import { CA_LABEL_MAX, STORAGE_CA_TARGET_SHUT, TXT_CA_NEW_GROUP } from "../../cloudagent/constants";
import { useKitMenu } from "../../kit/KitMenu";
import { kitToast } from "../../kit/feedback";
import { useAccountQuotas, type QuotaKey } from "../../cloudagent/quotaQueue";
import { KitInlineEdit, KitLoading, KitNameDialog, KitNotice, KitQuiet, KitRow, KitRowGroup } from "../../kit";
import { StatusAvatar, connectQuota, quotaKeyOf } from "./ConnectLive";

// 接哪个账号 (#640 #653 #693): 主人已接入的网关里的云 Agent 候选与选择列表, 用户触发与定时巡群共用

type GatewayAgents = { id: string; name: string; agents: { id: string; name: string; accountId?: string; status?: string; accountName?: string; accountEmail?: string; groupName?: string }[] };

/** 改账号用的: 每个网关的分组, 每个账号 ("网关/账号") 所在分组, 改完重读 (#741)。 */
export type TargetEdit = { groups: Record<string, CloudAgentGroup[]>; groupOf: Map<string, string>; reload: () => void };

/** 主人已接入的网关里的云 Agent (#640); 读完前为 null, 读不到当作没有。额度不在这里读, 由 TargetPick 按账号取 (#653)。重读时旧列表留着, 读到一个网关换一个。 */
export function useCloudTargets(): [ConnectTarget[] | null, TargetEdit] {
  const [list, setList] = useState<ConnectTarget[] | null>(null);
  const [groups, setGroups] = useState<Record<string, CloudAgentGroup[]>>({});
  const [groupOf, setGroupOf] = useState(() => new Map<string, string>());
  const [rev, setRev] = useState(0);
  const last = useRef(new Map<string, GatewayAgents>());
  useEffect(() => {
    let on = true;
    void (async () => {
      const gws = await caGateways().catch(() => []);
      if (!on) return;
      if (!gws.length) {
        setList([]);
        return;
      }
      const loaded = new Map([...last.current].filter(([id]) => gws.some((g) => g.id === id)));
      await Promise.all(gws.map(async (g) => {
        const [ws, al] = await Promise.all([caWorkspace(g.id).catch(() => null), caAccounts(g.id).catch(() => null)]);
        if (!on) return;
        const accounts = new Map((ws?.accounts ?? []).map((a) => [a.id, a]));
        // 切点 ui.connect.target-group (#647): 分组照云 Agent 插件, 账号的 groupId 换成组名, 候选按插件里的分组顺序排
        const groupOf = new Map((al?.accounts ?? []).map((a) => [a.id, al!.groups.find((x) => x.id === a.groupId)?.name]));
        const order = (al?.groups ?? []).map((x) => x.name);
        const rank = (n?: string) => (n ? (order.includes(n) ? order.indexOf(n) : order.length) : order.length + 1);
        const agents = (ws?.agents ?? []).map((a) => {
          const account = a.accountId ? accounts.get(a.accountId) : undefined;
          const groupName = a.accountId ? groupOf.get(a.accountId) : undefined;
          return { ...a, ...(account?.name ? { accountName: account.name } : {}), ...(account?.handle ? { accountEmail: account.handle } : {}), ...(groupName ? { groupName } : {}) };
        }).sort((x, y) => rank(x.groupName) - rank(y.groupName));
        loaded.set(g.id, { id: g.id, name: g.name, agents });
        last.current = loaded;
        if (!on) return;
        setList(connectTargetsOf([...loaded.values()]));
        if (al) {
          setGroups((m) => ({ ...m, [g.id]: al.groups }));
          setGroupOf((m) => new Map([...m, ...al.accounts.map((a) => [`${g.id}/${a.id}`, a.groupId] as const)]));
        }
      }));
    })();
    return () => {
      on = false;
    };
  }, [rev]);
  return [list, { groups, groupOf, reload: () => setRev((n) => n + 1) }];
}

const quotaKey = (t: ConnectTarget): QuotaKey | undefined => quotaKeyOf(t.target);

/** 选中行滚回列表可见处 (不被吸顶的分组标题压住), 再让外层弹窗把它滚进眼前。 */
function revealRow(box: HTMLElement) {
  const row = box.querySelector<HTMLElement>("[data-connect-target-on]");
  if (!row) return;
  const head = row.closest("[data-connect-target-group]")?.querySelector<HTMLElement>("[data-connect-target-head]")?.offsetHeight ?? 0;
  const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  if (top - head < box.scrollTop) box.scrollTop = top - head;
  else if (top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + row.offsetHeight - box.clientHeight;
  // 分组标题也一起露出来, 看得出是哪个网关哪一组
  row.style.scrollMarginTop = `${head}px`;
  row.scrollIntoView({ block: "nearest" });
}

/** 折叠的分组按用户记在本机 (#741), 键是 "网关:组名"。 */
export const targetShutStore = (): string => `${STORAGE_CA_TARGET_SHUT}:${currentUser()?.id ?? ""}`;
const shutKey = (gateway: string, group: string) => `${gateway}:${group}`;

function useShutGroups(): [ReadonlySet<string>, (next: Set<string>) => void] {
  const [shut, setShut] = useState<ReadonlySet<string>>(() => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(targetShutStore()) ?? "[]");
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    } catch {
      return new Set<string>();
    }
  });
  const save = (next: Set<string>) => {
    setShut(next);
    localStorage.setItem(targetShutStore(), JSON.stringify([...next]));
  };
  return [shut, save];
}

/** 列表上下还有没露出的行: 下面有就渐隐下沿, 上面有就画一条分隔线 (#654 盲审: 只露几行时看得出能滚)。 */
function useScrollEdges(dep: unknown): [RefObject<HTMLDivElement | null>, { up: boolean; down: boolean }, () => void] {
  const box = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ up: false, down: false });
  const measure = () => {
    const el = box.current;
    if (!el) return;
    const up = el.scrollTop > 1;
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setEdge((e) => (e.up === up && e.down === down ? e : { up, down }));
  };
  useEffect(measure, [dep]); // eslint-disable-line react-hooks/exhaustive-deps
  return [box, edge, measure];
}

/** 接哪个账号 (#640 #653): 一列账号行 (头像, 名称, 邮箱 · 状态, 额度徽标), 分组标题一行小字, 选中行高亮打勾; 账号多时顶部搜索; reveal 变成非空 (接入失败) 时把选中行滚回可见; 给了 edit 时右键账号行可改名, 移组, 新建分组 (#741)。 */
export function TargetPick({ list, value, disabled, loading, reveal, edit, onGo, onChange }: { list: ConnectTarget[]; value: string; disabled: boolean; loading: boolean; reveal?: string; edit?: TargetEdit; onGo: (t?: ConnectTarget) => void; onChange: (v: string) => void }) {
  const [query, setQuery] = useState("");
  const menu = useKitMenu("w-56");
  // 正在就地改名的候选与要新建分组的候选 (#741)
  const [renaming, setRenaming] = useState<string | null>(null);
  const [asking, setAsking] = useState<ConnectTarget | null>(null);
  const keys = [...new Map(list.flatMap((t) => (t.target.accountId ? [[`${t.gateway}/${t.target.accountId}`, { gw: t.gateway, id: t.target.accountId }] as const] : []))).values()];
  const selected = list.find((t) => t.value === value);
  const quotas = useAccountQuotas(keys, selected && quotaKey(selected));
  const [shut, saveShut] = useShutGroups();
  const [box, edge, measure] = useScrollEdges(`${loading}/${list.length}/${query}/${shut.size}`);
  // 选中账号所在的组总是展开 (打开时与换选时), 收起的记录随之删掉
  useEffect(() => {
    if (!selected) return;
    const mine = [shutKey(selected.gateway, ""), shutKey(selected.gateway, selected.groupName || CONNECT_TARGET_UNGROUPED)];
    if (mine.some((k) => shut.has(k))) saveShut(new Set([...shut].filter((k) => !mine.includes(k))));
  }, [value, list.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!reveal) return;
    // 等接入进度先滚到眼前 (同一轮的 effect) 再滚选中行
    const id = requestAnimationFrame(() => box.current && revealRow(box.current));
    return () => cancelAnimationFrame(id);
  }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  if (loading) return <div data-connect-target="loading"><KitLoading rows={3} /></div>;
  if (!list.length) return (
    <div data-connect-target="none">
      <KitQuiet icon={<Cloud />} action={<Button type="button" size="sm" variant="outline" onClick={() => onGo()}>{CONNECT_TARGET_GO}</Button>}>{CONNECT_TARGET_NONE}</KitQuiet>
    </div>
  );
  const needle = query.trim().toLowerCase();
  const shown = list.filter((t) => !needle || [t.label, t.gatewayName, t.accountName, t.accountEmail, t.target.accountId].some((v) => v?.toLowerCase().includes(needle)));
  const gws = [...new Set(shown.map((t) => t.gateway))];
  const many = gws.length > 1 || new Set(list.map((t) => t.gateway)).size > 1;
  // 切点 ui.connect.target-menu (列表型, #741): 账号行右键, 菜单项是云 Agent 账号的编辑项 (ui.cloudagent.account-edit), 写进网关的分组与账号名后重读; 没绑账号的候选没有菜单
  const save = (p: Promise<unknown>) => p.then(edit?.reload, (e: unknown) => void kitToast.error(e instanceof Error ? e.message : String(e)));
  const menuOf = (t: ConnectTarget) => {
    const acc = t.target.accountId;
    if (!edit || !acc || disabled) return undefined;
    const items = () => accountEditItems(edit.groupOf.get(`${t.gateway}/${acc}`), edit.groups[t.gateway] ?? [], { rename: () => setRenaming(t.value), move: (groupId) => void save(caPatchAccount(t.gateway, acc, { groupId })), addGroup: () => setAsking(t) });
    return menu.open(items);
  };
  const rename = (t: ConnectTarget) => (v: string) => caPatchAccount(t.gateway, t.target.accountId!, { name: v }).then(edit?.reload);
  // 选中账号额度偏低或出错: 列表下一条提醒, 不拦着发
  const warn = selected ? connectQuotaWarn(connectQuota(quotaKey(selected), quotas).chip) : "";
  return (
    <section className="flex flex-col gap-2" data-connect-target="">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm font-medium">{CONNECT_TARGET_PICK}</p>
        {selected && (
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onGo(selected)} data-connect-target-open="">
            {CONNECT_TARGET_MANAGE}
          </Button>
        )}
      </div>
      {list.length > 5 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`搜索 ${list.length} 个账号`} aria-label="搜索账号" className="h-8 pl-8" />
        </div>
      )}
      <div ref={box} onScroll={measure} className={`-mx-2 max-h-[min(34rem,52vh)] overflow-y-auto border-t px-2 ${edge.up ? "border-border" : "border-transparent"} ${edge.down ? "mask-b-from-75%" : ""}`} data-connect-target-list="" data-scroll-more={edge.down ? "down" : edge.up ? "up" : "none"}>
        {gws.map((g) => {
          const items = shown.filter((t) => t.gateway === g);
          return connectTargetSections(items).map((sec) => {
            const key = shutKey(g, sec.name);
            const head = many || !!sec.name;
            // 搜索时全部展开; 没有组头的段不能收
            const open = !head || !!needle || !shut.has(key);
            const flip = (on: boolean) => {
              if (needle) return;
              const next = new Set(shut);
              if (on) next.delete(key);
              else next.add(key);
              saveShut(next);
            };
            return (
              <Collapsible key={`${g}:${sec.name || "_"}`} open={open} onOpenChange={flip} className="flex flex-col" data-connect-target-group={sec.name} data-connect-target-shut={open ? undefined : ""}>
                {head && (
                  <div className="sticky top-0 z-10 bg-background pt-1" data-connect-target-head="">
                    <CollapsibleTrigger asChild>
                      <Button type="button" variant="ghost" size="sm" className="h-7 w-full justify-start gap-1.5 px-2 text-xs font-normal text-muted-foreground" aria-label={`${open ? "收起" : "展开"} ${sec.name || items[0]!.gatewayName}, ${sec.items.length} 个账号`}>
                        <ChevronRight aria-hidden className={`size-3.5 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
                        <span className="truncate">{[many ? `${CONNECT_TARGET_GATEWAY} · ${items[0]!.gatewayName}` : "", sec.name].filter(Boolean).join(" · ")}</span>
                        <span className="tabular-nums">{sec.items.length}</span>
                      </Button>
                    </CollapsibleTrigger>
                  </div>
                )}
                <CollapsibleContent className="data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-1 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-1 duration-150 motion-reduce:animate-none">
                  <KitRowGroup inset={false}>
                    {sec.items.map((t) => {
                      const on = t.value === value;
                      const q = connectQuota(quotaKey(t), quotas);
                      return (
                        <KitRow
                          key={t.value}
                          title={t.label}
                          sub={[t.accountEmail || t.accountName, t.status === "working" || t.status === "busy" || t.status === "unread" ? connectTargetStatus(t.status) : ""].filter(Boolean).join(" · ") || undefined}
                          value={q.value}
                          badges={q.badge ? [q.badge] : undefined}
                          active={on}
                          dim={disabled && !on}
                          arrow={false}
                          media={<StatusAvatar accountId={t.target.accountId ?? t.value} status={t.status} />}
                          actions={<CircleCheck aria-hidden className={`size-4 ${on ? "text-primary" : "invisible"}`} />}
                          onOpen={() => !disabled && onChange(t.value)}
                          onMenu={menuOf(t)}
                          edit={renaming === t.value ? <KitInlineEdit optimistic open="none" label="账号名" value={t.label} maxLength={CA_LABEL_MAX} editing onEditingChange={(on) => !on && setRenaming(null)} onSave={rename(t)} /> : undefined}
                          attrs={{ "data-connect-target-row": t.value, "data-connect-quota": q.chip.state, ...(on ? { "data-connect-target-on": "" } : {}) }}
                        />
                      );
                    })}
                  </KitRowGroup>
                </CollapsibleContent>
              </Collapsible>
            );
          });
        })}
        {!shown.length && <KitQuiet>没有匹配的账号。</KitQuiet>}
      </div>
      {warn && (
        <div data-connect-quota-warn="">
          <KitNotice tone="warning">{warn}</KitNotice>
        </div>
      )}
      {menu.node}
      <KitNameDialog open={!!asking} title={TXT_CA_NEW_GROUP} description={asking ? `建好后把 ${asking.label} 移进去` : undefined} maxLength={CA_LABEL_MAX} onSubmit={(v) => asking && caAddGroupWith(asking.gateway, v, asking.target.accountId).then(edit?.reload)} onClose={() => setAsking(null)} />
    </section>
  );
}
