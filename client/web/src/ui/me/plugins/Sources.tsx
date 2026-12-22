import type { ImportedPlugin, MarketSource } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ArrowLeft, Globe, PackagePlus, RefreshCw, TriangleAlert } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { LOCALE } from "../../../core/constants";
import { dropImport, listSources, refreshSources, removeSource } from "../../../core/plugin-sources";
import { setSourceTrust } from "../../../core/plugins";
import { KitConfirm, KitError, KitLoading, KitNotice, KitQuiet, KitRow } from "../../kit";
import { MenuRow, MoreMenu, SettingsGroup, errText } from "../../project/parts";
import { AddSourceDialog, type AddKind } from "./AddSource";

// 市场源 (#167, 对照安卓 MarketSourcesPage, 管理员): 官方源在最前; 组标题的加号开一个弹层, 菜单选加市场源或导入单个插件 (#118);
// 排法对齐 hxoa 面板 (#925 第三片): 页头 h1 + 一行说明, 右上刷新, 列表取不到 KitError + 重试, 源拉取失败是行上的标签
type Trust = "off" | "on" | "major";
const TRUST_CHOICES = [
  { value: "off", label: "不信任", hint: "新版逐个手动放行" },
  { value: "on", label: "信任, 不含大版本", hint: "已放行插件的新版自动放行, 提权照样拦下" },
  { value: "major", label: "信任, 含大版本", hint: "主版本号变了也自动放行" },
] as const;
const trustOf = (s: MarketSource): Trust => (!s.trust ? "off" : s.trust.major ? "major" : "on");
const time = (at: number) => new Date(at).toLocaleString(LOCALE);

function stateOf(s: MarketSource): string {
  if (s.error) return s.error;
  const skipped = s.skipped?.length ? `, 跳过 ${s.skipped.join("; ")}` : "";
  return s.at ? `${s.count ?? 0} 个插件, ${time(s.at)} 拉取${skipped}` : "还没拉取";
}

type Drop = { kind: "source"; s: MarketSource } | { kind: "import"; p: ImportedPlugin };

export function Sources({ onBack }: { onBack: () => void }) {
  const [list, setList] = useState<MarketSource[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<AddKind | null>(null);
  const [dropping, setDropping] = useState<Drop | null>(null);
  const load = () =>
    void listSources().then(
      (r) => (setList(r), setErr("")),
      (e) => setErr(errText(e)),
    );
  useEffect(load, []);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      kitToast.error(errText(e));
    } finally {
      load();
      setBusy(false);
    }
  };
  const sources = list?.filter((s) => !s.local) ?? [];
  const imports = list?.find((s) => s.local);
  return (
    <div className="grid gap-5">
      <Button size="sm" variant="ghost" className="justify-self-start" onClick={onBack}>
        <ArrowLeft />
        插件
      </Button>
      <header className="flex flex-wrap items-start gap-3">
        <div className="grid min-w-0 flex-1 gap-2">
          <h1 className="text-xl font-semibold tracking-tight">市场源与导入</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            市场源填 GitHub 仓库或目录链接 (根目录或 plugins/ 下有 index.json), 私有仓库由主人添加并用主人的 GitHub 授权读取; 不想建源时可以导入单个插件。第三方与导入的插件都要逐个放行, 不能用官方命名空间, 不能带服务端代码。
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={busy || !list} onClick={() => void run(refreshSources)}>
          <RefreshCw />
          立即刷新全部
        </Button>
      </header>
      {err && !list && <KitError title="市场源没取到" reason={err} onRetry={load} />}
      {err && list && (
        <KitNotice tone="danger" icon={<TriangleAlert />}>
          {err}
        </KitNotice>
      )}
      {!list && !err && <KitLoading rows={4} />}
      {list && (
        <>
      <SettingsGroup title="市场源" icon={<Globe />} count={sources.length} add={{ label: "添加市场源或导入插件", onClick: () => setAdding("source") }}>
        {sources.map((s) => (
          <Fragment key={s.id}>
            <KitRow size="sm" lines={1}
              title={s.name}
              sub={stateOf(s)}
              badges={s.error ? [{ text: "拉取失败", tone: "danger" }] : undefined}
              value={s.official ? <Badge variant="secondary">官方</Badge> : s.private ? <Badge variant="secondary">私有</Badge> : <span className="max-w-56 truncate text-xs text-muted-foreground">{s.link}</span>}
              actions={!s.official && <MoreMenu items={[{ label: "移除", danger: true, onSelect: () => setDropping({ kind: "source", s }) }]} />}
            />
            {s.private && (
              <MenuRow
                title={`信任 ${s.name} 全部插件`}
                sub="已放行插件出新版时自动放行; 要新权限, 新服务, 新 Agent 时照样拦下通知你"
                value={trustOf(s)}
                choices={TRUST_CHOICES}
                disabled={busy}
                onPick={(v) =>
                  void run(async () => {
                    const r = await setSourceTrust(s.id, v !== "off", v === "major");
                    const n = r?.results.filter((e) => e.result === "allowed").length ?? 0;
                    if (n) kitToast(`已自动放行 ${n} 个插件的新版`);
                  })
                }
              />
            )}
          </Fragment>
        ))}
      </SettingsGroup>
      <SettingsGroup title="本地导入" icon={<PackagePlus />} count={imports?.imports?.length ?? 0} add={{ label: "导入插件", onClick: () => setAdding("link") }}>
        {imports?.imports?.length ? (
          imports.imports.map((p) => (
            <KitRow size="sm" lines={1}
              key={p.id}
              title={p.name}
              sub={`${p.id} · ${time(p.at)} 导入${p.link ? ` · ${p.link}` : ""}`}
              value={<Badge variant="secondary">{p.version}</Badge>}
              actions={<MoreMenu items={[{ label: "移除", danger: true, onSelect: () => setDropping({ kind: "import", p }) }]} />}
            />
          ))
        ) : (
          <KitQuiet icon={<PackagePlus />} hint="给插件目录链接, 或粘贴 plugin.json 与提示词; 点右上角加号开始。">
            还没有导入的插件
          </KitQuiet>
        )}
      </SettingsGroup>
        </>
      )}
      <AddSourceDialog open={adding !== null} kind={adding ?? "source"} onOpenChange={(o) => !o && setAdding(null)} onDone={(text) => (kitToast(text), load())} />
      <KitConfirm
        open={dropping !== null}
        onOpenChange={(o) => !o && setDropping(null)}
        title={dropping?.kind === "source" ? `移除市场源 ${dropping.s.name}?` : `移除导入的 ${dropping?.p.name ?? ""}?`}
        description={dropping?.kind === "source" ? "它的插件从市场里消失; 已放行的保留放行时的快照, 可以撤销或卸载。" : "它从市场里消失; 已放行的保留放行时的快照, 可以撤销或卸载。"}
        danger
        action="移除"
        onConfirm={() => (dropping ? run(() => (dropping.kind === "source" ? removeSource(dropping.s.id) : dropImport(dropping.p.id))) : undefined)}
      />
    </div>
  );
}
