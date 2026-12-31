import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Switch } from "@hx/ui/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import type { PluginInstalled } from "@hx-aioa/protocol";
import { ArrowLeft, Download, Ellipsis, FileText, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState, type MouseEvent } from "react";
import { KitCopy, kitToast } from "../../kit/feedback";
import * as plugins from "../../../core/plugins";
import { Markdown } from "@hx/ui/agent";
import { errText } from "../parts";
import { DETAIL_TABS, tabCounts, type DetailTab } from "./detail-model";
import { AgentInfo, MountsTab, Note, PermsTab } from "./detail-parts";
import { canToggle } from "./list-model";
import { usePluginToggle, type Toggle } from "./Market";
import { stateOf } from "./parts";
import { SettingsTab, useSettingsItems } from "./Settings";
import { Facets, Gallery, ShowHead, Tags, ThemePreviews } from "./Showcase";
import { KitBlock, KitConfirm, KitError, KitLoading, KitNotice, KitQuiet } from "../../kit";

// 插件详情 (切点 ui.plugins.detail, W6; 对照安卓 PluginDetailPage 与 v4 原型): 页头 (图标, 名字, 元信息, 主操作, ⋯) + 页签 概览 / 挂载点 / 权限 / 设置;
// 主操作: 能拨的给开关 (拨完可撤销), 带 Agent 没装的给 安装, 没放行的给管理员 放行; 装好后的一句话接入只显示一次
type Props = {
  id: string;
  onBack?: () => void;
  onChanged: () => void;
  // 列表页传进来的开关 (同一份撤销提示与本地乐观); 单独打开时用自己的
  toggle?: Toggle;
  onMenu?: (p: plugins.PluginItem) => (e: MouseEvent) => void;
  tab?: DetailTab;
  // 列表页的变更计数: 列表里拨了开关也重取
  rev?: number;
};

