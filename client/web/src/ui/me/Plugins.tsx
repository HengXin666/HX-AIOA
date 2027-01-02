import { Switch } from "@hx/ui/ui/switch";
import { FlaskConical, Globe, Puzzle, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { kitToast } from "../kit/feedback";
import * as plugins from "../../core/plugins";
import { Detail } from "./plugins/Detail";
import { Sources } from "./plugins/Sources";
import { MarketEmpty, MarketList, usePluginToggle } from "./plugins/Market";
import { usePluginMenu } from "./plugins/PluginMenu";
import { EMPTY_FILTER, filterPlugins, type MarketFilter } from "./plugins/filter";
import { groupsOf, pickIn, tabCounts, tabOf, withEnabled, type MarketTab } from "./plugins/list-model";
import { marketArg } from "./plugins/theme-market";
import { errText } from "./parts";
import { KitError, KitLoading, KitNotice, KitRow, KitRowGroup } from "../kit";

// 插件页 (#167 #203 #925, W6 按 v4 原型重排; 对照安卓 settings/PluginsPage): 左边 已安装 / 发现 两个页签的列表 (切点 ui.plugins.list),
// 右边选中插件的详情 (切点 ui.plugins.detail, 页签 概览 / 挂载点 / 权限 / 设置); 窄屏先列表, 点一行进详情, 返回回列表
// 两栏的断点, 与下面的 lg: 类同 (Tailwind lg = 64rem)
const TWO_PANE = "(min-width: 64rem)";
const subscribe = (fn: () => void) => {
  const q = matchMedia(TWO_PANE);
  q.addEventListener("change", fn);
  return () => q.removeEventListener("change", fn);
};
const useTwoPane = () => useSyncExternalStore(subscribe, () => matchMedia(TWO_PANE).matches);

export default function Plugins({ arg }: { owner?: boolean; arg?: string }) {
  // #/me/plugins/_themes: 外观页 "去市场找主题" 进来, 打开主题筛选并落在 发现 (W3)
  const entry = marketArg(arg);
  const [open, setOpen] = useState<string | null>(entry.open);
  const [sources, setSources] = useState(false);
  const [market, setMarket] = useState<Awaited<ReturnType<typeof plugins.list>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dev, setDev] = useState<boolean | null>(null);
  const [tab, setTab] = useState<MarketTab | null>(entry.themes ? "discover" : null);
  const [filter, setFilter] = useState<MarketFilter>(entry.themes ? { ...EMPTY_FILTER, theme: true } : EMPTY_FILTER);
  // 本次会话里拨过开关的: 停用后仍留在 已安装 (已停用 一组), 撤销找得到
  const [sticky, setSticky] = useState<ReadonlySet<string>>(new Set());
  const [rev, bump] = plugins.usePluginRev();
  useEffect(() => {
    plugins.list().then(
      (m) => {
        setMarket(m);
        setError(m.error ?? null);
        if (m.admin)
          void plugins.devMode().then(
            (d) => setDev(d.on),
            () => undefined,
          );
      },
      (e) => setError(errText(e)),
    );
  }, [rev]);
  const owner = market?.owner !== false;
  const admin = Boolean(market?.admin);
  // 卡片右键菜单 (放行, 启用, 信任等), 不用进详情页; 详情页头的 ⋯ 也是它
  const menu = usePluginMenu({ admin, owner: market?.owner === true, onOpen: setOpen, onChanged: bump });
  const onSet = (id: string, on: boolean) => {
    setSticky((s) => new Set(s).add(id));
    setMarket((m) => (m ? { ...m, plugins: withEnabled(m.plugins, id, on) } : m));
  };
  const { toggle, node: confirm } = usePluginToggle({ onChanged: bump, onSet });

  const items = useMemo(() => market?.plugins ?? [], [market]);
  const counts = useMemo(() => tabCounts(items, sticky), [items, sticky]);
  // 带着插件 id 进来 (#/me/plugins/<id>) 落在它所在的页签; 否则没装过插件时默认落在 发现
  const opened = items.find((p) => p.id === open);
  const cur: MarketTab = tab ?? (opened ? tabOf(opened, sticky) : market && counts.installed === 0 ? "discover" : "installed");
  // 搜索与筛选两个页签都生效
  const shown = useMemo(() => filterPlugins(items, filter), [items, filter]);
  const groups = useMemo(() => groupsOf(shown, cur, sticky), [shown, cur, sticky]);
  const selected = pickIn(groups, open);
  // 窄屏没点开时列表上不标选中 (右边没有详情)
  const wide = useTwoPane();
  if (sources) return <Sources onBack={() => (setSources(false), bump())} />;

  const toggleDev = (on: boolean) =>
    void plugins.setDevMode(on).then(
      () => (setDev(on), bump()),
      (e) => kitToast.error(errText(e)),
    );
  const footer = (admin || dev !== null) && (
    <section className="flex flex-col gap-1 pt-2">
      <h3 className="px-1 text-xs text-muted-foreground">设置</h3>
      <KitRowGroup inset={false}>
        {admin && <KitRow size="sm" icon media={<Globe />} title="市场源与导入" sub="加别的 GitHub 仓库作为市场, 或导入单个插件 (链接或粘贴清单)。第三方与导入的插件同样要逐个放行, 不能用官方命名空间, 不能带服务端代码; 私有源可以整源信任。" lines={2} onOpen={() => setSources(true)} />}
        {dev !== null && <KitRow size="sm" icon media={<FlaskConical />} title="开发模式" sub="只在你自己的账号上试本地插件, 别人看不到。用 tools/plugin-dev.mjs 把插件目录传上来; 关掉时开发插件全部撤掉。" lines={2} actions={<Switch aria-label="开发模式" checked={dev} onCheckedChange={toggleDev} />} />}
      </KitRowGroup>
    </section>
  );
  const pick = (id: string) => setOpen(id);
  const switchTab = (t: MarketTab) => (setTab(t), setOpen(null));
  return (
    <div className="grid gap-4">
      {market && error && (
        <KitNotice tone="danger" icon={<TriangleAlert />}>
          {error}
        </KitNotice>
      )}
      {!market && error && <KitError title="插件市场没取到" reason={error} onRetry={bump} />}
      {!market && !error && <KitLoading height={160} />}
      {market && !items.length && <MarketEmpty icon={<Puzzle />} title="市场里还没有插件" hint={admin ? "在下面的 市场源与导入 里加仓库或导入插件。" : "管理员加了市场源后, 插件会出现在这里。"} />}
      {market && !items.length && footer}
      {items.length > 0 && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)]">
          {/* 窄屏: 没点开时只有列表, 点开后只有详情 (详情页头有返回) */}
          <div className={`min-w-0 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-5rem)] lg:overflow-y-auto lg:pr-1 ${open ? "hidden lg:block" : ""}`}>
            <MarketList groups={groups} tab={cur} counts={counts} onTab={switchTab} filter={filter} onFilter={setFilter} all={items} admin={admin} owner={owner} selected={wide || open ? selected : null} onOpen={pick} onMenu={menu.open} onToggle={toggle} sticky={sticky} footer={footer} />
          </div>
          <div className={`min-w-0 lg:border-l lg:border-border lg:pl-6 ${open ? "" : "hidden lg:block"}`}>{selected && <Detail key={selected} id={selected} rev={rev} onBack={() => setOpen(null)} onChanged={bump} toggle={toggle} onMenu={menu.open} />}</div>
        </div>
      )}
      {menu.node}
      {confirm}
    </div>
  );
}
