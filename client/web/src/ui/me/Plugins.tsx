import { Button } from "@hx/ui/ui/button";
import { Switch } from "@hx/ui/ui/switch";
import { Globe } from "lucide-react";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import * as plugins from "../../core/plugins";
import { useCached } from "../../core/cache";
import { Detail } from "./plugins/Detail";
import { Sources } from "./plugins/Sources";
import { MarketGrid } from "./plugins/Market";
import { usePluginMenu } from "./plugins/PluginMenu";
import { errText, Group } from "./parts";
import { KitLoading } from "../kit";

// 插件市场 (#167, #203, 对照安卓 settings/PluginsPage): 搜索 + 分类与分面筛选 + 卡片网格, 点开进详情
export default function Plugins() {
  const [open, setOpen] = useState<string | null>(null);
  const [sources, setSources] = useState(false);
  const [market, setMarket] = useCached<Awaited<ReturnType<typeof plugins.list>> | null>("plugins.market", null);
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
  return (
    <>
      <p className="px-1 text-sm text-muted-foreground">
        插件把一种玩法打包分发: 一个群, 一个 Agent (提示词), 一个工作台面板, 数据归启用它的账号。不在浏览器里运行代码, Agent 由你自己机器上的 agent harness 或云端来跑。
      </p>
      {error && <p className="px-1 text-sm text-destructive">{error}</p>}
      {!market && !error && <KitLoading height={160} />}
      {market && !items.length && !error && <p className="px-1 text-sm text-muted-foreground">市场里还没有插件。</p>}
      {market && items.length > 0 && <MarketGrid items={items} admin={Boolean(market.admin)} owner={market.owner !== false} onOpen={setOpen} onMenu={menu.open} />}
      {menu.node}
      {market?.admin && (
        <Group title="市场源与导入">
          <p className="text-xs text-muted-foreground">加别的 GitHub 仓库作为市场, 或导入单个插件 (链接或粘贴清单)。第三方与导入的插件同样要逐个放行, 不能用官方命名空间, 不能带服务端代码。私有源可以整源信任。</p>
          <Button size="sm" variant="outline" className="self-start" onClick={() => setSources(true)}>
            <Globe />
            管理市场源与导入
          </Button>
        </Group>
      )}
      {dev !== null && (
        <Group title="开发模式">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              开发模式
              <span className="block text-xs text-muted-foreground">只在你自己的账号上试本地插件, 别人看不到。用 tools/plugin-dev.mjs 把插件目录传上来; 关掉时开发插件全部撤掉。</span>
            </span>
            <Switch
              checked={dev}
              onCheckedChange={(on) =>
                void plugins.setDevMode(on).then(
                  () => (setDev(on), bump()),
                  (e) => kitToast.error(errText(e)),
                )
              }
            />
          </label>
        </Group>
      )}
    </>
  );
}
