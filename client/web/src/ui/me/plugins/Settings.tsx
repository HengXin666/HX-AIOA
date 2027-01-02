import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { Textarea } from "@hx/ui/ui/textarea";
import type { PluginInstalled, PluginSettingItem } from "@hx-aioa/protocol";
import { MessageCircle, RefreshCw, ShieldOff, SlidersHorizontal, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { kitToast } from "../../kit/feedback";
import { link } from "../../../app/router";
import * as plugins from "../../../core/plugins";
import { saveSettings, settingsOf } from "../../../core/plugin-ext";
import { errText } from "../parts";
import { ViewDiagFold } from "../../pview/Diag";
import { PluginSlot } from "../../pview/Slot";
import { Act, Note } from "./detail-parts";
import { KitActions, KitBlock, KitConfirm, KitQuiet, KitRow, KitRowGroup } from "../../kit";

type Draft = Record<string, unknown>;
const JSON_TYPES = ["object", "array"];

// object / array 用 JSON 文本编辑, 存的时候再解析
const textOf = (i: PluginSettingItem, v: unknown) => (JSON_TYPES.includes(i.type) ? JSON.stringify(v ?? (i.type === "array" ? [] : {}), null, 2) : v === null || v === undefined ? "" : String(v));
function parse(i: PluginSettingItem, raw: string): unknown {
  if (raw.trim() === "") return null;
  if (i.type === "number") {
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(`${i.title} 要填数字`);
    return n;
  }
  if (JSON_TYPES.includes(i.type)) return JSON.parse(raw) as unknown;
  return raw;
}

/** 清单声明的设置项 (settings 扩展点, #176); 页签计数也用它, 所以由详情页取一次往下传 */
export function useSettingsItems(id: string, on: boolean): [PluginSettingItem[] | null, (v: PluginSettingItem[]) => void] {
  const [items, setItems] = useState<PluginSettingItem[] | null>(null);
  useEffect(() => {
    if (!on) return setItems([]);
    settingsOf(id).then(
      (v) => setItems(v.items),
      () => setItems([]),
    );
  }, [id, on]);
  return [items, setItems];
}

/** 插件设置 (settings 扩展点, #176): 空着就是默认值; 与安卓插件详情同一份接口 */
export function PluginSettings({ id, items, setItems }: { id: string; items: PluginSettingItem[] | null; setItems: (v: PluginSettingItem[]) => void }) {
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  if (!items?.length) return null;
  const edit = (k: string, v: unknown) => setDraft({ ...draft, [k]: v });
  const shown = (i: PluginSettingItem) => (i.id in draft ? String(draft[i.id]) : textOf(i, i.value));
  const save = async () => {
    setBusy(true);
    try {
      const values = Object.fromEntries(items.filter((i) => i.id in draft).map((i) => [i.id, i.type === "boolean" ? draft[i.id] : parse(i, String(draft[i.id]))]));
      setItems((await saveSettings(id, values)).items);
      setDraft({});
      kitToast.success("设置已保存");
    } catch (e) {
      kitToast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitBlock title="设置">
      {items.map((i) => (
        <label key={i.id} className="flex flex-col gap-1 text-sm">
          <span className="flex items-center justify-between gap-3">
            {i.title}
            {i.type === "boolean" && <Switch checked={Boolean(i.id in draft ? draft[i.id] : i.value)} onCheckedChange={(v) => edit(i.id, v)} />}
          </span>
          {(i.type === "string" || i.type === "number") && <Input inputMode={i.type === "number" ? "decimal" : "text"} placeholder={i.default === undefined ? "" : `默认 ${String(i.default)}`} value={shown(i)} onChange={(e) => edit(i.id, e.target.value)} />}
          {JSON_TYPES.includes(i.type) && <Textarea className="font-mono text-xs" rows={4} value={shown(i)} onChange={(e) => edit(i.id, e.target.value)} />}
        </label>
      ))}
      <Button className="self-start" size="sm" disabled={busy || Object.keys(draft).length === 0} onClick={() => void save()}>
        {busy ? "保存中" : "保存设置"}
      </Button>
    </KitBlock>
  );
}

export type Perform = (fn: () => Promise<unknown>) => Promise<void>;
type TabProps = {
  d: plugins.Detail;
  item: plugins.PluginItem;
  busy: boolean;
  perform: Perform;
  setHandoff: (h: PluginInstalled | null) => void;
  settings: PluginSettingItem[] | null;
  setSettings: (v: PluginSettingItem[]) => void;
  onBack: () => void;
};

/** 设置页签 (W6): 安装 / 已安装管理, 插件设置项, plugin.detail 插槽与界面诊断, 危险操作; 启用开关在页头 */
export function SettingsTab({ d, item, busy, perform, setHandoff, settings, setSettings, onBack }: TabProps) {
  const e = d.manifest;
  const id = e.id;
  const { allowed, installed } = d;
  const agentless = !(e as { agent?: unknown }).agent;
  const owner = d.owner !== false;
  const devPlugin = Boolean(allowed?.dev && d.admin);
  const managed = !d.foreign && Boolean(installed || allowed) && !agentless && owner;
  const blocks: ReactNode[] = [];
  if (managed && !installed)
    blocks.push(
      <KitBlock key="install" title="安装" hint="装好后给一句话, 整段发给你的 Agent 即可接入">
        <Button className="self-start" disabled={busy} onClick={() => void perform(async () => setHandoff(await plugins.install(id)))}>
          {busy ? "安装中" : "安装"}
        </Button>
      </KitBlock>,
    );
  if (managed && installed)
    blocks.push(
      <KitBlock key="installed" title="已安装">
        <KitRowGroup inset={false}>
          {installed.channel && <KitRow icon media={<MessageCircle />} title="插件的群" value={installed.channel} href={link("chat", installed.channel)} />}
          <KitRow title="自动更新" sub="管理员放行新版后自动换上。群, 密钥, 待办都不变。" actions={<Switch aria-label="自动更新" checked={installed.auto !== false} onCheckedChange={(on) => void perform(() => plugins.setAuto(id, on))} />} />
        </KitRowGroup>
        <KitActions>
          <Act icon={<RefreshCw />} disabled={busy} onClick={() => void perform(() => plugins.update(id))}>
            {plugins.outdated(item) ? `更新到 v${allowed?.version}` : "重新应用放行的版本"}
          </Act>
        </KitActions>
      </KitBlock>,
    );
  const settingsBlock = (installed || allowed) && !d.foreign ? <PluginSettings key="settings" id={id} items={settings} setItems={setSettings} /> : null;
  const dangers = dangerRows({ d, busy, perform, onBack, setHandoff, devPlugin, installedView: managed && Boolean(installed) });
  const nothing = !blocks.length && !settings?.length && !d.enabled && !dangers.length;
  return (
    <div className="flex flex-col gap-5">
      {d.foreign && <Note>这是别人的开发插件, 只能撤掉, 不能启用或安装。</Note>}
      {!d.foreign && !installed && !allowed && !d.admin && <Note>管理员还没放行这个插件, 放行后才能启用。</Note>}
      {blocks}
      {settingsBlock}
      {d.enabled && <PluginSlot slot="plugin.detail" plugin={id} />}
      {d.enabled && <ViewDiagFold plugin={id} />}
      {nothing && <KitQuiet icon={<SlidersHorizontal />}>没有可调的设置。</KitQuiet>}
      {dangers.length > 0 && (
        <KitBlock title="危险操作" className="!border-destructive/30">
          <KitRowGroup inset={false}>{dangers}</KitRowGroup>
        </KitBlock>
      )}
    </div>
  );
}

// 危险操作 (对照 hxoa 面板 border-destructive/30 区块): 撤掉开发插件, 撤销放行, 卸载; 各一行, 行尾按钮仍先二次确认
function dangerRows({ d, busy, perform, onBack, setHandoff, devPlugin, installedView }: Pick<TabProps, "d" | "busy" | "perform" | "onBack" | "setHandoff"> & { devPlugin: boolean; installedView: boolean }): ReactNode[] {
  const e = d.manifest;
  const id = e.id;
  const out: ReactNode[] = [];
  if (devPlugin)
    out.push(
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
  if (!devPlugin && d.admin && d.allowed)
    out.push(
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
  if (installedView)
    out.push(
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
  return out;
}
