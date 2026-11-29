import type { CloudAccount, CloudAccountList, CloudAccountQuota, CloudAgentGateway, CloudAgentGroup, CloudAgentStreamEvent, CloudRun, SpaceWithState } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@hx/ui/ui/sheet";
import { Bot, Plus, RefreshCw, Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLayout, useVisible } from "../../app/hooks";
import { ApiError } from "../../core/auth";
import * as ca from "../../core/cloud-agent";
import { spaceIcon } from "../../core/spaces";
import { EmptyState, PageHeader, TwoPane } from "../kit/Panes";
import { NavIcon } from "../shell/NavIcon";
import { AccountInfo } from "./AccountInfo";
import { type AccountActions, AccountList, RunList } from "./AccountList";
import { CA_HIDDEN_STATUS, CA_QUOTA_POLL_MS, CA_RUNS_POLL_MS, STORAGE_CA_ACCOUNT, STORAGE_CA_GATEWAY, TXT_CA_ADD, TXT_CA_EMPTY, TXT_CA_MANAGE, TXT_CA_PICK } from "./constants";
import { Conversation } from "./Conversation";
import { Gateways } from "./Gateways";
import { useCloudStream } from "./stream";
import { TextDialog } from "./TextDialog";
import { err } from "./util";

type Ask = { kind: "rename"; account: CloudAccount } | { kind: "group"; group?: CloudAgentGroup } | { kind: "drop"; group: CloudAgentGroup };
const ASIDE_WIDTH = 300;

