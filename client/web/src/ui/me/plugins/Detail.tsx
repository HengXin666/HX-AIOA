import { Button } from "@hx/ui/ui/button";
import { Switch } from "@hx/ui/ui/switch";
import type { PluginInstalled } from "@hx-aioa/protocol";
import { ArrowLeft, FileText, MessageCircle, RefreshCw, ShieldCheck, ShieldOff, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { KitCopy, kitToast } from "../../kit/feedback";
import { link } from "../../../app/router";
import * as plugins from "../../../core/plugins";
import { Markdown } from "@hx/ui/agent";
import { errText } from "../parts";
import { GhAuth } from "./GhAuth";
import { ViewDiagFold } from "../../pview/Diag";
import { PluginSlot } from "../../pview/Slot";
import { PluginSettings } from "./Settings";
import { Trust } from "./Trust";
import { DefaultOn } from "./DefaultOn";
import { Act, Note } from "./detail-parts";
import { Facets, Gallery, ShowHead } from "./Showcase";
import { KitActions, KitBlock, KitConfirm, KitError, KitLoading, KitNotice, KitQuiet, KitRow, KitRowGroup } from "../../kit";

const GH_ID = "hengxin666.gh";

// 插件详情 (对照安卓 PluginDetailPage): 管理员放行, 启用开关或安装, 装好后的一句话接入 (只显示一次), 已安装管理, 介绍;
// 排法对齐 hxoa 面板 (#925 第二片): 页头 h1 + 元信息行, 每组一张 KitBlock 里放 KitRow, 卸载 / 撤销 / 撤掉单独放进危险操作块
export function Detail({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const [d, setD] = useState<plugins.Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 一句话里带密钥, 只放内存, 离开页面就没了
  const [handoff, setHandoff] = useState<PluginInstalled | null>(null);
  const [risky, setRisky] = useState<"allow" | "enable" | null>(null);
  const [rev, bump] = plugins.usePluginRev();
  useEffect(() => {
    plugins.detail(id).then(
      (x) => (setD(x), setError(null)),
      (e) => setError(errText(e)),
    );
  }, [id, rev]);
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
  const head = (
    <Button size="sm" variant="ghost" className="justify-self-start" onClick={onBack}>
      <ArrowLeft />
      插件
    </Button>
  );
  if (!d)
    return (
      <div className="grid gap-5">
        {head}
        {error ? <KitError title="插件详情没取到" reason={error} onRetry={bump} /> : <KitLoading height={192} />}
      </div>
    );

  const e = d.manifest;
  const allowed = d.allowed;
  const installed = d.installed;
  const agentless = !(e as { agent?: unknown }).agent;
  const owner = d.owner !== false;
  const item = { ...e, installed, allowed } as plugins.PluginItem;
  const ver = plugins.outdated(item) ? `已装 v${installed?.version}, 已放行 v${allowed?.version}` : allowed ? `v${allowed.version}` : `v${e.version}, 待放行`;
  const enable = (on: boolean) => (on && d.risky.length ? setRisky("enable") : void perform(() => plugins.setEnabled(id, on)));
  const allowAct = () => (d.risky.length ? setRisky("allow") : void perform(() => plugins.allow(id, d.digest)));
  const devPlugin = Boolean(allowed?.dev && d.admin);

  // 危险操作 (对照 hxoa 面板 border-destructive/30 区块): 撤掉开发插件, 撤销放行, 卸载; 各一行, 行尾按钮仍先二次确认
  const dangers: ReactNode[] = [];
  if (devPlugin)
    dangers.push(
      <KitRow
        key="drop"
        danger
        title="撤掉"
        sub={d.foreign ? "别的管理员在开发模式下装的本地插件, 只有开发者能用。" : "开发模式装的本地插件, 只有你看得到。重新上传即换版本。"}
        actions={
          <Act icon={<Trash2 />} danger disabled={busy} onClick={() => void perform(() => (d.foreign ? plugins.revoke(id) : plugins.devRemove(id))).then(onBack)}>
            撤掉
          </Act>
        }
      />,
    );
  if (!devPlugin && d.admin && allowed)
    dangers.push(
      <KitRow
        key="revoke"
        danger
        title="撤销放行"
        sub="所有账号一起停用, 已装的一并卸掉, 数据保留。"
        actions={
          <KitConfirm
            trigger={
              <Button size="sm" variant="outline" disabled={busy} className="text-destructive">
                <ShieldOff />
                撤销放行
              </Button>
            }
            title={`撤销放行 ${e.name}?`}
            description="所有账号一起停用, 已装的一并卸掉, 数据保留。"
            danger
            action="撤销"
            onConfirm={() => perform(() => plugins.revoke(id))}
          />
        }
      />,
    );
  const installedView = !d.foreign && (installed || allowed) && !(agentless || !owner) && installed;
  if (installedView)
    dangers.push(
      <KitRow
        key="uninstall"
        danger
        title="卸载"
        sub="作废 Agent 密钥, 移除工作台面板; 群消息与待办保留。"
        actions={
          <KitConfirm
            trigger={
              <Button size="sm" variant="outline" disabled={busy} className="text-destructive">
                <Trash2 />
                卸载
              </Button>
            }
            title={`卸载 ${e.name}?`}
            description="会作废它的 Agent 密钥并移除工作台面板。群里的消息和待办保留, 重新安装能接上。"
            danger
            action="卸载"
            onConfirm={() => perform(() => plugins.uninstall(id).then(() => setHandoff(null)))}
          />
        }
      />,
    );

  return (
    <div className="grid gap-5">
      {head}
      {/* 宽屏两栏: 左边展示与介绍, 右边管理与设置; 窄屏叠起来, 管理在介绍前面 */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5 lg:col-start-1 lg:row-start-1">
          <ShowHead d={d} ver={ver} />
          <Gallery shots={d.gallery ?? []} />
          {d.source && <Note>来自第三方市场源 {d.source}, 内容由源的作者维护, 放行前看清它要的权限。</Note>}
          {d.gone && <Note>市场里已经没有这个插件, 这里是放行时存下的版本, 可以撤销或卸载。</Note>}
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
        </div>
        <div className="flex min-w-0 flex-col gap-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <Facets d={d} />
          {devPlugin ? (
            <Note>{d.foreign ? "别人开发中: 别的管理员在开发模式下装的本地插件。" : "开发中: 开发模式装的本地插件, 只有你看得到。"}</Note>
          ) : (
            d.admin && (
              <KitBlock title="管理员" hint={allowed?.risky?.length ? `含高危权限: ${allowed.risky.join(", ")}` : "放行后所有账号都能自己启用"}>
                <KitRowGroup inset={false}>
                  {plugins.pending(item) ? (
                    <KitRow
                      title={allowed ? `放行新版 v${e.version}` : `放行 v${e.version}`}
                      sub="白名单里每个插件只有一个版本。"
                      actions={
                        <Act icon={<ShieldCheck />} disabled={busy} onClick={allowAct}>
                          放行
                        </Act>
                      }
                    />
                  ) : (
                    <KitRow title="已放行" sub="白名单里每个插件只有一个版本。" value={allowed ? `v${allowed.version}` : undefined} />
                  )}
                </KitRowGroup>
              </KitBlock>
            )
          )}
          {d.trustable && <Trust d={d} onChanged={() => (onChanged(), bump())} />}
          {d.trustable && <DefaultOn d={d} onChanged={() => (onChanged(), bump())} />}
          {d.foreign ? (
            <Note>这是别人的开发插件, 只能撤掉, 不能启用或安装。</Note>
          ) : !installed && !allowed ? (
            !d.admin && <Note>管理员还没放行这个插件, 放行后才能启用。</Note>
          ) : agentless || !owner ? (
            <KitBlock title="启用">
              <KitRowGroup inset={false}>
                <KitRow title="在我的账号启用" sub="停用时数据保留, 再启用即恢复。" actions={<Switch aria-label="在我的账号启用" checked={d.enabled} disabled={busy} onCheckedChange={enable} />} />
              </KitRowGroup>
            </KitBlock>
          ) : !installed ? (
            <KitBlock title="安装" hint="装好后给一句话, 整段发给你的 Agent 即可接入">
              <Button className="self-start" disabled={busy} onClick={() => void perform(async () => setHandoff(await plugins.install(id)))}>
                {busy ? "安装中" : "安装"}
              </Button>
            </KitBlock>
          ) : (
            <KitBlock title="已安装">
              <KitRowGroup inset={false}>
                {installed.channel && <KitRow icon media={<MessageCircle />} title="插件的群" value={installed.channel} href={link("chat", installed.channel)} />}
                <KitRow title="自动更新" sub="管理员放行新版后自动换上。群, 密钥, 待办都不变。" actions={<Switch aria-label="自动更新" checked={installed.auto !== false} onCheckedChange={(on) => void perform(() => plugins.setAuto(id, on))} />} />
              </KitRowGroup>
              <KitActions>
                <Act icon={<RefreshCw />} disabled={busy} onClick={() => void perform(() => plugins.update(id))}>
                  {plugins.outdated(item) ? `更新到 v${allowed?.version}` : "重新应用放行的版本"}
                </Act>
              </KitActions>
            </KitBlock>
          )}
          {id === GH_ID && d.enabled && <GhAuth />}
          {(installed || allowed) && !d.foreign && <PluginSettings id={id} />}
          {d.enabled && <PluginSlot slot="plugin.detail" plugin={id} />}
          {d.enabled && <ViewDiagFold plugin={id} />}
          {dangers.length > 0 && (
            <KitBlock title="危险操作" className="!border-destructive/30">
              <KitRowGroup inset={false}>{dangers}</KitRowGroup>
            </KitBlock>
          )}
        </div>
        <KitBlock title="介绍" icon={<FileText />} className="lg:col-start-1 lg:row-start-2">
          {!d.readme.trim() ? (
            <KitQuiet icon={<FileText />}>作者还没写介绍。</KitQuiet>
          ) : d.readmeType === "html" ? (
            <iframe title={`${e.name} 介绍`} sandbox="" srcDoc={d.readme} className="h-[60vh] w-full rounded-md bg-white" />
          ) : (
            <Markdown>{d.readme}</Markdown>
          )}
        </KitBlock>
      </div>
      {risky && (
        <KitConfirm
          open
          onOpenChange={(o) => !o && setRisky(null)}
          title={`${risky === "allow" ? "放行" : "启用"} ${e.name}?`}
          description={`它要这些高危权限: ${d.risky.join(", ")}。确认你信任它。`}
          danger
          action={risky === "allow" ? "放行" : "启用"}
          onConfirm={() => perform(() => (risky === "allow" ? plugins.allow(id, d.digest) : plugins.setEnabled(id, true))).then(() => setRisky(null))}
        />
      )}
    </div>
  );
}