export function Detail({ id, onBack, onChanged, toggle: outer, onMenu, tab: initialTab, rev: outerRev = 0 }: Props) {
  const [d, setD] = useState<plugins.Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 一句话里带密钥, 只放内存, 离开页面就没了
  const [handoff, setHandoff] = useState<PluginInstalled | null>(null);
  const [risky, setRisky] = useState(false);
  const [tab, setTab] = useState<DetailTab>(initialTab ?? "overview");
  const [rev, bump] = plugins.usePluginRev();
  const own = usePluginToggle({ onChanged: () => (onChanged(), bump()) });
  const toggle = outer ?? own.toggle;
  const usable = Boolean(d && (d.installed || d.allowed) && !d.foreign);
  const [settings, setSettings] = useSettingsItems(id, usable);
  useEffect(() => {
    plugins.detail(id).then(
      (x) => (setD(x), setError(null)),
      (e) => setError(errText(e)),
    );
  }, [id, rev, outerRev]);
  useEffect(() => setTab(initialTab ?? "overview"), [id, initialTab]);
  const perform = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      onChanged();
      bump();
    } catch (e) {
      kitToast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const back = onBack && (
    <Button size="sm" variant="ghost" className="self-start lg:hidden" onClick={onBack}>
      <ArrowLeft />
      插件
    </Button>
  );
  if (!d)
    return (
      <div className="grid gap-5">
        {back}
        {error ? <KitError title="插件详情没取到" reason={error} onRetry={bump} /> : <KitLoading height={192} />}
      </div>
    );

  const e = d.manifest;
  const { allowed, installed } = d;
  const owner = d.owner !== false;
  const agent = Boolean((e as { agent?: unknown }).agent);
  const item = { ...e, installed, allowed, facets: d.facets, ...(d.enabled ? { enabled: true as const } : {}), ...(d.foreign ? { foreign: true as const } : {}) } as plugins.PluginItem;
  const ver = plugins.outdated(item) ? `已装 v${installed?.version}, 已放行 v${allowed?.version}` : allowed ? `v${allowed.version}` : `v${e.version}, 待放行`;
  const allowAct = () => (d.risky.length ? setRisky(true) : void perform(() => plugins.allow(id, d.digest)));
  const counts = tabCounts(e, settings?.length ?? 0);
  const onToggle = (on: boolean) => toggle({ id, name: e.name, themes: d.themes }, on, d.risky);

  return (
    <div data-plugin-detail={id} className="flex min-w-0 flex-col gap-5">
      {back}
      <ShowHead d={d} ver={ver} action={<HeadAction d={d} item={item} owner={owner} agent={agent} busy={busy} onToggle={onToggle} onInstall={() => void perform(async () => (setHandoff(await plugins.install(id)), setTab("settings")))} onAllow={allowAct} onMenu={onMenu?.(item)} />} />
      {error && (
        <KitNotice tone="danger" icon={<TriangleAlert />}>
          {error}
        </KitNotice>
      )}
      {handoff && (
        <KitBlock title="发给你的 Agent">
          <KitCopy field value={handoff.prompt} multiline data-plugin-line="" />
        </KitBlock>
      )}
      <Tabs value={tab} onValueChange={(v) => setTab(v as DetailTab)} className="gap-4">
        <TabsList variant="line" className="w-full justify-start overflow-x-auto">
          {(Object.keys(DETAIL_TABS) as DetailTab[]).map((t) => (
            <TabsTrigger key={t} value={t} data-detail-tab={t} className="flex-none gap-1.5">
              {DETAIL_TABS[t]}
              {counts[t] !== null && <span className="text-xs tabular-nums text-muted-foreground">{counts[t]}</span>}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview" className="flex flex-col gap-5">
          <Tags d={d} />
          {d.source && <Note>来自第三方市场源 {d.source}, 内容由源的作者维护, 放行前看清它要的权限。</Note>}
          {d.gone && <Note>市场里已经没有这个插件, 这里是放行时存下的版本, 可以撤销或卸载。</Note>}
          <ThemePreviews themes={d.themes} />
          <Gallery shots={d.gallery ?? []} />
          <AgentInfo d={d} />
          <Facets d={d} />
          <KitBlock title="介绍" icon={<FileText />}>
            {!d.readme.trim() ? (
              <KitQuiet icon={<FileText />}>作者还没写介绍。</KitQuiet>
            ) : d.readmeType === "html" ? (
              <iframe title={`${e.name} 介绍`} sandbox="" srcDoc={d.readme} className="h-[60vh] w-full rounded-md bg-white" />
            ) : (
              <Markdown>{d.readme}</Markdown>
            )}
          </KitBlock>
        </TabsContent>
        <TabsContent value="mounts">
          <MountsTab d={d} />
        </TabsContent>
        <TabsContent value="perms">
          <PermsTab d={d} item={item} busy={busy} onAllow={allowAct} onChanged={() => (onChanged(), bump())} />
        </TabsContent>
        <TabsContent value="settings">
          <SettingsTab d={d} item={item} busy={busy} perform={perform} setHandoff={setHandoff} settings={settings} setSettings={setSettings} onBack={onBack ?? (() => undefined)} />
        </TabsContent>
      </Tabs>
      {risky && (
        <KitConfirm
          open
          onOpenChange={(o) => !o && setRisky(false)}
          title={`放行 ${e.name}?`}
          description={`它要这些高危权限: ${d.risky.join(", ")}。确认你信任它。`}
          danger
          action="放行"
          onConfirm={() => perform(() => plugins.allow(id, d.digest)).then(() => setRisky(false))}
        />
      )}
      {!outer && own.node}
    </div>
  );
}

type HeadProps = { d: plugins.Detail; item: plugins.PluginItem; owner: boolean; agent: boolean; busy: boolean; onToggle: (on: boolean) => void; onInstall: () => void; onAllow: () => void; onMenu?: (e: MouseEvent) => void };

/** 页头右侧: 开关 / 安装 / 放行 其中一个, 没有可做的给状态标签; 再接 ⋯ (与列表右键同一份菜单) */
function HeadAction({ d, item, owner, agent, busy, onToggle, onInstall, onAllow, onMenu }: HeadProps) {
  const s = stateOf(item);
  const devPlugin = Boolean(d.allowed?.dev);
  let main = s ? (
    <Badge variant="outline" dot={s.dot}>
      {s.text}
    </Badge>
  ) : null;
  if (canToggle(item, owner, agent))
    main = (
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        {d.enabled ? "已启用" : "未启用"}
        <Switch aria-label="在我的账号启用" data-plugin-switch="" checked={d.enabled} disabled={busy} onCheckedChange={onToggle} />
      </label>
    );
  else if (owner && agent && d.allowed && !d.installed && !devPlugin && !d.foreign)
    main = (
      <Button size="sm" disabled={busy} onClick={onInstall}>
        <Download />
        {busy ? "安装中" : "安装"}
      </Button>
    );
  else if (d.admin && !d.allowed && !devPlugin && !d.foreign)
    main = (
      <Button size="sm" disabled={busy} onClick={onAllow}>
        <ShieldCheck />
        放行
      </Button>
    );
  return (
    <>
      {main}
      {onMenu && (
        <Button size="icon-sm" variant="ghost" aria-label="更多操作" onClick={onMenu}>
          <Ellipsis />
        </Button>
      )}
    </>
  );
}
