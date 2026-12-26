import { HXOA_GRANT_TEXT, HXOA_PAGE_MOUNT, hxoaCandLine, hxoaOrderLine, type HxoaAgentWsItem, type HxoaAgentWsRead } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Switch } from "@hx/ui/ui/switch";
import { FolderGit2 } from "lucide-react";
import { useEffect, useState } from "react";
import { link } from "../../app/router";
import * as hx from "../../core/hxoa";
import { type KitBadge, KitError, KitLoading, KitNotice, KitRow, KitRowGroup, KitSection } from "../kit";
import { KitCopy, kitToast } from "../kit/feedback";

type Props = { gateway: string; accountId: string; agent: string; onPrompt: (prompt: string) => void; onLeave?: () => void };
// 面板只认 "读 / 存" 两个函数: 对话页浮窗按网关账号, 群资料的 Agent 管理弹层按一把令牌 (#1692)
type Source = { key: string; read: () => Promise<HxoaAgentWsRead>; set: (keys: string[]) => Promise<HxoaAgentWsRead> };
type PanelProps = { src: Source; agent?: string; onPrompt?: (prompt: string) => void; onLeave?: () => void };
const accountSource = (gateway: string, accountId: string): Source => ({ key: `${gateway}\n${accountId}`, read: () => hx.agentWsRead(gateway, accountId), set: (keys) => hx.agentWsSet(gateway, accountId, keys) });

// hxoa 插件没启用 (403 / 404) 或一台在线的接入都没有时不显示入口
function useHxoaOnline(): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    void hx.hxoaConns().then((c) => setHas(c.some((x) => x.hello)), () => setHas(false));
  }, []);
  return has;
}