// 云 Agent 插件空间整页 (#187, 组件类型 cloud_agent), 对齐云端的三栏: 左栏账号 (分组, 邮箱, 剩余额度, 进行中),
// 中间是账号的聊天 / 项目对话, 右栏是这个账号的额度与出口 IP。名称与分组写回云端, 本地不存
export function CloudAgentSpace({ space, back }: { space: SpaceWithState; back?: () => void }) {
  const layout = useLayout();
  const visible = useVisible();
  const [gws, setGws] = useState<CloudAgentGateway[] | null>(null);
  const [off, setOff] = useState(false);
  const [gw, setGw] = useState(() => localStorage.getItem(STORAGE_CA_GATEWAY) ?? "");
  const [list, setList] = useState<CloudAccountList | null>(null);
  const [quotas, setQuotas] = useState<Record<string, CloudAccountQuota | null>>({});
  const [runs, setRuns] = useState<CloudRun[]>([]);
  const [picked, setPicked] = useState(() => localStorage.getItem(STORAGE_CA_ACCOUNT) ?? "");
  const [session, setSession] = useState("");
  const [evt, setEvt] = useState<CloudAgentStreamEvent | null>(null);
  const [manage, setManage] = useState<"" | "list" | "add">("");
  const [info, setInfo] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const account = list?.accounts.find((a) => a.id === picked) ?? null;

  const pickGw = (id: string) => {
    setGw(id);
    localStorage.setItem(STORAGE_CA_GATEWAY, id);
  };
  const pick = (id: string, projectId = "") => {
    setPicked(id);
    setSession(projectId);
    localStorage.setItem(STORAGE_CA_ACCOUNT, id);
  };
  const loadGws = () =>
    void ca.caGateways().then(
      (l) => {
        setGws(l);
        if (!l.some((g) => g.id === gw)) pickGw(l[0]?.id ?? "");
      },
      (e) => (e instanceof ApiError && CA_HIDDEN_STATUS.includes(e.status) ? setOff(true) : (setGws([]), err(e))),
    );
  const loadList = () => void (gw && ca.caAccounts(gw).then(setList, (e) => (setList({ groups: [], accounts: [] }), err(e))));
  const loadRuns = () => void (gw && ca.caRuns(gw).then(setRuns, () => undefined));
  // 侧栏徽标: 进页面取一次全部账号的额度; 之后只刷新选中的账号
  const loadAllQuota = () =>
    void (gw && ca.caQuota(gw).then((r) => setQuotas(Object.fromEntries(r.accounts.filter((a) => a.accountId).map((a) => [a.accountId, a]))), () => undefined));
  const loadQuota = (id = picked) => void (gw && id && ca.caAccountQuota(gw, id).then((q) => setQuotas((m) => ({ ...m, [id]: q })), () => setQuotas((m) => ({ ...m, [id]: null }))));

  const stream = useCloudStream(gw, (e) => {
    setEvt(e);
    if (e.type === "message") loadRuns();
  });

  useEffect(loadGws, []);
  useEffect(() => {
    setList(null);
    setQuotas({});
    setRuns([]);
    loadList();
    loadAllQuota();
    loadRuns();
  }, [gw]);
  useEffect(() => {
    if (picked) loadQuota(picked);
  }, [gw, picked]);
  useEffect(() => {
    if (!visible || !gw) return;
    const a = setInterval(loadRuns, CA_RUNS_POLL_MS);
    const b = setInterval(() => loadQuota(), CA_QUOTA_POLL_MS);
    return () => (clearInterval(a), clearInterval(b));
  }, [visible, gw, picked]);

  const write = async (p: Promise<unknown>) => {
    try {
      await p;
      loadList();
    } catch (e) {
      err(e);
      throw e;
    }
  };
  const act: AccountActions = {
    rename: (a) => setAsk({ kind: "rename", account: a }),
    move: (a, groupId) => void write(ca.caPatchAccount(gw, a.id, { groupId })).catch(() => undefined),
    pin: (a, pinned) => void write(ca.caPatchAccount(gw, a.id, { pinned })).catch(() => undefined),
    addGroup: () => setAsk({ kind: "group" }),
    renameGroup: (g) => setAsk({ kind: "group", group: g }),
    dropGroup: (g) => setAsk({ kind: "drop", group: g }),
  };
  const openRun = (r: CloudRun) => r.accountId && pick(r.accountId, r.projectId ?? "");

  const current = gws?.find((g) => g.id === gw);
  if (off) return <EmptyState>云 Agent 网关插件还没启用, 在 "我的 · 插件" 里启用后再来。</EmptyState>;
  const title = (
    <span className="flex items-center gap-2">
      <NavIcon icon={spaceIcon(space)} fallback={Bot} />
      {space.title}
    </span>
  );
  const actions = (
    <>
      <Button size="icon-sm" variant="ghost" aria-label="刷新" onClick={() => (loadGws(), loadList(), loadAllQuota(), loadRuns())}>
        <RefreshCw />
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setManage("list")}>
        <Settings2 />
        {TXT_CA_MANAGE}
      </Button>
    </>
  );
  const side = (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      {gws && gws.length > 1 && (
        <Select value={gw} onValueChange={pickGw}>
          <SelectTrigger size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {gws.map((g) => (
              <SelectItem key={g.id} value={g.id}>
                {g.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {list && <RunList runs={runs} list={list} onOpen={openRun} />}
      {list ? <AccountList list={list} quotas={quotas} runs={runs} picked={picked} onPick={(a) => pick(a.id)} act={act} /> : <p className="text-xs text-muted-foreground">加载中</p>}
    </div>
  );
  const infoPane = account && <AccountInfo gateway={gw} account={account} quota={quotas[account.id]} onRefreshQuota={() => loadQuota(account.id)} runs={runs} onOpenRun={openRun} />;
  const wide = layout === "wide";
  const body =
    gws === null ? (
      <EmptyState>加载中</EmptyState>
    ) : gws.length === 0 ? (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
        {TXT_CA_EMPTY}
        <Button size="sm" onClick={() => setManage("add")}>
          <Plus />
          {TXT_CA_ADD}
        </Button>
      </div>
    ) : (
      <TwoPane
        layout={layout}
        showDetail={Boolean(account)}
        list={side}
        aside={wide && infoPane ? <aside style={{ width: ASIDE_WIDTH }} className="flex shrink-0 flex-col border-l border-border">{infoPane}</aside> : undefined}
        detail={
          account ? (
            <Conversation
              gateway={gw}
              account={account}
              quota={quotas[account.id]}
              runs={runs}
              evt={evt}
              stream={stream}
              session={session}
              onSession={setSession}
              back={layout === "narrow" ? () => pick("") : undefined}
              onInfo={wide ? undefined : () => setInfo(true)}
              onSent={loadRuns}
              onSettled={() => (loadRuns(), loadQuota(account.id))}
            />
          ) : (
            <EmptyState>{TXT_CA_PICK}</EmptyState>
          )
        }
      />
    );

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      {!(layout === "narrow" && account) && <PageHeader back={back} title={title} sub={current?.base} actions={actions} />}
      <div className="flex min-h-0 flex-1">{body}</div>
      {manage && <Gateways adding={manage === "add"} onClose={() => setManage("")} onChanged={loadGws} />}
      {!wide && (
        <Sheet open={info && Boolean(account)} onOpenChange={setInfo}>
          <SheetContent side="right" className="w-[min(22rem,90vw)] p-0">
            <SheetHeader className="px-4 pt-4">
              <SheetTitle>账号信息</SheetTitle>
            </SheetHeader>
            {infoPane}
          </SheetContent>
        </Sheet>
      )}
      {ask?.kind === "rename" && <TextDialog title="账号改名" initial={ask.account.name} onSubmit={(v) => write(ca.caPatchAccount(gw, ask.account.id, { name: v }))} onClose={() => setAsk(null)} />}
      {ask?.kind === "group" && (
        <TextDialog
          title={ask.group ? "分组改名" : "新建分组"}
          initial={ask.group?.name}
          onSubmit={(v) => write(ask.group ? ca.caRenameGroup(gw, ask.group.id, v) : ca.caAddGroup(gw, v))}
          onClose={() => setAsk(null)}
        />
      )}
      {ask?.kind === "drop" && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setAsk(null)}
          title={`删除分组 ${ask.group.name}?`}
          description="只删空分组, 云端同步生效。"
          confirmLabel="删除"
          tone="destructive"
          onConfirm={() => write(ca.caDropGroup(gw, ask.group.id)).then(() => setAsk(null))}
        />
      )}
    </div>
  );
}

export const wholeCloudAgent = (s: SpaceWithState) => s.panels.flatMap((p) => p.items).some((it) => it.type === "cloud_agent");
