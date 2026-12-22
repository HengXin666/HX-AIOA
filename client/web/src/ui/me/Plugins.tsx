import { Card } from "@hx/ui/ui/card";
import { Switch } from "@hx/ui/ui/switch";
import { FlaskConical, Globe, Puzzle, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import * as plugins from "../../core/plugins";
import { Detail } from "./plugins/Detail";
import { Sources } from "./plugins/Sources";
import { MarketGrid, MarketEmpty } from "./plugins/Market";
import { usePluginMenu } from "./plugins/PluginMenu";
import { errText } from "./parts";
import { KitError, KitLoading, KitNotice, KitRow, KitRowGroup } from "../kit";

// 插件市场 (#167, #203, 对照安卓 settings/PluginsPage): 页头 + 搜索与筛选 + 卡片网格 + 设置行, 点开进详情; 排法对齐 hxoa 面板 (#925)
export default function Plugins() {
  const [open, setOpen] = useState<string | null>(null);
  const [sources, setSources] = useState(false);
  const [market, setMarket] = useState<Awaited<ReturnType<typeof plugins.list>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dev, setDev] = useState<boolean | null>(null);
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
  // 卡片右键菜单 (放行, 启用, 信任等), 不用进详情页
  const menu = usePluginMenu({ admin: Boolean(market?.admin), owner: market?.owner === true, onOpen: setOpen, onChanged: bump });
  if (sources) return <Sources onBack={() => (setSources(false), bump())} />;
  if (open) return <Detail id={open} onBack={() => setOpen(null)} onChanged={bump} />;

  const items = market?.plugins ?? [];
  const toggleDev = (on: boolean) =>
    void plugins.setDevMode(on).then(
      () => (setDev(on), bump()),
      (e) => kitToast.error(errText(e)),
    );
  return (
    <div className="grid gap-5">
      <header className="grid gap-2">
        <h1 className="text-xl font-semibold tracking-tight">插件市场</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">一个插件打包一种玩法: 一个群, 一个 Agent, 一个工作台面板, 数据归启用它的账号; 不在浏览器里运行代码, Agent 由你的机器或云端来跑。</p>
      </header>
      {market && error && (
        <KitNotice tone="danger" icon={<TriangleAlert />}>
          {error}
        </KitNotice>
      )}
      {!market && error && <KitError title="插件市场没取到" reason={error} onRetry={bump} />}
      {!market && !error && <KitLoading height={160} />}
      {market && !items.length && <MarketEmpty icon={<Puzzle />} title="市场里还没有插件" hint={market.admin ? "在下面的 市场源与导入 里加仓库或导入插件。" : "管理员加了市场源后, 插件会出现在这里。"} />}
      {items.length > 0 && <MarketGrid items={items} admin={Boolean(market?.admin)} owner={market?.owner !== false} onOpen={setOpen} onMenu={menu.open} />}
      {menu.node}
      {(market?.admin || dev !== null) && (
        <section className="grid gap-2">
          <h2 className="px-1 text-sm font-medium">设置</h2>
          <Card className="gap-0 px-2 py-1">
            <KitRowGroup inset={false}>
              {market?.admin && <KitRow icon media={<Globe />} title="市场源与导入" sub="加别的 GitHub 仓库作为市场, 或导入单个插件 (链接或粘贴清单)。第三方与导入的插件同样要逐个放行, 不能用官方命名空间, 不能带服务端代码; 私有源可以整源信任。" lines={3} onOpen={() => setSources(true)} />}
              {dev !== null && <KitRow icon media={<FlaskConical />} title="开发模式" sub="只在你自己的账号上试本地插件, 别人看不到。用 tools/plugin-dev.mjs 把插件目录传上来; 关掉时开发插件全部撤掉。" lines={3} actions={<Switch aria-label="开发模式" checked={dev} onCheckedChange={toggleDev} />} />}
            </KitRowGroup>
          </Card>
        </section>
      )}
    </div>
  );
}