// 云 Agent 对话页输入框下的 "工作区" 浮窗 (#749 切片 2, 切点 ui.cloudagent.hxoa.grant): 给这个账号接入的 Agent 勾选授权哪些逻辑工作区 (同一仓库在几台机器上合成一项),
// 与映射取并集, 取消即收回各台的连接令牌; 再把 "用 hxaioa workspaces 取连接" 的引导放进输入框。不再在这里选机器建令牌
export function HxoaLink(p: Props) {
  const has = useHxoaOnline();
  const [open, setOpen] = useState(false);
  if (!has) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost" data-hxoa-grant="">
          <FolderGit2 />
          {HXOA_GRANT_TEXT.button}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="max-h-[70vh] w-[28rem] overflow-y-auto p-3">
        {open && <Panel src={accountSource(p.gateway, p.accountId)} agent={p.agent} onPrompt={(t) => (p.onPrompt(t), setOpen(false))} onLeave={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

/** 群资料 Agent 管理弹层里的 "工作区" 段 (#1692, 切点 ui.chat.bot.hxoa.grant): 颁发人给这一把令牌补授, 桥接进来没接账号的也能勾; 与浮窗同一个面板。 */
export function HxoaGrantSection({ grantId }: { grantId: string }) {
  const has = useHxoaOnline();
  if (!has) return null;
  const src: Source = { key: grantId, read: () => hx.grantWsRead(grantId), set: (keys) => hx.grantWsSet(grantId, keys) };
  return (
    <KitSection title={HXOA_GRANT_TEXT.sectionTitle} summary={HXOA_GRANT_TEXT.sectionSub}>
      <Panel src={src} />
    </KitSection>
  );
}

function Panel({ src, agent, onPrompt, onLeave }: PanelProps) {
  const [data, setData] = useState<HxoaAgentWsRead | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [busy, setBusy] = useState("");
  const load = () => src.read().then((d) => (setData(d), setLoadErr("")), (e: unknown) => setLoadErr(e instanceof Error ? e.message : String(e)));
  useEffect(() => void load(), [src.key]);
  if (!data) return loadErr ? <KitError title={HXOA_GRANT_TEXT.loadFail} reason={loadErr} onRetry={() => (setLoadErr(""), void load())}>{HXOA_GRANT_TEXT.loadFix}</KitError> : <KitLoading />;
  // 乐观勾选: 先改界面, 存失败回滚并说原因 (feedback.md)
  const toggle = async (w: HxoaAgentWsItem, on: boolean) => {
    const before = data;
    const keys = data.workspaces.filter((x) => (x.key === w.key ? on : x.on)).map((x) => x.key);
    setData({ ...data, workspaces: data.workspaces.map((x) => (x.key === w.key ? { ...x, on } : x)) });
    setBusy(w.key);
    try {
      setData(await src.set(keys));
      kitToast.success(on ? HXOA_GRANT_TEXT.granted(w.name) : HXOA_GRANT_TEXT.revoked(w.name));
    } catch (e) {
      setData(before);
      kitToast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };
  const title = agent ? <span className="text-sm font-semibold">{HXOA_GRANT_TEXT.title(agent)}</span> : null;
  // 账号还没接入过 (没有外接令牌): 无从授权, 只给接入提示
  if (!data.grants.length)
    return (
      <div className="flex flex-col gap-3">
        {title}
        <KitNotice tone="warning" title={HXOA_GRANT_TEXT.noGrantTitle}>{HXOA_GRANT_TEXT.noGrant}</KitNotice>
      </div>
    );
  const any = data.workspaces.some((w) => w.on || w.mapped);
  return (
    <div className="flex flex-col gap-3">
      {title}
      <KitRowGroup empty={HXOA_GRANT_TEXT.empty}>
        {data.workspaces.map((w) => (
          <WsRow key={w.key} w={w} disabled={!!busy} onToggle={(on) => void toggle(w, on)} />
        ))}
      </KitRowGroup>
      <KitSection title={HXOA_GRANT_TEXT.orderTitle}>
        <KitRowGroup empty={false}>
          <KitRow size="sm" title={hxoaOrderLine(data.order)} sub={HXOA_GRANT_TEXT.orderSub} attrs={{ "data-hxoa-order": "" }} href={link("plugins", "_page", HXOA_PAGE_MOUNT)} onOpen={onLeave} />
        </KitRowGroup>
      </KitSection>
      {/* 引导只在对话页浮窗给 (放进输入框); 管理弹层里 Agent 自己 hxaioa workspaces 就能取到 */}
      {any && onPrompt && (
        <div className="flex flex-col gap-2">
          <KitCopy field title={HXOA_GRANT_TEXT.guideTitle} value={data.guide} multiline maxHeight={140} />
          <div className="flex justify-end">
            <Button size="xs" variant="outline" onClick={() => onPrompt(data.guide)} data-hxoa-put="">
              {HXOA_GRANT_TEXT.put}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 一个逻辑工作区: 名字, 各台候选与在线 (按机器顺序); 授权了才写现在连哪台; 经映射的不给开关 (改映射去设置), 只标 "经映射"。 */
function WsRow({ w, disabled, onToggle }: { w: HxoaAgentWsItem; disabled: boolean; onToggle: (on: boolean) => void }) {
  const badges: KitBadge[] = w.mapped ? [{ text: HXOA_GRANT_TEXT.mapped, tone: "primary" }] : [];
  const granted = w.on || w.mapped;
  return (
    <KitRow
      title={w.name}
      sub={hxoaCandLine(w.candidates)}
      value={granted ? HXOA_GRANT_TEXT.pick(w.pick.host, w.pick.online) : undefined}
      tone={w.pick.online ? "success" : "muted"}
      badges={badges}
      lines={2}
      attrs={{ "data-hxoa-ws": w.key }}
      actions={w.mapped ? undefined : <Switch size="sm" checked={w.on} disabled={disabled} onCheckedChange={onToggle} aria-label={HXOA_GRANT_TEXT.switchLabel(w.name)} />}
    />
  );
}
